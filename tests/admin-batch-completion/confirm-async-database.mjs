// Confirmação rápida: a confirmação não recalcula o plano; o processo de fundo
// confere a prévia antes de gravar qualquer peça e interrompe se algo mudou.
import assert from 'node:assert/strict';
import { setup, read, migrationNames, value, actor, owner, rpc, family, SECTOR, ADMIN } from './setup.mjs';

const db = await setup(); let checks = 0;
const same = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };
const ok = (condition, message) => { assert.ok(condition, message); checks++; };
const name = '20261130050000_admin_completion_confirm_async_v1.sql';
const sql = (text, args = []) => value(db, text, args);
const pieceState = batch => db.query("SELECT id,completed_steps,current_stage,status FROM production_pieces WHERE pcp_import_batch_id=$1 ORDER BY id", [batch]).then(r => r.rows);
async function worker() {
  // O cron roda como dono do banco; o setor e o usuário vêm do encerramento confirmado.
  await owner(db);
  await db.query("SELECT set_config('test.sector',$1,false),set_config('request.jwt.claim.sub',$2,false)", [SECTOR, ADMIN]);
  return sql('SELECT private.run_admin_batch_completion_worker_v1(20)');
}
async function confirmed(f) {
  await actor(db);
  const p = await rpc(db, 'preview_admin_batch_completion_v1', [f.batch]);
  return { preview: p, job: await rpc(db, 'confirm_admin_batch_completion_v1', [p.job_id, p.fingerprint, 'Justificativa sintética de encerramento integral.', p.confirmation_text]) };
}
try {
  for (const migration of migrationNames) await db.exec(await read(`supabase/migrations/${migration}`));
  const original = await sql("SELECT pg_get_functiondef('public.confirm_admin_batch_completion_v1(uuid,text,text,text)'::regprocedure)");
  // O processo de fundo de 20261114 (corpo anterior) precisa existir antes da migração.
  const rollback = await read(`supabase/rollbacks/${name}`);
  await db.exec(rollback.slice(rollback.indexOf('create or replace function private.run_admin_batch_completion_worker_v1'), rollback.indexOf('drop function if exists')));
  const migration = await read(`supabase/migrations/${name}`);
  await db.exec(migration); await db.exec(migration);
  const patched = await sql("SELECT pg_get_functiondef('public.confirm_admin_batch_completion_v1(uuid,text,text,text)'::regprocedure)");
  ok(!patched.includes('admin_batch_completion_plan'), 'confirmação não recalcula o plano');
  ok(patched.includes("'verify_pending',true"), 'confirmação marca a conferência pendente');
  same(await sql("SELECT definition FROM private.function_source_backup_v1 WHERE name='public.confirm_admin_batch_completion_v1(uuid,text,text,text)'"), original, 'corpo original guardado');

  // Caminho normal: confirma, nada é gravado até conferir, depois conclui.
  const f = await family(db, 300, 30); const before = await pieceState(f.batch);
  let { job } = await confirmed(f);
  same([job.state, job.summary.verify_pending, job.processed], ['applying', true, 0], 'confirmação responde com conferência pendente');
  const waiting = await rpc(db, 'apply_admin_batch_completion_chunk_v1', [job.job_id]);
  same([waiting.background, waiting.state, waiting.processed], [true, 'applying', 0], 'tela só acompanha enquanto a conferência está pendente');
  same(await pieceState(f.batch), before, 'nenhuma peça gravada antes da conferência');
  same((await worker()).state, 'verified', 'processo de fundo confere a prévia');
  await actor(db);
  job = await rpc(db, 'get_admin_batch_completion_v1', [f.batch]).then(r => r.latest_job);
  same([job.state, job.summary.verify_pending, typeof job.summary.verified_at], ['applying', undefined, 'string'], 'conferência registrada');
  for (let n = 0; n < 20 && job.state === 'applying'; n++) job = await rpc(db, 'apply_admin_batch_completion_chunk_v1', [job.job_id]);
  same([job.state, job.processed, job.total], ['completed', 30, 30], 'encerramento conclui depois da conferência');
  ok((await pieceState(f.batch)).every(p => p.status === 'completed' && p.completed_steps.join() === 'cut,packaging,shipping'), 'peças concluídas');

  // Composição mudou depois da prévia: interrompe sem gravar nenhuma peça.
  const g = await family(db, 400, 6); const gBefore = await pieceState(g.batch);
  ({ job } = await confirmed(g));
  await owner(db); await db.query("UPDATE production_pieces SET completed_steps=ARRAY['cut'] WHERE id=$1", [g.pieces[0]]);
  const changedState = await pieceState(g.batch);
  const verdict = await worker();
  same(verdict.result?.state, 'stopped', 'conferência detecta a mudança');
  await actor(db);
  job = await rpc(db, 'get_admin_batch_completion_v1', [g.batch]).then(r => r.latest_job);
  same([job.state, job.processed, job.summary.can_resume], ['stopped', 0, false], 'encerramento interrompido sem avanço');
  ok(job.summary.errors.some(e => /mudou desde a prévia/.test(e)), 'motivo visível para o usuário');
  same(await pieceState(g.batch), changedState, 'nenhuma peça alterada pelo encerramento');
  ok(JSON.stringify(gBefore) !== JSON.stringify(changedState), 'a mudança de teste aconteceu');
  await owner(db);
  same(Number(await sql("SELECT count(*) FROM system_audit_logs WHERE action='admin_batch_completion.verification_failed' AND entity_id=$1", [g.batch])), 1, 'falha de conferência auditada');
  same((await worker()).state, 'idle', 'nada mais a fazer');

  // Rollback: confirmação volta a conferir o plano na própria chamada.
  await db.exec(rollback);
  same(await sql("SELECT pg_get_functiondef('public.confirm_admin_batch_completion_v1(uuid,text,text,text)'::regprocedure)"), original, 'rollback restaura a confirmação');
  same(await sql("SELECT to_regprocedure('private.admin_batch_completion_verify_v1(uuid)')::text"), null, 'rollback remove a conferência de fundo');
  const h = await family(db, 500, 3); ({ job } = await confirmed(h));
  same([job.state, job.summary.verify_pending], ['applying', undefined], 'após rollback a confirmação não marca conferência');
  console.log(JSON.stringify({ checks, status: 'PASS' }));
} finally { await db.close(); }
