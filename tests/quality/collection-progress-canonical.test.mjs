import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const { PGlite } = await import(process.env.PGLITE_MODULE);
const db = new PGlite();
const repo = new URL('../../', import.meta.url);
const readRepo = p => fs.readFile(new URL(p, repo), 'utf8');
const before = await readRepo('tests/quality/collection-response-point-baseline.sql');
const migration=await readRepo('supabase/migrations/20261014164140_collection_response_point_scope.sql');
const after=before.replace(migration.match(/\$old\$([\s\S]*?)\$old\$/)[1],migration.match(/\$new\$([\s\S]*?)\$new\$/)[1]);
let checks = 0;
const eq = (a, b) => { assert.deepEqual(a, b); checks++; };
const admin = '00000000-0000-0000-0000-000000000001';
const operator = '00000000-0000-0000-0000-000000000002';
const multi = '00000000-0000-0000-0000-000000000004';
const A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const device = 'aaaaaaaa-1111-1111-1111-111111111111';
const id = (prefix, n) => `${prefix}0000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
async function scope(user, sector, role = 'authenticated') {
  await db.exec('RESET ROLE');
  await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.headers',$3,false)", [user || '', role || '', sector ? JSON.stringify({'x-client-info':'acprod-workspace/1/' + sector}) : '{}']);
  if (role) await db.exec('SET ROLE ' + role);
}
async function outcome(name) {
  try { return (await db.query(`select public.fixture_response_${name}() result`)).rows[0].result; }
  catch (e) { return { denied: e.code, message: e.message }; }
}
try {
  eq(before.slice(0,before.indexOf(' WITH enriched AS (')), after.slice(0,after.indexOf(' WITH enriched AS (')));
  eq(before.slice(before.indexOf(' DELETE FROM private.collection_immediate_context_v3')), after.slice(after.indexOf(' DELETE FROM private.collection_immediate_context_v3')));
  await db.exec(await readRepo('tests/sectors/workspace-fixture.sql'));
  await db.exec(`
    ALTER TABLE public.production_pieces ADD COLUMN piece_uid text, ADD COLUMN traceability_code text, ADD COLUMN piece_name text, ADD COLUMN current_stage text, ADD COLUMN route_steps text[], ADD COLUMN completed_steps text[], ADD COLUMN pcp_import_batch_id uuid, ADD COLUMN production_order_id uuid;
    ALTER TABLE public.production_orders ADD COLUMN customer_name text;
    ALTER TABLE public.promob_import_batches ADD COLUMN general_lot_code text;
    CREATE TABLE public.coletas_producao(id uuid PRIMARY KEY, client_event_id text, auth_user_id uuid, device_id text, device_sequence bigint, tag_lida text, cell_id uuid, machine_id uuid, resultado jsonb, received_at_db timestamptz, decision_committed_at timestamptz, projected_at timestamptz, dead_lettered_at timestamptz, final_reason_code text);
    CREATE TABLE public.production_collection_events(id uuid PRIMARY KEY, lot_id uuid, cell_name text);
    ALTER TABLE public.coletas_producao ENABLE ROW LEVEL SECURITY;
    CREATE POLICY fixture_original_policy ON public.coletas_producao FOR ALL TO authenticated USING(true) WITH CHECK(true);
    GRANT ALL ON public.coletas_producao TO authenticated,service_role;
    CREATE FUNCTION private.try_collection_uuid_v3(v text) RETURNS uuid LANGUAGE plpgsql IMMUTABLE AS $$ BEGIN RETURN v::uuid; EXCEPTION WHEN invalid_text_representation THEN RETURN NULL; END; $$;
    CREATE TEMP TABLE collection_v3_ingress_input(ordinal integer PRIMARY KEY,client_event_id text,error_code text,inserted boolean,receipt_id uuid);
    GRANT ALL ON collection_v3_ingress_input TO authenticated,service_role;
  `);
  for (const file of ['20261001135844_sector_profile_grants_editor_v1.sql','20261001171651_sector_workspace_isolation_v1.sql','20261001173446_sector_legacy_import_assignment_v1.sql','20261002130410_sector_workspace_review_guards.sql']) await db.exec(await readRepo('supabase/migrations/' + file));
  await scope(null, null, 'service_role');
  await db.exec('RESET ROLE');
  await db.exec(`
    UPDATE public.production_pieces SET piece_uid=piece_code,traceability_code=piece_code,piece_name='Synthetic piece',current_stage='edge',route_steps=ARRAY['cut','edge'],completed_steps=ARRAY['cut'];
    INSERT INTO public.promob_import_batches(id,file_name,general_lot_code) VALUES('${id('7',1)}','A.xml','A-BATCH'),('${id('7',2)}','B.xml','B-BATCH');
    INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES('promob_import_batches','${id('7',1)}','${A}','request'),('promob_import_batches','${id('7',2)}','${B}','request');
    UPDATE public.production_pieces SET pcp_import_batch_id='${id('7',1)}' WHERE id='${id('4',1)}';
    UPDATE public.production_pieces SET pcp_import_batch_id='${id('7',2)}' WHERE id='${id('4',2)}';
    UPDATE public.production_orders SET customer_name=order_number;
    INSERT INTO public.production_pieces(id,piece_code,piece_uid,lot_id,current_stage) VALUES('${id('4',3)}','NO-LOT','NO-LOT',NULL,'cut');
    INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES('production_pieces','${id('4',3)}','${A}','request');
  `);
  await db.exec('RESET ROLE');
  const stamp = '2026-10-14T12:00:00Z';
  const fixtures = [
    ['APPROVED', id('4',1), A, 'approved', true, id('1',1), stamp, null],
    ['FOREIGN', id('4',2), B, 'approved', false, id('1',2), stamp, null],
    ['MISSING-PIECE', null, A, 'rejected', true, id('1',1), stamp, null],
    ['NO-LOT', id('4',3), A, 'approved', true, null, stamp, null],
    ['DEAD', null, A, null, false, null, null, stamp],
  ];
  for (let n=0;n<fixtures.length;n++) {
    const [event,piece,sector,decision,inserted,cell,committed,dead] = fixtures[n];
    await db.query('insert into public.coletas_producao(id,client_event_id,auth_user_id,device_id,cell_id,resultado,received_at_db,decision_committed_at,dead_lettered_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id('8',n+1),event,operator,device,cell,decision ? {piece_id:piece,decision,status:decision,success:decision==='approved'} : {},stamp,committed,dead]);
    await db.query("insert into private.ws_ownership(relation_name,resource_id,sector_id,source) values('coletas_producao',$1,$2,'request') ON CONFLICT DO NOTHING",[id('8',n+1),sector]);
    eq((await db.query("select sector_id from private.ws_ownership where relation_name='coletas_producao' and resource_id=$1",[id('8',n+1)])).rows,[{sector_id:sector}]);
    await db.query('insert into collection_v3_ingress_input values($1,$2,NULL,$3,$4)',[n+1,event,inserted,id('8',n+1)]);
  }
  await db.exec(`INSERT INTO collection_v3_ingress_input VALUES(6,'ERROR','PRIOR_ERROR',false,'${id('8',1)}'),(7,'NO-RECEIPT',NULL,false,NULL),(8,'DUPLICATE-INPUT',NULL,false,'${id('8',1)}');`);
  // Exercise the guarded installed migration and exact rollback independently of fragments.
  await db.exec(before);
  await db.exec('REVOKE ALL ON FUNCTION public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb) FROM PUBLIC,anon,service_role; GRANT EXECUTE ON FUNCTION public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb) TO authenticated');
  await db.exec(`CREATE TABLE private.collection_immediate_context_v3(backend_pid integer,transaction_id xid8,auth_user_id uuid,receipt_id uuid);ALTER TABLE private.collection_immediate_context_v3 ENABLE ROW LEVEL SECURITY;
  CREATE FUNCTION private.collection_immediate_context_active_v3() RETURNS boolean LANGUAGE sql AS $$SELECT false$$;REVOKE ALL ON FUNCTION private.collection_immediate_context_active_v3() FROM PUBLIC,anon,authenticated,service_role;
  CREATE TABLE private.collection_pipeline_flags(flag_name text PRIMARY KEY,enabled boolean,rollout_scope jsonb);INSERT INTO private.collection_pipeline_flags VALUES('collection_pipeline_v3_ingress',true,'{"all":true,"immediate_rpc":"ingest_collection_batch_immediate_v3","immediate_max_events":5}');
  CREATE FUNCTION public.get_public_collection_runtime_health() RETURNS jsonb LANGUAGE sql AS $$SELECT '{"ready":true}'::jsonb$$;
  CREATE TABLE private.collection_immediate_release_snapshot_v1(singleton boolean PRIMARY KEY,expected_audit_function_hash text);`);
  const auditBase=(await readRepo('tests/quality/collection-immediate-audit-baseline.sql')).replace('551f8cfd0f055a93c821323a889143aa','994de0bdfe171848e25a83792364f422');
  await db.exec(auditBase);
  await db.exec(`INSERT INTO private.collection_immediate_release_snapshot_v1 VALUES(true,md5(pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure)));
  CREATE FUNCTION private.refresh_collection_immediate_release_snapshot_v1() RETURNS jsonb LANGUAGE plpgsql AS $$DECLARE p jsonb;BEGIN p:=private.audit_collection_immediate_release_v1();RETURN jsonb_set(p,'{ready}',to_jsonb(coalesce((p->>'ready')::boolean,false) AND md5(pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure))=(SELECT expected_audit_function_hash FROM private.collection_immediate_release_snapshot_v1 WHERE singleton)),true);END;$$;`);
  const auditIdentity='private.audit_collection_immediate_release_v1()';
  const auditDefinition=async()=> (await db.query('SELECT pg_get_functiondef($1::regprocedure) body,proowner,proacl,proconfig,prosecdef FROM pg_proc WHERE oid=$1::regprocedure',[auditIdentity])).rows;
  const auditOriginal=await auditDefinition();
  const identity="public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)";
  const defs=async()=> (await db.query("SELECT pg_get_functiondef($1::regprocedure) body,proowner,proacl,proconfig,prosecdef FROM pg_proc WHERE oid=$1::regprocedure",[identity])).rows;
  const baseline=await defs();
  await db.exec(migration);const optimized=await defs();
  const release=(await db.query('SELECT private.refresh_collection_immediate_release_snapshot_v1() r')).rows[0].r;
  eq(release.ready,true);eq(Object.values(release.schema_flags).every(Boolean),true);eq(Object.keys(release.schema_flags).length,9);
  eq(optimized.map(({body,...m})=>m),baseline.map(({body,...m})=>m));
  eq(optimized[0].body.trimEnd(),after.trimEnd());
  await db.exec(migration);eq(await defs(),optimized);
  await db.exec(await readRepo('tests/quality/collection-final-deferred-context-baseline.sql'));
  await db.exec('REVOKE ALL ON FUNCTION private.collection_immediate_context_active_v3() FROM PUBLIC,anon,authenticated,service_role');
  await db.exec(await readRepo('tests/quality/collection-final-deferred-processor-baseline.sql'));
  await db.exec(await readRepo('tests/quality/collection-final-deferred-projector-baseline.sql'));
  await db.exec(`CREATE TABLE public.collection_projection_outbox(id uuid PRIMARY KEY,client_event_id text,projection_revision integer,projection_kind text,payload jsonb);ALTER TABLE public.coletas_producao ADD COLUMN pipeline_version integer,ADD COLUMN broadcasted_at timestamptz;`);
  await db.exec('REVOKE ALL ON FUNCTION private.process_collection_batch_v3(text,jsonb),private.process_collection_projection_batch_v3(text,jsonb) FROM PUBLIC,anon,authenticated,service_role');
  await db.exec(await readRepo('tests/quality/collection-ingress-progress-baseline.sql'));
  await db.exec('REVOKE ALL ON FUNCTION public.ingest_collection_batch_v3(uuid,uuid,jsonb) FROM PUBLIC,anon,service_role; GRANT EXECUTE ON FUNCTION public.ingest_collection_batch_v3(uuid,uuid,jsonb) TO authenticated');
  const progressSignatures=['public.ingest_collection_batch_v3(uuid,uuid,jsonb)','public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)','private.audit_collection_immediate_release_v1()','private.process_collection_batch_v3(text,jsonb)','private.process_collection_projection_batch_v3(text,jsonb)'];
  const progressDefs=async()=> (await db.query('SELECT x signature,pg_get_functiondef(x::regprocedure) body,p.proowner,p.proacl,p.proconfig,p.prosecdef FROM unnest($1::text[])x JOIN pg_proc p ON p.oid=x::regprocedure ORDER BY x',[progressSignatures])).rows;
  const progressBefore=await progressDefs();
  const progressMigration=await readRepo('supabase/migrations/20261014171804_collection_immediate_progress_isolation.sql');
  const progressRollback=await readRepo('supabase/rollbacks/20261014171804_collection_immediate_progress_isolation.sql');
  await db.exec(progressMigration);const progressAfter=await progressDefs();
  eq(progressAfter.map(({body,...m})=>m),progressBefore.map(({body,...m})=>m));
  eq((await db.query('SELECT private.refresh_collection_immediate_release_snapshot_v1() r')).rows[0].r.ready,true);
  await db.exec(progressMigration);eq(await progressDefs(),progressAfter);
  const ingress=progressAfter.find(x=>x.signature==='public.ingest_collection_batch_v3(uuid,uuid,jsonb)');
  await db.exec(ingress.body.replace('DECLARE','DECLARE'+String.fromCharCode(10)+'-- Intentional drift'));
  await assert.rejects(db.exec(progressMigration),e=>e.message==='COLLECTION_PROGRESS_INGRESS_BASELINE_CHANGED');checks++;
  await assert.rejects(db.exec(progressRollback),e=>e.message==='COLLECTION_PROGRESS_ROLLBACK_DRIFT');checks++;
  await db.exec(ingress.body);
  await db.exec(progressRollback);eq(await progressDefs(),progressBefore);
  eq((await db.query('SELECT private.refresh_collection_immediate_release_snapshot_v1() r')).rows[0].r.ready,true);

  for (const [name, sql] of [['before',before],['after',after]]) {
    const start = sql.indexOf(' WITH enriched AS (');
    const end = sql.indexOf(' DELETE FROM private.collection_immediate_context_v3',start);
    assert.ok(start>0&&end>start);
    await db.exec(`CREATE FUNCTION public.fixture_response_${name}() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $q$ DECLARE response jsonb; BEGIN ${sql.slice(start,end)} RETURN coalesce(response,'[]'::jsonb); END; $q$; GRANT EXECUTE ON FUNCTION public.fixture_response_${name}() TO authenticated,service_role,anon;`);
  }
  for (const sc of [[admin,A],[admin,B],[admin,null],[operator,A],[operator,B],[operator,null],[multi,A],[multi,B],[multi,null],[null,null,'anon'],[null,null,'service_role'],[operator,'bad-sector']]) {
    await scope(...sc);
    eq(await outcome('before'),await outcome('after'));
  }
  await scope(operator,A);
  const normal = await outcome('after');
  eq(normal.map(x=>x.client_event_id),['APPROVED','FOREIGN','MISSING-PIECE','NO-LOT','DEAD','ERROR','NO-RECEIPT','DUPLICATE-INPUT']);
  eq(normal[0].result.lot.lot_code,'LSM-LOT');
  eq(normal[0].result.general_lot_code,'A-BATCH');
  eq(normal[1].persisted,false);
  eq(normal[1].result.piece,undefined);
  eq(normal[2].result.piece,undefined);
  eq(normal[3].result.lot,undefined);
  eq(normal[4].result.reason_code,'COLLECTION_DEAD_LETTERED');
  eq(normal[5].persisted,false);
  eq(normal[6].persisted,false);
  eq(normal[7].duplicate_receipt,true);
  eq(normal[7].result,normal[0].result);
  eq(await outcome('after'),normal);
  await db.exec('RESET ROLE');
  // An authorized piece may refer to an auxiliary object outside the selected scope.
  // The LEFT JOIN must retain the receipt and piece but omit that object's metadata.
  await scope(null,null,'service_role');
  await db.exec('RESET ROLE');
  await db.exec(`UPDATE public.production_pieces SET production_order_id='${id('2',2)}',pcp_import_batch_id='${id('7',2)}' WHERE id='${id('4',1)}';`);
  await scope(operator,A);
  eq(await outcome('before'),await outcome('after'));
  const foreignAux = await outcome('after');
  eq(foreignAux[0].persisted,true);
  eq(foreignAux[0].result.customer_name,undefined);
  eq(foreignAux[0].result.general_lot_code,undefined);
  await scope(null,null,'service_role');
  await db.exec('RESET ROLE');
  await db.exec(`UPDATE public.production_pieces SET production_order_id=NULL,pcp_import_batch_id=NULL WHERE id='${id('4',1)}'; UPDATE public.production_lots SET production_order_id='${id('2',1)}' WHERE id='${id('3',1)}';`);
  await scope(operator,A);
  eq(await outcome('before'),await outcome('after'));
  eq((await outcome('after'))[0].result.customer_name,'LSM-1');
  await db.exec('RESET ROLE');
  await db.exec(`UPDATE public.profiles SET active=false WHERE id='${operator}';`);
  await scope(operator,A);
  eq(await outcome('before'),await outcome('after'));
  eq((await outcome('after')).denied,'42501');
  await scope(null,null,'service_role');
  await db.exec('RESET ROLE');
  await db.exec(`UPDATE public.profiles SET active=true WHERE id='${operator}'; DELETE FROM public.sector_profiles WHERE profile_id='${operator}';`);
  await scope(operator,A);
  eq(await outcome('before'),await outcome('after'));
  eq((await outcome('after')).denied,'42501');
  await scope(null,null,'service_role');
  eq((await db.query('select count(*)::int n from public.coletas_producao')).rows,[{n:5}]);
  await db.exec('RESET ROLE');
  await db.exec(await readRepo('supabase/rollbacks/20261014164140_collection_response_point_scope.sql'));eq(await defs(),baseline);
  eq(await auditDefinition(),auditOriginal);
  eq((await db.query('SELECT private.refresh_collection_immediate_release_snapshot_v1()->>\'ready\' ready')).rows,[{ready:'true'}]);
  console.log(JSON.stringify({passed:true,checks,exactDecisionAndCleanupUnchanged:true,normalAndForeignSectorEquivalent:true,nullAndMissingAuxRowsEquivalent:true,duplicateReplayResultStable:true,revocationEnforced:true,metadataPreserved:true,exactRollback:true,guardedMigrationExercised:true,progressMetadataAndRollback:true}));
} catch (error) {
  console.error(JSON.stringify({passed:false,checks,message:error.message,code:error.code,detail:error.detail,where:error.where,query:error.query?.slice(-500),stack:error.code?undefined:error.stack}));
  process.exitCode=1;
} finally { await db.close(); }
