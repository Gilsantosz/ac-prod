// Limpeza conservadora: só prévias CSV antigas, substituídas por conciliação
// concluída do mesmo lote, sem nada processado, sem evidência e sem trabalho na
// fila de arquivos. Todo o resto (histórico, encerramentos, prévias recentes ou
// ainda sem substituta) precisa ficar intacto.
import assert from 'node:assert/strict';
import { setup, read, migrationNames, value, owner, family, id, SECTOR, ADMIN } from './setup.mjs';

const db = await setup(); let checks = 0;
const same = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };
const sql = (text, args = []) => value(db, text, args);
const name = '20261201030000_purge_superseded_csv_previews_v1.sql';
let seq = 0;
async function addImport(batch, { kind = 'official_csv', state = 'preview', ageDays = 60, decisions = 3, processed = false } = {}) {
  const imp = id(700000 + (++seq));
  await db.query(`INSERT INTO private.external_packaging_imports(id,batch_id,sector_id,file_name,file_hash,file_bytes,mapping,created_by,fingerprint,source_kind,state,created_at)
    VALUES($1::uuid,$2,$3,'lote.csv',$8,'\\x01','{}'::jsonb,$4,$8,$5,$6,now()-make_interval(days=>$7::int))`,
    [imp, batch, SECTOR, ADMIN, kind, state, ageDays, `hash-${seq}`]);
  for (let n = 0; n < decisions; n++) {
    await db.query("INSERT INTO private.external_packaging_decisions(import_id,action,processed) VALUES($1,'complete',$2)", [imp, processed && n === 0]);
  }
  return imp;
}
const exists = imp => sql('SELECT count(*)::int FROM private.external_packaging_imports WHERE id=$1', [imp]);
const decisionsOf = imp => sql('SELECT count(*)::int FROM private.external_packaging_decisions WHERE import_id=$1', [imp]);
try {
  for (const migration of migrationNames) await db.exec(await read(`supabase/migrations/${migration}`));
  // A fila de arquivos não faz parte desta fixture; basta a coluna consultada.
  await db.exec('CREATE TABLE IF NOT EXISTS private.file_jobs_v1(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), resource_id uuid)');
  const migration = await read(`supabase/migrations/${name}`);
  await db.exec(migration); await db.exec(migration);
  await owner(db);

  const a = await family(db, 601, 2), b = await family(db, 602, 2), c = await family(db, 603, 2);
  // Lote A: prévias antigas substituídas por uma conciliação concluída depois.
  const old1 = await addImport(a.batch, { ageDays: 90 });
  const old2 = await addImport(a.batch, { ageDays: 80 });
  const withJob = await addImport(a.batch, { ageDays: 70 });
  await db.query('INSERT INTO private.file_jobs_v1(resource_id) VALUES($1)', [withJob]);
  const processedPreview = await addImport(a.batch, { ageDays: 65, processed: true });
  const evidencePreview = await addImport(a.batch, { ageDays: 64 });
  await db.query("INSERT INTO private.external_packaging_evidence(import_id,piece_id,step_code) VALUES($1,$2,'cut')", [evidencePreview, a.pieces[0]]);
  const completedA = await addImport(a.batch, { state: 'completed', ageDays: 50 });
  const recent = await addImport(a.batch, { ageDays: 10 }); // recente e posterior à concluída: fica
  // Lote B: prévia antiga SEM conciliação concluída posterior.
  const notSuperseded = await addImport(b.batch, { ageDays: 90 });
  const completedBefore = await addImport(b.batch, { state: 'completed', ageDays: 120 });
  // Lote C: encerramento administrativo em prévia e conciliação interrompida.
  const adminPreview = await addImport(c.batch, { kind: 'admin_confirmation', ageDays: 90 });
  const stopped = await addImport(c.batch, { state: 'stopped', ageDays: 90 });
  await addImport(c.batch, { state: 'completed', ageDays: 10 });

  await assert.rejects(db.query("SELECT private.purge_superseded_csv_previews_v1('1 day')"), /limite conservador/); checks++;
  await assert.rejects(db.query("SELECT private.purge_superseded_csv_previews_v1('30 days',50)"), /limite conservador/); checks++;

  const first = await sql('SELECT private.purge_superseded_csv_previews_v1()');
  same([first.purged_imports, first.purged_decisions], [2, 6], 'apaga só as duas prévias elegíveis');
  same([await exists(old1), await exists(old2), await decisionsOf(old1)], [0, 0, 0], 'prévias e decisões apagadas');
  for (const [label, imp] of Object.entries({ withJob, processedPreview, evidencePreview, completedA, recent, notSuperseded, completedBefore, adminPreview, stopped })) {
    same(await exists(imp), 1, `${label} preservada`);
  }
  same(await decisionsOf(completedA), 3, 'decisões da conciliação concluída intactas');
  same(Number(await sql("SELECT count(*) FROM system_audit_logs WHERE action='external_packaging.superseded_preview_purged'")), 2, 'uma auditoria por prévia apagada');
  const again = await sql('SELECT private.purge_superseded_csv_previews_v1()');
  same(again.purged_imports, 0, 'segunda rodada não encontra mais nada');

  // Rollback remove a função.
  await db.exec(await read(`supabase/rollbacks/${name}`));
  same(await sql("SELECT to_regprocedure('private.purge_superseded_csv_previews_v1(interval,integer)')::text"), null, 'rollback remove a função');
  console.log(JSON.stringify({ checks, status: 'PASS' }));
} finally { await db.close(); }
