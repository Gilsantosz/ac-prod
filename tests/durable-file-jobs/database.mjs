import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { setup, read, migrationNames, owner, family, id, rpc, value, SECTOR, OTHER_SECTOR, ADMIN, ADMIN2, OPERATOR } from '../admin-batch-completion/setup.mjs';
import { installPcpSchema } from './pcp-schema.mjs';
import { installCollectionContracts } from './collection-schema.mjs';

const extraReadableMigration=process.env.LEOFLOW_READABLE_PLAN_MIGRATION;
const extraReadableRollback=process.env.LEOFLOW_READABLE_PLAN_ROLLBACK;
const extraOrdersMigration=process.env.LEOFLOW_READABLE_ORDERS_MIGRATION;
const extraOrdersRollback=process.env.LEOFLOW_READABLE_ORDERS_ROLLBACK;
const extraActorMigration=process.env.LEOFLOW_ACTOR_EARLY_IF_MIGRATION;
const extraActorRollback=process.env.LEOFLOW_ACTOR_EARLY_IF_ROLLBACK;
if(Boolean(extraReadableMigration)!==Boolean(extraReadableRollback)
 || extraReadableMigration&&!/^supabase\/migrations\/[0-9]{14}_[a-z0-9_]+\.sql$/.test(extraReadableMigration)
 || extraReadableRollback&&!/^supabase\/rollbacks\/[0-9]{14}_[a-z0-9_]+\.sql$/.test(extraReadableRollback))throw new Error('Explicit paired repository migration/rollback paths required.');
if(Boolean(extraOrdersMigration)!==Boolean(extraOrdersRollback)
 || extraOrdersMigration&&!/^supabase\/migrations\/[0-9]{14}_[a-z0-9_]+\.sql$/.test(extraOrdersMigration)
 || extraOrdersRollback&&!/^supabase\/rollbacks\/[0-9]{14}_[a-z0-9_]+\.sql$/.test(extraOrdersRollback))throw new Error('Explicit paired orders migration/rollback paths required.');
if(Boolean(extraActorMigration)!==Boolean(extraActorRollback)
 || extraActorMigration&&!/^supabase\/migrations\/[0-9]{14}_[a-z0-9_]+\.sql$/.test(extraActorMigration)
 || extraActorRollback&&!/^supabase\/rollbacks\/[0-9]{14}_[a-z0-9_]+\.sql$/.test(extraActorRollback))throw new Error('Explicit paired actor migration/rollback paths required.');
const db = await setup(globalThis.__DURABLE_FIXTURE_DATABASE);
await db.exec(await read('tests/durable-file-jobs/fixtures/auth-role-before.sql'));
let checks = 0;
const same = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks += 1; };
const reject = async (action, pattern) => { await db.exec('SAVEPOINT expected_failure');try{await assert.rejects(action, pattern);checks+=1;}finally{await db.exec('ROLLBACK TO SAVEPOINT expected_failure;RELEASE SAVEPOINT expected_failure');} };
const actor = async (uid = ADMIN, sector = SECTOR) => {
 await owner(db);
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.headers',$2,false),set_config('test.sector',$3,false)",
  [uid || '', JSON.stringify({ 'x-client-info': `acprod-workspace/1/${sector}` }), sector || '']);
 await db.exec('SET ROLE authenticated');
};
const worker = async () => {
 await owner(db);
 await db.exec("SELECT set_config('request.jwt.claim.sub','',false),set_config('request.jwt.claim.role','',false),set_config('request.jwt.claims','{}',false),set_config('request.headers','{}',false)");
 return value(db, 'SELECT private.process_file_job_v1()');
};
const scenario = async (name, action) => {
 await owner(db); await db.exec('BEGIN');
 try { await action(); console.log('PASS', name); }
 finally { await db.exec('ROLLBACK;RESET ROLE'); }
};
const preview = async (f, indices = [0]) => {
 const text = ['Lote;Pedido;Codigo;Quantidade', ...indices.map(i => `TEST-${f.batchNumber};ORDER-${f.batchNumber};PIECE-${f.batchNumber}-${i};1`)].join('\n');
 return rpc(db, 'preview_external_packaging_v1', [f.batch, 'synthetic.csv', Buffer.from(text).toString('base64'), { lot: 0, order: 1, identifier: 2, quantity: 3, machining: -1 }]);
};
const seed = async (n, count = 3, options) => ({ ...await family(db, n, count, options), batchNumber: n });

