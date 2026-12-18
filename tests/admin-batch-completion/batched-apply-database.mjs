// Encerramento em bloco: o mesmo resultado final do encerramento peça a peça.
// Roda o corpo de produção (migrações + ajustes de 20261114) e o corpo em bloco
// sobre os mesmos dados e compara peças, decisões, evidências, histórico de
// mudanças, auditoria, lotes, pedidos e o lote importado.
import assert from 'node:assert/strict';
import { setup, read, migrationNames, value, actor, owner, own, id, rpc, family } from './setup.mjs';
import { performanceMigration, streamMigration, routeStatesMigration } from './performance-install.mjs';

const db = await setup(); let checks = 0;
const same = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };
const batched = '20261130040000_admin_completion_apply_batched_v1.sql';
try {
  for (const name of migrationNames) await db.exec(await read(`supabase/migrations/${name}`));
  // Mesmo preparo do teste de desempenho: corpos anteriores e depois as migrações de 20261027.
  const rollback = await read(`supabase/rollbacks/${performanceMigration}`);
  for (const [, definition] of rollback.matchAll(/EXECUTE \$definition\$([\s\S]*?)\$definition\$;/g)) await db.exec(definition);
  await db.exec('REVOKE ALL ON FUNCTION public.get_general_lot_consultation_v1(uuid) FROM PUBLIC,anon,service_role;GRANT EXECUTE ON FUNCTION public.get_general_lot_consultation_v1(uuid) TO authenticated');
  for (const name of [performanceMigration, streamMigration, routeStatesMigration]) await db.exec(await read(`supabase/migrations/${name}`));
  // Os dois ajustes que 20261114 faz nesta função (trecho maior e tempo configurável).
  await db.exec(`DO $p$ DECLARE src text:=pg_get_functiondef('private.admin_batch_completion_apply(uuid)'::regprocedure); patched text; BEGIN
    patched:=replace(src,$a$ORDER BY piece_id,id LIMIT 25 FOR UPDATE LOOP$a$,$b$ORDER BY piece_id,id LIMIT 400 FOR UPDATE LOOP$b$);
    patched:=replace(patched,$a$EXIT WHEN clock_timestamp()-chunk_started >= interval '1 second';$a$,
      $b$EXIT WHEN clock_timestamp()-chunk_started >= coalesce(nullif(current_setting('leoflow.admin_chunk_seconds',true),'')::numeric,1)*interval '1 second';$b$);
    IF patched=src OR position('LIMIT 400' in patched)=0 OR position('leoflow.admin_chunk_seconds' in patched)=0 THEN RAISE EXCEPTION 'baseline patch'; END IF;
    EXECUTE patched; END $p$`);
  await db.exec("CREATE TABLE IF NOT EXISTS private.admin_batch_completion_context(txid bigint,actor_id uuid,batch_id uuid,job_id uuid,action text)").catch(() => {});

  const scenario = async (n) => {
    const f = await family(db, n, Number(process.env.PIECES || 12), { route: ['cut', 'Corte', 'edge', 'packaging', 'shipping'] });
    await db.query("UPDATE production_pieces SET completed_steps=ARRAY['cut'] WHERE id=$1", [f.pieces[0]]);
    await db.query("UPDATE production_pieces SET status='cancelled' WHERE id=$1", [f.pieces[2]]);
    const relations = [];
    for (const [n2, status] of [[1, 'completed'], [2, 'cancelled']]) {
      const relation = id(n * 100 + 80 + n2);
      await db.query("UPDATE production_pieces SET is_replacement=true,original_piece_id=$2 WHERE id=$1", [f.pieces[8 + n2], f.pieces[4 + n2]]);
      await db.query("INSERT INTO replacement_orders(id,original_piece_id,replacement_piece_id,status,reason) VALUES($1,$2,$3,$4,'Reposição sintética')", [relation, f.pieces[4 + n2], f.pieces[8 + n2], status]); relations.push(relation);
      await own(db, 'replacement_orders', relation);
    }
    const nc = id(n * 100 + 90);
    await db.query("INSERT INTO quality_nonconformities(id,piece_id,lot_id,status) VALUES($1,$2,$3,'open')", [nc, f.pieces[3], f.lot]);
    await own(db, 'quality_nonconformities', nc);
    await actor(db);
    const preview = await rpc(db, 'preview_admin_batch_completion_v1', [f.batch]);
    if (!preview.summary?.can_apply) throw new Error('preview: ' + JSON.stringify(preview.summary));
    await rpc(db, 'confirm_admin_batch_completion_v1', [preview.job_id, preview.fingerprint, 'Encerramento sintético de equivalência.', preview.confirmation_text]);
    let state; let chunks = 0;
    const started = performance.now();
    do { state = await rpc(db, 'apply_admin_batch_completion_chunk_v1', [preview.job_id]); chunks++; } while (state.state === 'applying' && chunks < 500);
    if (process.env.PIECES) console.log(`cenário ${n}: ${Math.round(performance.now() - started)} ms em ${chunks} trechos`);
    await owner(db);
    const strip = `-ARRAY['updated_at','completed_at','processed_at','changed_at','created_at','actual_end','production_closed_at','last_applied_at','saved_at']`;
    const facts = await value(db, `SELECT jsonb_build_object(
      'state', $2::text,
      'pieces', (SELECT jsonb_agg(to_jsonb(p)${strip} ORDER BY id) FROM production_pieces p WHERE pcp_import_batch_id=$1),
      'decisions', (SELECT jsonb_agg(jsonb_build_object('piece',piece_id,'processed',processed,'result',result,
         'before',apply_before_state${strip},'after',after_state${strip}) ORDER BY piece_id) FROM private.external_packaging_decisions WHERE import_id=$3),
      'evidence', (SELECT jsonb_agg(jsonb_build_object('piece',piece_id,'step',step_code,'proven',proven) ORDER BY piece_id,step_code) FROM private.external_packaging_evidence WHERE import_id=$3),
      'changes', (SELECT jsonb_agg(jsonb_build_object('rel',relation_name,'id',resource_id,'before',before_state${strip},'after',after_state${strip}) ORDER BY relation_name,resource_id) FROM private.admin_batch_completion_changes WHERE job_id=$3),
      'audit', (SELECT jsonb_agg(jsonb_build_object('action',action,'entity',entity_id,'meta',(metadata-'before'-'after')) ORDER BY action,entity_id) FROM system_audit_logs WHERE metadata->>'job_id'=$3::text),
      'audit_after', (SELECT jsonb_agg(((metadata->'after')${strip}) ORDER BY entity_id) FROM system_audit_logs WHERE action='admin_batch_completion.piece' AND metadata->>'job_id'=$3::text),
      'replacements', (SELECT jsonb_agg(to_jsonb(r)${strip} ORDER BY id) FROM replacement_orders r WHERE r.original_piece_id IN (SELECT id FROM production_pieces WHERE pcp_import_batch_id=$1)),
      'quality', (SELECT jsonb_agg(to_jsonb(q)${strip} ORDER BY id) FROM quality_nonconformities q WHERE q.lot_id=$4),
      'lots', (SELECT jsonb_agg(to_jsonb(l)${strip} ORDER BY id) FROM production_lots l WHERE pcp_import_batch_id=$1),
      'batch', (SELECT to_jsonb(b)${strip} FROM promob_import_batches b WHERE id=$1))`, [f.batch, state.state, preview.job_id, f.lot]);
    // Ids e códigos próprios de cada cenário viram marcadores para comparar os resultados.
    let text = JSON.stringify(facts);
    const marks = [[preview.job_id, 'JOB'], [f.batch, 'BATCH'], [f.lot, 'LOT'], [f.order, 'ORDER'], [nc, 'NC'], ...relations.map((r, i) => [r, `REL${i}`]), ...f.pieces.map((p, i) => [p, `PIECE${i}`])];
    for (const [from, to] of marks) text = text.split(from).join(to);
    text = text.split(`-${n}-`).join('-N-').split(`-${n}"`).join('-N"');
    // Horários e a impressão digital da confirmação mudam a cada execução.
    const clean = (value) => Array.isArray(value) ? value.map(clean) : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).filter(([key]) => !/(_at|^at)$|fingerprint|^last_applied/.test(key)).map(([key, item]) => [key, clean(item)])) : value;
    return { facts: clean(JSON.parse(text)), chunks, state: state.state };
  };

  const original = await scenario(801);
  same(original.state, 'completed', 'baseline closes the batch');

  await db.exec(await read(`supabase/migrations/${batched}`));
  await db.exec(await read(`supabase/migrations/${batched}`)); // idempotente
  const body = await value(db, "SELECT pg_get_functiondef('private.admin_batch_completion_apply(uuid)'::regprocedure)");
  same(body.includes('IF cardinality(flush_ids)>0 THEN'), true, 'batched body installed');
  same((body.match(/flush_ids bigint\[\]/g) || []).length, 1, 'second run does not patch twice');

  const result = await scenario(802);
  same(result.state, 'completed', 'batched closes the batch');
  const noChunks = (rows) => rows.filter((row) => row.action !== 'admin_batch_completion.chunk');
  for (const key of Object.keys(original.facts)) if (key !== 'audit') same(result.facts[key], original.facts[key], `same final ${key}`);
  same(noChunks(result.facts.audit), noChunks(original.facts.audit), 'same piece and final audit');

  // Trecho curto: cede no meio e termina sem perder nem repetir peça.
  await db.exec("SELECT set_config('leoflow.admin_chunk_seconds','0.0001',false)");
  const yielded = await scenario(803);
  await db.exec("SELECT set_config('leoflow.admin_chunk_seconds','',false)");
  same(yielded.state, 'completed', 'tiny chunks still complete');
  same(yielded.chunks > 1, true, 'tiny chunks really yield');
  for (const key of ['pieces', 'decisions', 'evidence', 'changes', 'audit_after', 'replacements', 'quality', 'lots', 'batch']) same(yielded.facts[key], original.facts[key], `same final ${key} with yields`);
  // Mais trechos geram mais registros de trecho; os registros por peça e o final são os mesmos.
  same(noChunks(yielded.facts.audit), noChunks(original.facts.audit), 'same piece and final audit with yields');

  await db.exec(await read(`supabase/rollbacks/${batched}`));
  const restored = await value(db, "SELECT pg_get_functiondef('private.admin_batch_completion_apply(uuid)'::regprocedure)");
  same(restored.includes('flush_ids'), false, 'rollback restores the original body');
  console.log(`ADMIN_COMPLETION_BATCHED_OK ${checks} checks`);
} catch (error) { console.error({ message: error.message, code: error.code, detail: error.detail, where: error.where }); process.exitCode = 1; } finally { await db.close(); }
