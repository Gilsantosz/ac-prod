import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { setup, read, migrationNames, owner, family, id, rpc, value, SECTOR, OTHER_SECTOR, ADMIN, ADMIN2, OPERATOR } from '../admin-batch-completion/setup.mjs';
import { installPcpSchema } from './pcp-schema.mjs';
import { installCollectionContracts } from './collection-schema.mjs';

const db = await setup();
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
 await db.exec("SELECT set_config('request.jwt.claim.sub','',false),set_config('request.jwt.claim.role','',false),set_config('request.headers','{}',false)");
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
 const migration = await read('supabase/migrations/20261030024759_durable_file_jobs_v1.sql');
 await db.exec(migration);
 same(await value(db,'SELECT private.collection_piece_status_contract_valid_v1()'),true,'current real status validator accepts versioned principal dependencies');
 same(await value(db,'SELECT private.collection_piece_details_contract_valid_v1()'),true,'current real detail validator preserved');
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
  for (const name of ['private.file_job_context_v1','private.file_jobs_v1','private.file_job_parts_v1'])
   same(await value(db, 'SELECT has_table_privilege($1,$2,\'SELECT,INSERT,UPDATE,DELETE\')', [role,name]), false, `${role} no private queue data`);
  same(await value(db, "SELECT has_function_privilege($1,'private.process_file_job_v1()','EXECUTE')",[role]), false, `${role} cannot consume`);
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
  await rpc(db,'stage_pcp_file_job_part_v1',[queued.job_id,'rows',0,null,rows.slice(0,50)]);
  await rpc(db,'stage_pcp_file_job_part_v1',[queued.job_id,'rows',0,null,rows.slice(0,50)]);
  await reject(()=>rpc(db,'stage_pcp_file_job_part_v1',[queued.job_id,'rows',0,null,[{...rows[0],barcode:'OTHER'},...rows.slice(1,50)]]),/diverge/);
  await rpc(db,'stage_pcp_file_job_part_v1',[queued.job_id,'rows',1,null,rows.slice(50)]);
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
  await db.exec('SAVEPOINT acl_drift');await db.exec('GRANT EXECUTE ON FUNCTION public.get_my_role() TO anon');
  await reject(()=>db.exec(rollback),/FUNCTION_DRIFT/);await db.exec('ROLLBACK TO SAVEPOINT acl_drift;RELEASE SAVEPOINT acl_drift');
  const before=await value(db,"SELECT jsonb_build_object('jobs',(SELECT jsonb_agg(to_jsonb(j) ORDER BY id) FROM private.file_jobs_v1 j),'imports',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM private.external_packaging_imports i))");
  await db.exec(rollback);
  same(await value(db,"SELECT jsonb_build_object('jobs',(SELECT jsonb_agg(to_jsonb(j) ORDER BY id) FROM private.file_jobs_v1 j),'imports',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM private.external_packaging_imports i))"),before,'all files, receipts and effects retained');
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
 console.log(JSON.stringify({status:'PASS',checks,engine:'PGlite PostgreSQL',synthetic:true,productionWrites:false}));
} catch(error) {
 console.error({message:error.message,code:error.code,detail:error.detail,where:error.where,position:error.position,internalPosition:error.internalPosition,internalQuery:error.internalQuery,stack:error.stack});process.exitCode=1;
} finally {await db.close();}