try {
 for (const name of migrationNames) await db.exec(await read(`supabase/migrations/${name}`));
 const ageSource=await read('supabase/migrations/20261020010658_consultation_replacements_new_missing_file.sql');
 await db.exec(ageSource.slice(ageSource.indexOf('CREATE OR REPLACE FUNCTION private.external_packaging_validate_request_age_v1'),ageSource.indexOf('REVOKE ALL ON FUNCTION private.external_packaging_validate_request_age_v1')));
 await db.exec(`CREATE VIEW public.sector_profiles AS SELECT * FROM private.test_sector_grants;GRANT SELECT ON public.sector_profiles TO authenticated;
  ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS name text;ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email text;
  ALTER TABLE public.system_audit_logs ADD COLUMN IF NOT EXISTS user_name text;ALTER TABLE public.system_audit_logs ADD COLUMN IF NOT EXISTS user_email text;
  ALTER TABLE public.system_audit_logs ADD COLUMN IF NOT EXISTS user_role text;ALTER TABLE public.system_audit_logs ADD COLUMN IF NOT EXISTS old_value jsonb;ALTER TABLE public.system_audit_logs ADD COLUMN IF NOT EXISTS new_value jsonb;`);
 const baseline = JSON.parse(await readFile(new URL('./fixtures/principal-baseline.json', import.meta.url), 'utf8'));
 baseline.push(JSON.parse(await readFile(new URL('./fixtures/preview-baseline.json', import.meta.url), 'utf8')));
 // Function signatures are captured from production; parameter names in older
 // synthetic schema fixtures differ, so install these exact originals first.
 await db.exec('DROP FUNCTION public.has_permission(text);DROP FUNCTION private.sector_can_read(uuid)');
 for (const item of baseline) await db.exec(item.definition);
 await db.exec(await read('tests/durable-file-jobs/fixtures/get-before.sql'));
 // Older fixture parameter names differ; preserve its three dependent views
 // explicitly while installing the exact production signature, without CASCADE.
 const dependentViews=[];
 for(const name of ['sector_workspace.promob_import_batches','public.active_traceability_lots','public.active_traceability_pieces']) {
  const view=(await db.query('SELECT pg_get_viewdef(c.oid,true) definition,c.reloptions options FROM pg_class c WHERE c.oid=$1::regclass',[name])).rows[0];dependentViews.push({name,...view});
 }
 await db.exec('DROP VIEW public.active_traceability_pieces;DROP VIEW public.active_traceability_lots;DROP VIEW sector_workspace.promob_import_batches;DROP FUNCTION private.ws_matches_in_sector(uuid,text,jsonb)');
 for(const item of JSON.parse(await read('tests/durable-file-jobs/fixtures/worker-principal-dependencies.json')).functions)await db.exec(item.definition);
 for(const view of dependentViews)await db.exec(`CREATE VIEW ${view.name} ${view.options?.length?'WITH('+view.options.join(',')+')':''} AS ${view.definition};GRANT SELECT ON ${view.name} TO authenticated`);
 await installPcpSchema(db);
 await installCollectionContracts(db);
 same(await value(db,'SELECT private.collection_piece_status_contract_valid_v1()'),false,'known exact live baseline seal mismatch reproduced');
 same(await value(db,'SELECT private.collection_piece_details_contract_valid_v1()'),true,'baseline details envelope intact');
 await actor();await owner(db);const collectionSample=await seed(690,2);await actor();
 const collectionStatusBefore=(await db.query('SELECT * FROM public.get_collection_piece_statuses_v1($1) ORDER BY id',[collectionSample.pieces])).rows;
 const collectionDetailBefore=await value(db,'SELECT public.get_collection_piece_details_v1($1)',[collectionSample.pieces[0]]);
 await actor(ADMIN,OTHER_SECTOR);
 same((await db.query('SELECT * FROM public.get_collection_piece_statuses_v1($1)',[collectionSample.pieces])).rows,[],'legacy collection sector boundary before bridge');
 await owner(db);
 const originalAuth = await value(db, "SELECT pg_get_functiondef('auth.uid()'::regprocedure)");
 // Match the real canonical writer's grants before the queue journals it.
 // The captured source fixture otherwise leaves PostgreSQL's default PUBLIC
 // execute grant, which differs from the deployed function's three roles.
 await db.exec('REVOKE ALL ON FUNCTION public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean) FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean) TO service_role,authenticated');
 const migration = await read('supabase/migrations/20261030024759_durable_file_jobs_v1.sql');
 await db.exec(migration);
 await db.exec(await read('supabase/migrations/20261104034053_pcp_stage_rows_batch.sql'));
 same(await value(db,"SELECT has_function_privilege('anon','public.stage_pcp_file_job_rows_batch_v1(uuid,integer,jsonb)','EXECUTE')"),false,'grouped staging denies anonymous execution');
 await db.exec(await read('supabase/migrations/20261030034415_durable_worker_principal_dependencies_v1.sql'));
 await db.exec(await read('supabase/migrations/20261030035611_durable_job_audit_history_v1.sql'));
 await db.exec(await read('supabase/migrations/20261030151930_durable_preview_wait_before_parent_lock_v1.sql'));
 if(extraReadableMigration)await db.exec(await read(extraReadableMigration));
 if(extraOrdersMigration)await db.exec(await read(extraOrdersMigration));
 await db.exec(await read('supabase/migrations/20261030140421_durable_job_monitor_priority_v1.sql'));
 await db.exec(await read('supabase/migrations/20261030142355_durable_monitor_completion_window_v1.sql'));
 if(extraActorMigration){
  // Exact canonical proof definition/ACLs only. This fixture does not install
  // the unrelated paging RPC body rewrites from the same migration.
  const proof=await read('supabase/migrations/20261030133315_consultation_workspace_predicate_v2.sql');
  await db.exec(proof.slice(proof.indexOf('DO $guard_existing_proof$'),proof.indexOf('DO $patch_read_bodies$')));
  await db.exec(await read(extraActorMigration));
  const migrationBody=(await read(extraActorMigration)).replace(/^BEGIN;\r?\n/m,'').replace(/COMMIT;\s*$/,'');
  const rollbackBody=(await read(extraActorRollback)).replace(/^BEGIN;\r?\n/m,'').replace(/COMMIT;\s*$/,'');
  await scenario('actor supplement is idempotent, reversible and rejects source, ACL and saved snapshot drift',async()=>{
   const capture=()=>value(db,`SELECT jsonb_build_object(
    'functions',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.oid) FROM pg_proc p WHERE oid IN('private.file_job_actor_v1()'::regprocedure,'private.file_job_sector_v1()'::regprocedure,'private.consultation_piece_workspace_proven_v2()'::regprocedure)),
    'status',(SELECT to_jsonb(s) FROM private.collection_piece_status_scope_contract_v1 s WHERE singleton),
    'parent_journal',(SELECT jsonb_agg(to_jsonb(j) ORDER BY identity) FROM private.file_job_function_journal_v1 j),
    'supplement',(SELECT to_jsonb(j) FROM private.file_job_contract_journal_v1 j WHERE name='actor_early_if_capacity_v3'))`);
   const exact=await capture();
   await db.exec(migrationBody);await db.exec(migrationBody);
   same(await capture(),exact,'two reapplies preserve exact source, all journal entries and seals');
   await db.exec(rollbackBody);await db.exec(rollbackBody);await db.exec(migrationBody);
   same(await capture(),exact,'two rollbacks and reapply recover exact complete after snapshot');
   for(const [name,mutation] of [
    ['acl','GRANT EXECUTE ON FUNCTION private.file_job_actor_v1() TO anon'],
    ['source',"CREATE OR REPLACE FUNCTION private.file_job_actor_v1() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN RETURN NULL;END$$"],
    ['null_snapshot',"UPDATE private.file_job_contract_journal_v1 SET after_snapshot=NULL WHERE name='actor_early_if_capacity_v3'"],
    ['tampered_snapshot',"UPDATE private.file_job_contract_journal_v1 SET after_snapshot=jsonb_set(after_snapshot,ARRAY['functions','private.file_job_actor_v1()','source_md5'],to_jsonb(repeat('0',32))) WHERE name='actor_early_if_capacity_v3'"]
   ]){
    await db.exec('SAVEPOINT actor_'+name);await db.exec(mutation);
    await reject(()=>db.exec(rollbackBody),/ACTOR_BRANCH_.*(DRIFT|INCOMPLETE|REQUIRED)/);
    await db.exec('ROLLBACK TO SAVEPOINT actor_'+name+';RELEASE SAVEPOINT actor_'+name);
   }
   same(await capture(),exact,'all negative tests restore exact complete snapshot');
  });
 }
 const contextPlanMigration='supabase/migrations/20261101210000_durable_context_plan_reuse_v1.sql';
 const contextPlanRollback='supabase/rollbacks/20261101210000_durable_context_plan_reuse_v1.sql';
 const contextPlanBody=(await read(contextPlanMigration)).replace(/^BEGIN;\r?\n/m,'').replace(/COMMIT;\s*$/,'');
 const contextRollbackBody=(await read(contextPlanRollback)).replace(/^BEGIN;\r?\n/m,'').replace(/COMMIT;\s*$/,'');
 if(process.env.LEOFLOW_CONTEXT_PLAN_BASELINE!=='1'){
  await db.exec(await read(contextPlanMigration));
  await scenario('context plan reuse preserves fresh ACL and RLS checks, exact rollback, and rejects drift',async()=>{
   const capture=()=>value(db,`SELECT jsonb_build_object('function',(SELECT to_jsonb(p) FROM pg_proc p WHERE oid='private.file_job_context_trusted_v1()'::regprocedure),'status',(SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton),'journal',(SELECT to_jsonb(j) FROM private.file_job_contract_journal_v1 j WHERE name='context_plan_reuse_v1'))`);
   const exact=await capture();await db.exec(contextPlanBody);await db.exec(contextPlanBody);same(await capture(),exact,'idempotent exact after snapshot');
   await db.exec(contextRollbackBody);await db.exec(contextRollbackBody);await db.exec(contextPlanBody);same(await capture(),exact,'rollback/reapply restores exact snapshot');
   for(const [name,mutation] of [
    ['acl','GRANT SELECT ON private.file_job_context_v1 TO service_role'],
    ['rls','ALTER TABLE private.file_job_parts_v1 DISABLE ROW LEVEL SECURITY'],
    ['policy','CREATE POLICY unexpected_context_plan ON private.file_job_settings_v1 USING(true)']
   ]){
    await db.exec('SAVEPOINT context_'+name);await db.exec(mutation);
    same(await value(db,'SELECT private.file_job_context_trusted_v1()'),false,'fresh catalog rejects '+name+' after warm calls');
    await reject(()=>db.exec(contextPlanBody),/CONTEXT_PLAN_REAPPLY_DRIFT|CONTEXT_PLAN_BASELINE_DRIFT/);
    await db.exec('ROLLBACK TO SAVEPOINT context_'+name+';RELEASE SAVEPOINT context_'+name);
    same(await value(db,'SELECT private.file_job_context_trusted_v1()'),true,'recovered catalog accepted '+name);
   }
   await db.exec('SAVEPOINT context_source');await db.exec("CREATE OR REPLACE FUNCTION private.file_job_context_trusted_v1() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN RETURN true;END$$");
   await reject(()=>db.exec(contextRollbackBody),/CONTEXT_PLAN_ROLLBACK_DRIFT/);await db.exec('ROLLBACK TO SAVEPOINT context_source;RELEASE SAVEPOINT context_source');
   same(await capture(),exact,'negative cases preserve original after snapshot');
  });
 }
 await db.exec(`CREATE TABLE private.ws_edges(relation_name text,column_name text,parent_relation text);
  ALTER TABLE public.system_audit_logs ADD CONSTRAINT durable_real_audit_user_fk FOREIGN KEY(user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
  CREATE TRIGGER durable_real_audit_workspace_guard BEFORE INSERT OR UPDATE OR DELETE ON public.system_audit_logs FOR EACH ROW EXECUTE FUNCTION private.ws_guard_write()`);
 same(await value(db,'SELECT private.collection_piece_status_contract_valid_v1()'),true,'current real status validator accepts versioned principal dependencies');
 same(await value(db,'SELECT private.collection_piece_details_contract_valid_v1()'),true,'current real detail validator preserved');
 if(process.env.LEOFLOW_PREVIEW_ADMISSION_FIX==='1')await db.exec(await read('supabase/migrations/20261102001500_pcp_csv_admission_parent_locks_v1.sql'));
 same(await value(db, "SELECT pg_get_functiondef('auth.uid()'::regprocedure)"), originalAuth, 'auth.uid untouched');
 await actor();
 same((await db.query('SELECT * FROM public.get_collection_piece_statuses_v1($1) ORDER BY id',[collectionSample.pieces])).rows,collectionStatusBefore,'current collection status fast path preserves physical payload');
 same(await value(db,'SELECT public.get_collection_piece_details_v1($1)',[collectionSample.pieces[0]]),collectionDetailBefore,'current collection details preserves complete physical payload');
 await actor(ADMIN,OTHER_SECTOR);
 same((await db.query('SELECT * FROM public.get_collection_piece_statuses_v1($1)',[collectionSample.pieces])).rows,[],'current collection fast path retains sector boundary');
 same(await value(db,'SELECT public.get_collection_piece_details_v1($1)',[collectionSample.pieces[0]]),null,'current collection details retains sector boundary');
 await actor();
 same(await rpc(db, 'file_processing_capabilities_v1'), {contract_version:1,external:false,pcp:false,original_part_bytes:262144,rows_per_part:50}, 'fail closed installation');
 await owner(db);
 await db.exec('UPDATE private.file_job_settings_v1 SET consumer_enabled=true,external_enabled=true,pcp_enabled=true');
 for (const role of ['anon','authenticated','service_role']) {
  for (const name of ['private.file_job_context_v1','private.file_jobs_v1','private.file_job_parts_v1','private.file_job_events_v1'])
   same(await value(db, 'SELECT has_table_privilege($1,$2,\'SELECT,INSERT,UPDATE,DELETE\')', [role,name]), false, `${role} no private queue data`);
  same(await value(db, "SELECT has_function_privilege($1,'private.process_file_job_v1()','EXECUTE')",[role]), false, `${role} cannot consume`);
  same(await value(db, "SELECT has_function_privilege($1,'private.file_job_append_event_v1(uuid,text,text,text)','EXECUTE')",[role]), false, `${role} cannot forge history`);
 }
 await scenario('server confirmation finishes after the browser leaves; original canonical effects only', async () => {
  const f=await seed(701,3);await actor();const p=await preview(f);same(p.can_apply,true,'valid preview');
  const job=await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-701']);same(job.durable,true,'durable receipt');same(job.phase,'confirm','plan outside request');
  same(await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-701']),job,'lost ACK returns same receipt');
  await reject(()=>rpc(db,'confirm_external_packaging_v1',[p.id,'TEST-701']),/executor durável/);
  let receipt=await worker();same(receipt.state,'queued','revalidation finished');same(receipt.phase,'apply','apply checkpoint next transaction');
  for(let i=0;i<10&&receipt.state!=='completed';i++)receipt=await worker();
  same(receipt.state,'completed','server completed');same(receipt.processed,receipt.total,'all canonical pieces');
  await owner(db);same(await value(db,'SELECT count(*)::int FROM public.production_stage_readings'),0,'no fabricated readings');same(await value(db,'SELECT count(*)::int FROM public.production_entries'),0,'no fabricated OEE');
  same(await value(db,'SELECT state FROM private.external_packaging_imports WHERE id=$1',[p.id]),'completed','existing canonical job final');
  same(await value(db,"SELECT count(*)::int FROM private.external_packaging_evidence WHERE step_code='shipping'"),0,'shipping never inferred');
  same(await value(db,'SELECT count(*)::int FROM private.file_job_context_v1'),0,'private context released');
 });
 await scenario('permission revocation before confirmation stops without business effects',async()=>{
  const f=await seed(702,3);await actor(OPERATOR);const p=await preview(f);const job=await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-702']);
  await owner(db);await db.query('UPDATE public.profiles SET active=false WHERE id=$1',[OPERATOR]);
  const receipt=await worker();same(receipt.state,'stopped','revocation interrupts');same(receipt.error_code,'42501','explicit authority failure');
  same(await value(db,"SELECT state FROM private.external_packaging_imports WHERE id=$1",[p.id]),'preview','no confirm effect');
  same(await value(db,"SELECT count(*)::int FROM private.external_packaging_decisions WHERE import_id=$1 AND processed",[p.id]),0,'no processed decision');
  same(receipt.job_id,job.job_id,'receipt stable');
 });
 await scenario('changed composition produces explicit conflict and preserves prior report',async()=>{
  const f=await seed(703,2);await actor();const p=await preview(f);await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-703']);
  await owner(db);await db.query("UPDATE public.production_pieces SET is_blocked=true WHERE id=$1",[f.pieces[1]]);
  const receipt=await worker();same(receipt.state,'conflict','no blind retry of domain conflict');same(receipt.processed,0,'no partial concealed');
 });
 await scenario('cross-sector job status denied and stop preserves partial effects',async()=>{
  const f=await seed(704,31);await actor(OPERATOR);const p=await preview(f);const job=await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-704']);
  await actor(OPERATOR,OTHER_SECTOR);await reject(()=>rpc(db,'get_file_job_v1',[job.job_id]),/setor|autorização|disponível|DENIED/i);
  await worker();const partial=await worker();same(partial.state,'queued','bounded checkpoint');same(partial.processed,25,'canonical 25 decisions');
  await actor(OPERATOR);const stopped=await rpc(db,'stop_file_job_v1',[job.job_id]);same(stopped.state,'stopped','cancellation explicit');same(stopped.processed,25,'confirmed effects retained');
  same((await worker()).state,'idle','stopped job never restarts');
 });
 await scenario('two current users confirming the same source share one canonical job',async()=>{
  const f=await seed(705,3);await actor(ADMIN);const a=await preview(f);await actor(ADMIN2);const b=await preview(f);
  assert.notEqual(a.id,b.id);checks+=1;
  await actor(ADMIN);const first=await rpc(db,'queue_external_packaging_v1',[a.id,'TEST-705']);
  await actor(ADMIN2);const second=await rpc(db,'queue_external_packaging_v1',[b.id,'TEST-705']);same(second.job_id,first.job_id,'deduplicated across preview IDs and authors');
  await reject(()=>rpc(db,'confirm_external_packaging_v1',[b.id,'TEST-705']),/executor durável/);
  await owner(db);same(await value(db,"SELECT count(*)::int FROM private.file_jobs_v1 WHERE kind='external'"),1,'one queue record');
  same(await value(db,"SELECT count(*)::int FROM system_audit_logs WHERE action='external_packaging.duplicate_confirmation' AND user_id=$1",[ADMIN2]),1,'second authority confirmation audited');
 });
 await scenario('checkpoint slower than its lease is retried, never reported as lost authorization',async()=>{
  const name='20261215153000_file_job_expired_lease_recoverable_v1.sql',body=async folder=>(await read(`supabase/${folder}/${name}`)).replace(/^BEGIN;\n/m,'').replace(/COMMIT;\s*$/,'');
  const current=()=>value(db,"SELECT pg_get_functiondef('private.process_file_job_v1()'::regprocedure)"),original=await current();
  const f=await seed(713,3);await actor();const p=await preview(f);const queued=await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-713']);await worker();await owner(db);
  // Same worker with a one-second lease, and a checkpoint that outlives it.
  const shortLease=async()=>{const definition=await current();await db.exec(definition.replace("interval '60 seconds'","interval '1 second'"));return definition;};
  const slow=async ending=>db.exec(`CREATE OR REPLACE FUNCTION private.external_packaging_apply(p_import_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN PERFORM pg_sleep(1.1);${ending} END$$`);
  const requeue=()=>db.query("UPDATE private.file_jobs_v1 SET state='queued',consecutive_failures=0,last_error_code=NULL,last_error=NULL,next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1",[queued.job_id]);
  const identityLost="IF private.file_job_actor_v1() IS NULL THEN RAISE EXCEPTION 'Sem autorização' USING errcode='42501'; END IF;RETURN NULL;",finishedLate="RETURN jsonb_build_object('processed',3,'state','completed');";
  await slow(identityLost);await shortLease();
  same((await worker()).state,'stopped','defect reproduced: slow checkpoint stops for good');await owner(db);await requeue();
  await db.exec(original);await db.exec(await body('migrations'));await db.exec(await body('migrations'));const fixed=await shortLease();
  let receipt=await worker();same(receipt.state,'recoverable','lost identity after the lease is retried');same(receipt.error_code,'57014','classified as delay');await owner(db);await requeue();
  await slow(finishedLate);receipt=await worker();same(receipt.state,'recoverable','late success is retried, not failed');same(receipt.processed,0,'late effects discarded');await owner(db);await requeue();
  await db.query('UPDATE public.profiles SET active=false WHERE id=$1',[ADMIN]);
  receipt=await worker();same(receipt.state,'stopped','real revocation still stops');same(receipt.error_code,'42501','real revocation keeps its code');
  await owner(db);await db.exec(fixed);await db.exec(await body('rollbacks'));same(await current(),original,'exact rollback');
 });
 await scenario('query cancellation persists bounded retries instead of rolling claim back forever',async()=>{
  const f=await seed(706,3);await actor();const p=await preview(f);const queued=await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-706']);
  await worker();await owner(db);
  await db.exec("CREATE OR REPLACE FUNCTION private.external_packaging_apply(p_import_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN RAISE EXCEPTION 'Injected cancellation' USING errcode='57014'; END$$");
  for(let n=1;n<=5;n++){
   const failed=await worker();same(failed.state,n<5?'recoverable':'failed','bounded retry '+n);same(failed.error_code,'57014','cancellation classified');
   same(failed.attempts,n+1,'claim attempts persisted');await owner(db);await db.query("UPDATE private.file_jobs_v1 SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1",[queued.job_id]);
  }
  await actor();await reject(()=>rpc(db,'confirm_external_packaging_v1',[p.id,'TEST-706']),/executor durável/);
  const resumed=await rpc(db,'resume_file_job_v1',[queued.job_id]);same(resumed.state,'queued','explicit fresh-authority resume');
  same(resumed.job_id,queued.job_id,'same idempotent work retained');
  await owner(db);same(await value(db,"SELECT count(*)::int FROM system_audit_logs WHERE action='file_job.explicit_resume'"),1,'manual resume audited');
 });
 await scenario('durable preview waits for PCP and never applies production before explicit confirmation',async()=>{
  const f=await seed(707,3);await owner(db);await db.query("UPDATE promob_import_batches SET status='processing' WHERE id=$1",[f.batch]);
  await actor(OPERATOR);
  const source=Buffer.from('Lote;Pedido;Codigo;Quantidade\nTEST-707;ORDER-707;PIECE-707-0;1');
  const queued=await rpc(db,'queue_external_packaging_preview_v1',[f.batch,'synthetic.csv',source.toString('base64'),{lot:0,order:1,identifier:2,quantity:3,machining:-1}]);
  same(queued.durable,true,'exact received bytes accepted');same(queued.kind,'external_preview','preparation contract');
  same((await worker()).state,'waiting_pcp','no incomplete complement');
  await owner(db);await db.query("UPDATE private.file_jobs_v1 SET state='recoverable',consecutive_failures=4,last_error_code='55P03',last_error='synthetic prior parent contention' WHERE id=$1",[queued.job_id]);
  await db.query("SELECT private.file_job_append_event_v1($1,'checkpoint_failed')",[queued.job_id]);
  for(let n=0;n<7;n++){
   await owner(db);await db.query("UPDATE private.file_jobs_v1 SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1",[queued.job_id]);
   const waiting=await worker();same(waiting.state,'waiting_pcp','benign incomplete PCP wait '+n);same(waiting.error_code,null,'benign wait clears current error '+n);
   await owner(db);same(await value(db,'SELECT consecutive_failures FROM private.file_jobs_v1 WHERE id=$1',[queued.job_id]),0,'waiting never consumes consecutive error budget '+n);
  }
  same(await value(db,"SELECT count(*)::int FROM private.file_job_events_v1 WHERE job_id=$1 AND event_type='checkpoint_failed' AND error_code='55P03'",[queued.job_id]),1,'past parent contention remains in append-only history');
  await owner(db);await db.query("UPDATE promob_import_batches SET status='processed' WHERE id=$1",[f.batch]);await db.query("UPDATE private.file_jobs_v1 SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1",[queued.job_id]);
  const prepared=await worker();same(prepared.state,'completed','preview prepared after PCP complete');same(prepared.processed,0,'no production applied');
  await owner(db);same(await value(db,"SELECT state FROM private.external_packaging_imports WHERE id=$1",[prepared.resource_id]),'preview','explicit later confirmation still required');
  same(await value(db,'SELECT count(*)::int FROM private.external_packaging_evidence'),0,'no external stage evidence');same(await value(db,'SELECT count(*)::int FROM replacement_orders'),0,'no replacement request from preview');
  await actor(OPERATOR);const status=await rpc(db,'get_external_packaging_status_v2',[f.batch,0]);same(Object.hasOwn(status,'selection'),false,'light status omits integral population');same(status.latest.id,prepared.resource_id,'saved preview discoverable');
 });
 await scenario('PCP original is sealed and its real commit engine runs after browser closure',async()=>{
  const f=await seed(708,0);const original=Buffer.from('synthetic PCP original');const hash=createHash('sha256').update(original).digest('hex');
  await owner(db);await db.query("UPDATE promob_import_batches SET imported_by=$2,status='pending',file_size=$3,raw_xml_storage_path='synthetic/original.csv' WHERE id=$1",[f.batch,ADMIN,original.length]);
  await actor();const queued=await rpc(db,'begin_pcp_file_job_v1',[f.batch,hash,original.length,51,{order_code:'PCP-708',lot_code:'TEST-708',customer:'SYNTHETIC',project_name:'SYNTHETIC'}]);
  same(queued.durable,false,'receiving is not durable acceptance');
  await rpc(db,'stage_pcp_file_job_part_v1',[queued.job_id,'original',0,original.toString('base64'),null]);
  await reject(()=>rpc(db,'accept_pcp_file_job_v1',[queued.job_id]),/composição incompleta/);
  const rows=Array.from({length:51},(_,n)=>({row_number:n+1,generalLotCode:'TEST-708',clientLotCode:'PCP-LOT-708',orderCode:'PCP-708',customer:'SYNTHETIC',projectName:'SYNTHETIC',barcode:`000708-${n}`,physicalBarcode:`000708-${n}`,pieceCode:'000123.USI',pieceName:'Lateral',quantity:1,route:'CORTAR-BORDEAR',sourceFormat:'csv',raw_cells:[]}));
  const parts=[rows.slice(0,50),rows.slice(50)];
  await reject(()=>rpc(db,'stage_pcp_file_job_rows_batch_v1',[queued.job_id,0,[parts[0],[]]]),/Bloco de composição inválido/);
  await owner(db);same(await value(db,"SELECT count(*)::int FROM private.file_job_parts_v1 WHERE job_id=$1 AND kind='rows'",[queued.job_id]),0,'invalid second part rolls back the whole request');
  await actor(ADMIN2);
  await reject(()=>rpc(db,'stage_pcp_file_job_rows_batch_v1',[queued.job_id,0,parts]),/outra conta/);
  await actor();
  await rpc(db,'stage_pcp_file_job_part_v1',[queued.job_id,'rows',0,null,rows.slice(0,50)]);
  await rpc(db,'stage_pcp_file_job_rows_batch_v1',[queued.job_id,0,parts]);
  await rpc(db,'stage_pcp_file_job_rows_batch_v1',[queued.job_id,0,parts]);
  await reject(()=>rpc(db,'stage_pcp_file_job_part_v1',[queued.job_id,'rows',0,null,[{...rows[0],barcode:'OTHER'},...rows.slice(1,50)]]),/diverge/);
  const accepted=await rpc(db,'accept_pcp_file_job_v1',[queued.job_id]);same(accepted.durable,true,'all original bytes/hash and normalized rows sealed');
  const discovered=await rpc(db,'list_pcp_file_jobs_v1',[null,20]);same(discovered.jobs.map(job=>job.job_id),[queued.job_id],'another device discovers the account job without local ID');
  same(Object.hasOwn(discovered.jobs[0],'original_bytes'),false,'discovery never transfers originals');
  await actor(ADMIN2);same((await rpc(db,'list_pcp_file_jobs_v1',[null,20])).jobs.length,0,'default discovery isolated by account');
  same((await rpc(db,'list_pcp_file_jobs_v1',[f.batch,20])).jobs[0].job_id,queued.job_id,'explicit authorized batch status shared');await actor();
  await reject(()=>rpc(db,'commit_pcp_import',[f.batch,'PCP-708','TEST-708','SYNTHETIC','SYNTHETIC','pcp_promob_semicolon_v2',2,rows.slice(0,50),false]),/executor durável/);
  const partial=await worker();same(partial.state,'queued','first bounded real PCP commit');same(partial.processed,50,'50-row canonical checkpoint');
  const done=await worker();same(done.state,'completed','server finalization');same(done.processed,51,'all physical rows');
  await owner(db);same(await value(db,'SELECT count(*)::int FROM production_pieces WHERE pcp_import_batch_id=$1',[f.batch]),51,'canonical physical count');
  same(await value(db,"SELECT original_bytes=$2::bytea AND file_hash=encode(sha256(original_bytes),'hex') FROM private.file_jobs_v1 WHERE id=$1",[queued.job_id,original]),true,'immutable original retained with verified hash');
  same(await value(db,'SELECT count(*)::int FROM production_entries'),0,'no operator production fabricated');
 });
 await scenario('monitoring keeps accepted active work ahead of 25 future uploads and 25 completed records',async()=>{
  const original=Buffer.from('synthetic monitor original'),hash=createHash('sha256').update(original).digest('hex');
  const create=async(n,accept)=>{
   await actor();const f=await seed(n,0);await owner(db);await db.query("UPDATE promob_import_batches SET imported_by=$2,status='pending',file_size=$3,raw_xml_storage_path=$4 WHERE id=$1",[f.batch,ADMIN,original.length,`synthetic/monitor-${n}.csv`]);
   await actor();const job=await rpc(db,'begin_pcp_file_job_v1',[f.batch,hash,original.length,1,{order_code:`PCP-${n}`,lot_code:`TEST-${n}`,customer:'SYNTHETIC',project_name:'SYNTHETIC'}]);
   if(!accept)return job;
   await rpc(db,'stage_pcp_file_job_part_v1',[job.job_id,'original',0,original.toString('base64'),null]);
   const row={row_number:1,generalLotCode:`TEST-${n}`,clientLotCode:`PCP-LOT-${n}`,orderCode:`PCP-${n}`,customer:'SYNTHETIC',projectName:'SYNTHETIC',barcode:`000${n}-1`,physicalBarcode:`000${n}-1`,pieceCode:'000123.USI',pieceName:'Lateral',quantity:1,route:'CORTAR-BORDEAR',sourceFormat:'csv',raw_cells:[]};
   await rpc(db,'stage_pcp_file_job_part_v1',[job.job_id,'rows',0,null,[row]]);return rpc(db,'accept_pcp_file_job_v1',[job.job_id]);
  };
  const oldest=await create(720,true);await owner(db);await db.query("UPDATE private.file_jobs_v1 SET next_attempt_at=clock_timestamp()+interval '1 day' WHERE id=$1",[oldest.job_id]);
  for(let n=721;n<=745;n++)await create(n,false);
  const completed=[];for(let n=746;n<=770;n++){const job=await create(n,true);same((await worker()).state,'completed','real canonical terminal fixture '+n);completed.push(job.job_id);}
  await owner(db);await db.query("UPDATE private.file_jobs_v1 SET updated_at=updated_at-interval '6 minutes',completed_at=completed_at-interval '6 minutes' WHERE id=ANY($1::uuid[])",[completed]);
  await actor();const first=await rpc(db,'list_pcp_file_jobs_v1',[null,20]);same(first.jobs[0].job_id,oldest.job_id,'old accepted work remains on first monitoring page');
  same(first.jobs.slice(1).every(job=>job.state==='receiving'),true,'future receiving metadata follows accepted work');
  const extended=await rpc(db,'list_pcp_file_jobs_v1',[null,50]);same(extended.jobs.filter(job=>job.state==='completed').length,24,'bounded list puts terminal history after receiving');same(extended.jobs[26].job_id,completed.at(-1),'terminal history is recent first');
  await create(772,false);const recent=await create(771,true);same((await worker()).state,'completed','new terminal publishes after 26 future receiving records');
  await actor();same((await rpc(db,'list_pcp_file_jobs_v1',[null,20])).jobs.slice(0,2).map(job=>job.job_id),[oldest.job_id,recent.job_id],'fresh completion remains immediately visible before receiving backlog');
  await actor(ADMIN2);same((await rpc(db,'list_pcp_file_jobs_v1',[null,20])).jobs,[],'priority does not widen account discovery');
  await actor(ADMIN,OTHER_SECTOR);same((await rpc(db,'list_pcp_file_jobs_v1',[null,20])).jobs,[],'priority does not widen sector discovery');
 });
 await scenario('stale execution token and expired lease cannot apply a canonical decision',async()=>{
  const f=await seed(709,3);await actor();const p=await preview(f);const queued=await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-709']);await worker();
  await owner(db);await db.query("UPDATE private.file_jobs_v1 SET state='processing',execution_token=10,lease_until=clock_timestamp()+interval '60 seconds' WHERE id=$1",[queued.job_id]);
  await db.query('INSERT INTO private.file_job_context_v1 VALUES(txid_current(),$1,9)',[queued.job_id]);
  await reject(()=>value(db,'SELECT private.external_packaging_apply($1)',[p.id]),/executor durável/);
  await db.exec('UPDATE private.file_job_context_v1 SET execution_token=10');await db.query("UPDATE private.file_jobs_v1 SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1",[queued.job_id]);
  await reject(()=>value(db,'SELECT private.external_packaging_apply($1)',[p.id]),/executor durável/);
  same(await value(db,'SELECT count(*)::int FROM private.external_packaging_decisions WHERE import_id=$1 AND processed',[p.id]),0,'no stale effects');
 });
 await scenario('caller cannot fabricate principal context and current profile is revalidated between checkpoints',async()=>{
  const f=await seed(710,31);await actor(OPERATOR);const p=await preview(f);const queued=await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-710']);
  await reject(()=>db.query('INSERT INTO private.file_job_context_v1 VALUES(txid_current(),$1,1)',[queued.job_id]),/permission/i);
  await db.query("SELECT set_config('file_job.actor',$1,true)",[ADMIN]);same(await value(db,'SELECT private.file_job_actor_v1()'),OPERATOR,'custom claim setting ignored');
  await worker();const partial=await worker();same(partial.processed,25,'first checkpoint canonical');
  await owner(db);await db.query('UPDATE profiles SET active=false WHERE id=$1',[OPERATOR]);const interrupted=await worker();same(interrupted.state,'stopped','revoked authority stops next mutation');same(interrupted.processed,25,'partial remains truthful');
  await actor(ADMIN);await reject(()=>rpc(db,'apply_external_packaging_chunk_v1',[p.id]),/executor durável/);
  const stopped=await rpc(db,'stop_file_job_v1',[queued.job_id]);same(stopped.error_code,'USER_STOPPED','explicit intervention releases work safely');
  await owner(db);same(await value(db,'SELECT count(*)::int FROM private.external_packaging_decisions WHERE import_id=$1 AND processed',[p.id]),25,'confirmed partial not undone');
 });
 await scenario('ordinary authenticated caller keeps its principal and selected sector despite a private job context',async()=>{
  const f=await seed(715,3);await actor(ADMIN);const p=await preview(f);const queued=await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-715']);await worker();await owner(db);
  await db.query("UPDATE private.file_jobs_v1 SET state='processing',execution_token=9,lease_until=clock_timestamp()+interval '60 seconds' WHERE id=$1",[queued.job_id]);
  await db.query('INSERT INTO private.file_job_context_v1 VALUES(txid_current(),$1,9)',[queued.job_id]);
  await actor(OPERATOR,OTHER_SECTOR);
  same(await value(db,'SELECT private.file_job_actor_v1()'),OPERATOR,'real JWT subject takes precedence over job author');
  await reject(()=>value(db,'SELECT private.ws_requested_sector()'),/WORKSPACE_ACCESS_DENIED/);
  same(await value(db,'SELECT public.get_my_role()'),'operator','browser never inherits job admin role');
  await owner(db);same(await value(db,'SELECT private.file_job_sector_v1()'),null,'job sector unavailable with a real JWT subject');
 });
 await scenario('private context metadata drift cannot elevate a browser principal',async()=>{
  const f=await seed(714,3);await actor(ADMIN);const p=await preview(f);const queued=await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-714']);await worker();await owner(db);
  await db.query("UPDATE private.file_jobs_v1 SET state='processing',execution_token=9,lease_until=clock_timestamp()+interval '60 seconds' WHERE id=$1",[queued.job_id]);
  await db.exec('GRANT INSERT ON private.file_job_context_v1 TO authenticated;CREATE POLICY injected_context_insert ON private.file_job_context_v1 FOR INSERT TO authenticated WITH CHECK(true)');
  await actor(OPERATOR);await db.query('INSERT INTO private.file_job_context_v1 VALUES(txid_current(),$1,9)',[queued.job_id]);
  same(await value(db,'SELECT private.file_job_actor_v1()'),OPERATOR,'forged owner context ignored when private ACL changes');
  await reject(()=>value(db,'SELECT private.file_job_sector_v1()'),/permission/i);
  await owner(db);same(await value(db,'SELECT private.file_job_sector_v1()'),null,'forged sector context ignored when private ACL changes');await actor(OPERATOR);
  await reject(()=>rpc(db,'apply_external_packaging_chunk_v1',[p.id]),/contrato privado do executor mudou/);
  await owner(db);same(await value(db,'SELECT count(*)::int FROM private.external_packaging_decisions WHERE import_id=$1 AND processed',[p.id]),0,'no industrial effects under forged context');
 });
 await scenario('automatic retry retains an authoritative failure event after successful completion',async()=>{
  const f=await seed(716,3);await actor(OPERATOR);const p=await preview(f);const queued=await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-716']);await worker();await owner(db);
  await reject(()=>value(db,"SELECT private.file_job_append_event_v1($1,'completed')",[queued.job_id]),/FILE_JOB_EVENT_STATE_MISMATCH/);
  const canonical=await value(db,"SELECT pg_get_functiondef('private.external_packaging_apply(uuid)'::regprocedure)");
  await db.exec("CREATE OR REPLACE FUNCTION private.external_packaging_apply(p_import_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN RAISE EXCEPTION 'SYNTHETIC RAW ERROR MUST NEVER BE STORED' USING errcode='57014';END$$");
  same((await worker()).state,'recoverable','failure receipt persists');await owner(db);
  same(await value(db,"SELECT count(*)::int FROM private.file_job_events_v1 WHERE job_id=$1 AND event_type='checkpoint_failed' AND error_code='57014'",[queued.job_id]),1,'bounded failure appended');
  await db.exec(canonical);await db.query("UPDATE private.file_jobs_v1 SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1",[queued.job_id]);
  const completed=await worker();same(completed.state,'completed','same work retries successfully');same(completed.error_code,null,'current receipt clears resolved error');await owner(db);
  const history=(await db.query('SELECT event_type,error_code,event_actor_id,processed FROM private.file_job_events_v1 WHERE job_id=$1 ORDER BY event_sequence',[queued.job_id])).rows;
  same(history.map(event=>event.event_type),['checkpoint_failed','completed'],'history survives latest-error reset');same(history[0].error_code,'57014','original failure preserved');same(history[1].event_actor_id,OPERATOR,'headless completion actor derives from job');same(history[1].processed,3,'completion records only canonical processed pieces');
  const audit=(await db.query("SELECT user_id,metadata FROM public.system_audit_logs WHERE metadata->>'job_id'=$1 ORDER BY created_at,id",[queued.job_id])).rows;
  same(audit.length,2,'admin audit receives both event projections');same(audit.every(row=>row.user_id===OPERATOR),true,'real persisted author retained');same(JSON.stringify(audit).includes('SYNTHETIC RAW ERROR'),false,'raw database error excluded');
  same(await value(db,"SELECT count(*)::int FROM private.file_job_events_v1 e JOIN private.ws_ownership w ON w.relation_name='system_audit_logs' AND w.resource_id=e.id::text AND w.sector_id=e.sector_id WHERE e.job_id=$1",[queued.job_id]),2,'audit history linked to actual job sector');
 });
 await scenario('explicit stop preserves previous failure and records the current stopping actor once',async()=>{
  const f=await seed(717,3);await actor(OPERATOR);const p=await preview(f);const queued=await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-717']);await worker();await owner(db);
  await db.exec("CREATE OR REPLACE FUNCTION private.external_packaging_apply(p_import_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN RAISE EXCEPTION 'synthetic' USING errcode='57014';END$$");
  await worker();await actor(ADMIN);const stopped=await rpc(db,'stop_file_job_v1',[queued.job_id]);same(stopped.error_code,'USER_STOPPED','receipt shows explicit stop');await rpc(db,'stop_file_job_v1',[queued.job_id]);await owner(db);
  const history=(await db.query("SELECT * FROM private.file_job_events_v1 WHERE job_id=$1 AND event_type='explicit_stop'",[queued.job_id])).rows;
  same(history.length,1,'idempotent stop adds one event');same(history[0].previous_error_code,'57014','stopping never erases prior failure');same(history[0].previous_state,'recoverable','previous disposition retained');same(history[0].event_actor_id,ADMIN,'current stopping actor audited');same(history[0].job_actor_id,OPERATOR,'original author retained separately');
 });
 await scenario('deleted Auth author stops safely while event identity remains in private history',async()=>{
  const f=await seed(718,3);await actor(OPERATOR);const p=await preview(f);const queued=await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-718']);await worker();await owner(db);
  await db.query('DELETE FROM private.test_sector_grants WHERE profile_id=$1',[OPERATOR]);await db.query('DELETE FROM public.profiles WHERE id=$1',[OPERATOR]);await db.query('DELETE FROM auth.users WHERE id=$1',[OPERATOR]);
  const stopped=await worker();same(stopped.state,'stopped','missing author stops next checkpoint');same(stopped.error_code,'42501','explicit missing-author authority failure');await owner(db);
  same(await value(db,'SELECT event_actor_id FROM private.file_job_events_v1 WHERE job_id=$1',[queued.job_id]),OPERATOR,'historical actor survives Auth deletion');
  same(await value(db,"SELECT a.user_id FROM public.system_audit_logs a JOIN private.file_job_events_v1 e ON e.id=a.id WHERE e.job_id=$1",[queued.job_id]),null,'existing audit foreign key contract preserved');
  same(await value(db,'SELECT count(*)::int FROM private.external_packaging_decisions WHERE import_id=$1 AND processed',[p.id]),0,'no industrial mutation after actor disappears');
 });
 await scenario('derived consultation preparation commits before any industrial checkpoint',async()=>{
  const f=await seed(711,3);await actor();const p=await preview(f);await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-711']);await worker();await owner(db);
  // This test seam injects a two-checkpoint projection response; it verifies the
  // canonical mutator consumes the readiness contract without faking progress.
  await db.exec(`CREATE TABLE private.test_source_preparation_progress(total integer NOT NULL);INSERT INTO private.test_source_preparation_progress VALUES(0);
   CREATE FUNCTION private.prepare_consultation_source_features_v2(uuid,integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$DECLARE prepared integer;BEGIN UPDATE private.test_source_preparation_progress SET total=total+250 RETURNING total INTO prepared;RETURN jsonb_build_object('enabled',true,'ready',prepared>=500,'prepared',prepared,'remaining',greatest(0,500-prepared));END$$;
   REVOKE ALL ON FUNCTION private.prepare_consultation_source_features_v2(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;`);
  const preparing=await worker();same(preparing.state,'queued','preparation checkpoint saved');same(preparing.processed,0,'no fabricated piece progress');
  await owner(db);same(await value(db,'SELECT count(*)::int FROM private.external_packaging_evidence'),0,'no early completion evidence');
  same(await value(db,"SELECT (summary->>'projection_prepared')::int FROM private.external_packaging_imports WHERE id=$1",[p.id]),250,'cumulative preparation saved');
  const finished=await worker();same(finished.state,'completed','ready projection permits normal canonical checkpoint');same(finished.processed,3,'real physical effects afterward');
 });
 await scenario('rollback requires drained work and preserves originals, receipts and exact prior functions',async()=>{
  const rollback=(await read('supabase/rollbacks/20261030024759_durable_file_jobs_v1.sql')).replace(/^BEGIN;\n/,'').replace(/COMMIT;\s*$/,'');
  const f=await seed(712,3);await actor();const p=await preview(f);const queued=await rpc(db,'queue_external_packaging_v1',[p.id,'TEST-712']);
  await owner(db);await reject(()=>db.exec(rollback),/DRAIN_OR_EXPLICIT_STOP_REQUIRED/);
  await actor();await rpc(db,'stop_file_job_v1',[queued.job_id]);await owner(db);
  const dependencyRollback=(await read('supabase/rollbacks/20261030034415_durable_worker_principal_dependencies_v1.sql')).replace(/^BEGIN;\n/,'').replace(/COMMIT;\s*$/,'');
  // Admission is the latest writer of the canonical PCP journal. Restore it
  // before older supplements compare their exact saved journal snapshots.
  if(process.env.LEOFLOW_PREVIEW_ADMISSION_FIX==='1'){
   const local=await value(db,"SELECT jsonb_build_object('search_path',current_setting('search_path'),'lock_timeout',current_setting('lock_timeout'),'statement_timeout',current_setting('statement_timeout'))");
   await db.exec((await read('supabase/rollbacks/20261102001500_pcp_csv_admission_parent_locks_v1.sql')).replace(/^BEGIN;\r?\n/m,'').replace(/COMMIT;\s*$/,''));
   // These files normally have separate transactions. This scenario removes
   // BEGIN/COMMIT, so also restore SET LOCAL before older snapshot guards.
   for(const [name,setting]of Object.entries(local))await db.query('SELECT set_config($1,$2,true)',[name,setting]);
  }
  if(process.env.LEOFLOW_CONTEXT_PLAN_BASELINE!=='1')await db.exec(contextRollbackBody);
  if(extraActorRollback)await db.exec((await read(extraActorRollback)).replace(/^BEGIN;\r?\n/m,'').replace(/COMMIT;\s*$/,''));
  await db.exec((await read('supabase/rollbacks/20261030142355_durable_monitor_completion_window_v1.sql')).replace(/^BEGIN;\n/,'').replace(/COMMIT;\s*$/,''));
  await db.exec((await read('supabase/rollbacks/20261030140421_durable_job_monitor_priority_v1.sql')).replace(/^BEGIN;\n/,'').replace(/COMMIT;\s*$/,''));
  if(extraOrdersRollback)await db.exec((await read(extraOrdersRollback)).replace(/^BEGIN;\n/,'').replace(/COMMIT;\s*$/,''));
  if(extraReadableRollback)await db.exec((await read(extraReadableRollback)).replace(/^BEGIN;\n/,'').replace(/COMMIT;\s*$/,''));
  await db.exec((await read('supabase/rollbacks/20261030151930_durable_preview_wait_before_parent_lock_v1.sql')).replace(/^BEGIN;\n/,'').replace(/COMMIT;\s*$/,''));
  await db.exec((await read('supabase/rollbacks/20261030035611_durable_job_audit_history_v1.sql')).replace(/^BEGIN;\n/,'').replace(/COMMIT;\s*$/,''));
  await db.exec(dependencyRollback);
  await db.exec('SAVEPOINT acl_drift');await db.exec('GRANT EXECUTE ON FUNCTION public.get_my_role() TO anon');
  await reject(()=>db.exec(rollback),/FUNCTION_DRIFT/);await db.exec('ROLLBACK TO SAVEPOINT acl_drift;RELEASE SAVEPOINT acl_drift');
  const before=await value(db,"SELECT jsonb_build_object('jobs',(SELECT jsonb_agg(to_jsonb(j) ORDER BY id) FROM private.file_jobs_v1 j),'imports',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM private.external_packaging_imports i),'events',(SELECT jsonb_agg(to_jsonb(e) ORDER BY event_sequence) FROM private.file_job_events_v1 e),'audit',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.system_audit_logs a))");
  await db.exec(rollback);
  same(await value(db,"SELECT jsonb_build_object('jobs',(SELECT jsonb_agg(to_jsonb(j) ORDER BY id) FROM private.file_jobs_v1 j),'imports',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM private.external_packaging_imports i),'events',(SELECT jsonb_agg(to_jsonb(e) ORDER BY event_sequence) FROM private.file_job_events_v1 e),'audit',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.system_audit_logs a))"),before,'all files, receipts and effects retained');
  same(await value(db,"SELECT bool_and(md5(pg_get_functiondef(to_regprocedure(identity)))=before_hash) FROM private.file_job_function_journal_v1"),true,'all original definitions restored exactly');
  same(await value(db,'SELECT external_enabled OR pcp_enabled OR consumer_enabled FROM private.file_job_settings_v1'),false,'admission and consumer disabled');
  same(await value(db,"SELECT (SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton)=(SELECT before_snapshot FROM private.file_job_contract_journal_v1 WHERE name='collection_piece_status_scope_contract_v1')"),true,'historical contract snapshot restored byte for byte');
  same(await value(db,'SELECT private.collection_piece_status_contract_valid_v1()'),false,'rollback preserves documented stale baseline seal state');
  same(await value(db,'SELECT private.collection_piece_details_contract_valid_v1()'),true,'rollback preserves valid details envelope');
 });
 await scenario('pending PCP permits only authorized header/upload metadata before its first physical commit',async()=>{
  const f=await seed(713,0);await owner(db);await db.query('DELETE FROM production_lots WHERE id=$1',[f.lot]);
  await db.query("UPDATE promob_import_batches SET imported_by=$2,status='pending',file_size=3,raw_xml_storage_path='synthetic/pending.csv' WHERE id=$1",[f.batch,ADMIN]);
  await actor();await rpc(db,'begin_pcp_file_job_v1',[f.batch,'a'.repeat(64),3,1,{order_code:'ORDER-713',lot_code:'TEST-713'}]);
  await actor(OPERATOR);const header=await rpc(db,'get_external_packaging_status_v2',[f.batch,0]);
  same(header.metadata_only,true,'bounded header before physical composition');same(header.waiting_pcp,true,'explicit incomplete PCP state');same(header.can_mutate,true,'current official CSV authority');
  same(header.rows,[],'no physical rows exposed');same(header.active,null,'no prior report details exposed');same(header.history,[],'no history outside full authorization');
  await reject(()=>rpc(db,'get_external_packaging_status_v2',[f.batch,100]),/Aguarde a composição/);
  await actor(OPERATOR,OTHER_SECTOR);await reject(()=>rpc(db,'get_external_packaging_status_v2',[f.batch,0]),/DENIED|setor/i);
  await owner(db);await db.query("UPDATE profiles SET permissions=permissions||'{\"view_order_consultation\":false}'::jsonb WHERE id=$1",[OPERATOR]);
  await actor(OPERATOR);await reject(()=>rpc(db,'get_external_packaging_status_v2',[f.batch,0]),/permissão|setor/i);
 });
 if(globalThis.__DURABLE_AFTER_DATABASE_TESTS)await globalThis.__DURABLE_AFTER_DATABASE_TESTS(db,{actor,worker,seed,rpc,value,owner,id,SECTOR,OPERATOR,ADMIN});
 console.log(JSON.stringify({status:'PASS',checks,engine:globalThis.__DURABLE_FIXTURE_DATABASE?'Isolated native PostgreSQL':'PGlite PostgreSQL',synthetic:true,productionWrites:false}));
} catch(error) {
 console.error({message:error.message,code:error.code,detail:error.detail,where:error.where,position:error.position,internalPosition:error.internalPosition,internalQuery:error.internalQuery,stack:error.stack});process.exitCode=1;
} finally {await db.close();}

