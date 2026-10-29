import assert from 'node:assert/strict';
import {readFile,readdir}from'node:fs/promises';
import {PGlite}from'@electric-sql/pglite';

const db=new PGlite();const root=new URL('../../',import.meta.url);
const read=name=>readFile(new URL(name,root),'utf8');
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const actor=id(90),otherActor=id(91),sector=id(1),otherSector=id(2),batch=id(10),lot=id(20),order=id(30),piece=id(100),image=id(400),source=id(401);
let checks=0;const check=async(label,fn)=>{await fn();checks++;console.log(`PASS ${label}`);};
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const call=()=>val('SELECT public.delete_promob_import_batch($1)',[batch]);
const resume=(batchId=batch)=>val('SELECT public.resume_deleted_pcp_cleanup_v1($1)',[batchId]);
const scope=async(user=actor,selected=sector)=>{
 await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('test.sector',$2,false)",[user||'',selected||'']);await db.exec('SET ROLE authenticated');
};
const owned=async(relation,key,selected=sector)=>db.query('INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id)VALUES($1,$2,$3)ON CONFLICT DO NOTHING',[relation,key,selected]);
const reset=async(n=2)=>{
 await db.exec('RESET ROLE');
 const tables=(await db.query("SELECT n.nspname||'.'||c.relname name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='r'AND n.nspname IN('public','private','storage')")).rows.map(x=>x.name);
 await db.exec('TRUNCATE '+tables.join(',')+' CASCADE');
 await db.query("INSERT INTO public.profiles(id,role,active,permissions)VALUES($1,'manager',true,'{\"manage_pcp\":true,\"view_pcp\":true}'),($2,'manager',true,'{\"manage_pcp\":true,\"view_pcp\":true}')",[actor,otherActor]);
 await db.query("INSERT INTO public.production_orders(id,status)VALUES($1,'planned')",[order]);await owned('production_orders',order);
 await db.query("INSERT INTO public.promob_import_batches(id,status,imported_by,file_name,general_lot_code,raw_xml_storage_path)VALUES($1,'processed',$2,'SYNTHETIC.csv','SYN-DELETE','test/source.csv')",[batch,otherActor]);await owned('promob_import_batches',batch);
 await db.query("INSERT INTO public.production_lots(id,pcp_import_batch_id,production_order_id,order_id,status,current_status)VALUES($1,$2,$3,$3,'planned','planned')",[lot,batch,order]);await owned('production_lots',lot);
 const rows=JSON.stringify(Array.from({length:n},(_,i)=>({id:id(100+i),uid:'SYN-'+i,tag_id:id(10000+i),tag:'SYN-TAG-'+i})));
 await db.query("INSERT INTO public.production_pieces(id,piece_uid,traceability_code,lot_id,pcp_import_batch_id,production_order_id,status,is_active,route_steps,completed_steps,packaging_status)SELECT r.id,r.uid,r.uid,$2,$3,$4,'planned',true,ARRAY['cut','packaging'],'{}','pending'FROM jsonb_to_recordset($1::jsonb)r(id uuid,uid text)",[rows,lot,batch,order]);
 await db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id)SELECT 'production_pieces',id::text,$1 FROM public.production_pieces",[sector]);
 await db.query("INSERT INTO public.production_tags(id,piece_id,lot_id,tag_value,active)SELECT r.tag_id,r.id,$2,r.tag,true FROM jsonb_to_recordset($1::jsonb)r(id uuid,tag_id uuid,tag text)",[rows,lot]);
 await db.query("INSERT INTO public.pcp_import_rows(id,batch_id,barcode_normalized,raw_cells)VALUES($1,$2,'SYN-0','[\"original\"]')",[id(300),batch]);
 await db.query("INSERT INTO storage.objects(id,bucket_id,name,owner_id)VALUES($1,'pcp-piece-images',$2,$4),($3,'productive-backups','test/source.csv',$4)",[image,batch+'/diagram.png',source,otherActor]);
 await db.query("INSERT INTO public.pcp_piece_images(id,batch_id,file_key,original_name,storage_path,uploaded_by,sha256,byte_size)VALUES($1,$2,'DIAGRAM.PNG','diagram.png',$3,$4,$5,3)",[id(500),batch,batch+'/diagram.png',otherActor,'a'.repeat(64)]);
 await db.query("INSERT INTO private.external_packaging_imports(id,batch_id,state,is_active,file_name,file_hash,file_bytes)VALUES($1,$2,'preview',false,'missing.csv',$3,decode('616263','hex'))",[id(600),batch,'b'.repeat(64)]);
 await db.query("INSERT INTO private.external_packaging_decisions(id,import_id,piece_id,root_piece_id,processed,action)VALUES(1,$1,$2,$2,false,'missing')",[id(600),piece]);
 await scope();
};
const metadata=()=>val("SELECT jsonb_build_object('hash',md5(pg_get_functiondef(oid)),'owner',proowner,'acl',proacl::text,'config',proconfig)FROM pg_proc WHERE oid='public.delete_promob_import_batch(uuid)'::regprocedure");
try{
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA auth;CREATE SCHEMA private;CREATE SCHEMA sector_workspace;CREATE SCHEMA storage;
 CREATE FUNCTION auth.uid()RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 CREATE FUNCTION auth.role()RETURNS text LANGUAGE sql STABLE AS $$SELECT 'authenticated'::text$$;`);
 await db.exec(await read('tests/import-deletion/fixtures/dependency-schema.sql'));
 await db.exec(`CREATE TABLE public.system_audit_logs(id uuid DEFAULT gen_random_uuid()PRIMARY KEY,user_id uuid,action text,entity text,entity_id text,metadata jsonb,success boolean);
 CREATE FUNCTION private.ws_requested_sector()RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;
 CREATE FUNCTION private.sector_can_read(selected uuid)RETURNS boolean LANGUAGE sql STABLE AS $$SELECT selected IN('${sector}','${otherSector}')AND EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid()AND active IS TRUE)$$;
 CREATE FUNCTION private.ws_matches_in_sector(selected uuid,relation_name text,body jsonb)RETURNS boolean LANGUAGE sql STABLE AS $$SELECT EXISTS(SELECT 1 FROM private.ws_ownership o WHERE o.relation_name=$2 AND o.resource_id=$3->>'id'AND o.sector_id=$1)$$;
 GRANT USAGE ON SCHEMA auth,private,storage,sector_workspace TO authenticated,anon,service_role;
 GRANT SELECT ON public.profiles TO authenticated;
 ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
 GRANT SELECT,DELETE ON storage.objects TO authenticated;
 `);
 await db.exec(await read('tests/import-deletion/fixtures/has-permission-production.sql'));
 for(const t of ['profiles','promob_import_batches','production_lots','production_pieces','production_orders','production_stage_readings','production_collection_events','production_entries','production_events']){
  await db.exec(`CREATE VIEW sector_workspace.${t} AS SELECT * FROM public.${t};`);
 }
 await db.exec(await read('tests/import-deletion/fixtures/delete-promob-production.sql'));
 await db.exec('REVOKE ALL ON FUNCTION public.delete_promob_import_batch(uuid)FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.delete_promob_import_batch(uuid)TO authenticated;GRANT EXECUTE ON FUNCTION public.delete_promob_import_batch(uuid)TO service_role;');
 const before=await metadata();assert.equal(before.hash,'b494c624962c10bf192b9c7558c1ac7b');
 const name=(await readdir(new URL('supabase/migrations/',root))).filter(x=>x.endsWith('_pcp_import_deletion_indexed_atomic.sql')).sort().at(-1);assert.ok(name);
 await db.exec(await read(`supabase/migrations/${name}`));
 const beforeConcurrency=await metadata();
 await db.exec(`CREATE TABLE private.external_packaging_context(txid bigint,actor_id uuid,batch_id uuid);
 CREATE TABLE private.progress_refresh_probe_v1(batch_id uuid,active_pieces integer,cancelled_pieces integer);
 CREATE TABLE private.progress_refresh_failure_v1(batch_id uuid PRIMARY KEY);
 CREATE FUNCTION private.collection_immediate_context_active_v3()RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
 CREATE FUNCTION public.refresh_pcp_batch_progress(p_batch_id uuid)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
 BEGIN
  IF EXISTS(SELECT 1 FROM private.progress_refresh_failure_v1 WHERE batch_id=p_batch_id)THEN RAISE EXCEPTION 'SYNTHETIC_REFRESH_FAILURE';END IF;
  INSERT INTO private.progress_refresh_probe_v1 SELECT p_batch_id,count(*)FILTER(WHERE is_active),count(*)FILTER(WHERE status='cancelled') FROM public.production_pieces WHERE pcp_import_batch_id=p_batch_id;
  RETURN jsonb_build_object('batch_id',p_batch_id);
 END $$;`);
 await db.exec(await read('tests/import-deletion/fixtures/sync-pcp-batch-progress-production.sql'));
 await db.exec('REVOKE ALL ON FUNCTION public.sync_pcp_batch_progress_from_piece()FROM PUBLIC;CREATE TRIGGER trg_sync_pcp_batch_progress_from_piece AFTER UPDATE OF completed_steps,status,pcp_import_batch_id,route_steps ON public.production_pieces FOR EACH ROW EXECUTE FUNCTION public.sync_pcp_batch_progress_from_piece();');
 const syncMetadata=()=>val("SELECT jsonb_build_object('hash',md5(pg_get_functiondef(oid)),'owner',proowner,'acl',proacl::text,'config',proconfig)FROM pg_proc WHERE oid='public.sync_pcp_batch_progress_from_piece()'::regprocedure");
 const beforeSync=await syncMetadata();
 const concurrencyName=(await readdir(new URL('supabase/migrations/',root))).find(x=>x.endsWith('_pcp_batch_deletion_concurrency.sql'));assert.ok(concurrencyName);
 const concurrencyMigration=await read(`supabase/migrations/${concurrencyName}`);
 const concurrencyRollback=await read(`supabase/rollbacks/${concurrencyName}`);
 await db.exec('BEGIN;'+concurrencyMigration+'COMMIT;');
 const afterConcurrency=await metadata();const afterSync=await syncMetadata();
 await db.exec('BEGIN;'+concurrencyMigration+'COMMIT;');
 await check('concurrency patch is idempotent and preserves both function owners, ACLs and settings',async()=>{
  assert.deepEqual(await metadata(),afterConcurrency);assert.deepEqual(await syncMetadata(),afterSync);
  for(const field of ['owner','acl','config']){assert.deepEqual(afterConcurrency[field],beforeConcurrency[field]);assert.deepEqual(afterSync[field],beforeSync[field]);}
 });
 await check('bulk refresh context is private and cannot be forged by any API role',async()=>{
  for(const role of ['anon','authenticated','service_role'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE'])assert.equal(await val('SELECT has_table_privilege($1,$2,$3)',[role,'private.pcp_batch_deletion_progress_context_v1',privilege]),false);
  await scope();await assert.rejects(db.exec(`INSERT INTO private.pcp_batch_deletion_progress_context_v1 VALUES(txid_current(),'${actor}','${batch}','${sector}')`),/permission denied/);await db.exec('RESET ROLE');
 });
 const after=await metadata();console.log(JSON.stringify({patchedDefinitions:after,cleanupHash:await val("SELECT md5(pg_get_functiondef('private.can_cleanup_deleted_pcp_object(text,text,uuid)'::regprocedure))"),resumePrivateHash:await val("SELECT md5(pg_get_functiondef('private.resume_deleted_pcp_cleanup_v1(uuid)'::regprocedure))"),resumePublicHash:await val("SELECT md5(pg_get_functiondef('public.resume_deleted_pcp_cleanup_v1(uuid)'::regprocedure))")}));
 await check('RPC owner and ACL preserved; only bounded function settings intentionally change',async()=>{assert.equal(after.owner,before.owner);assert.equal(after.acl,before.acl);assert.ok(after.config.includes('statement_timeout=60s'));});
 await reset();
 const result=await call();
 await check('unstarted batch is atomically removed with exact counts and a retained receipt',async()=>{
  assert.equal(result.mode,'hard_deleted');assert.equal(result.had_production,false);assert.equal(result.deleted_pieces,2);assert.equal(result.deleted_lots,1);assert.equal(result.deleted_orders,1);assert.equal(result.storage_cleanup.length,2);
  await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*)FROM public.promob_import_batches'),0);assert.equal(await val('SELECT count(*)FROM public.production_pieces'),0);assert.equal(await val('SELECT count(*)FROM public.production_tags'),0);
  assert.equal(await val('SELECT count(*)FROM public.pcp_piece_images'),0);assert.equal(await val('SELECT count(*)FROM private.external_packaging_imports'),0);assert.equal(await val('SELECT count(*)FROM private.pcp_import_deletion_receipts'),1);assert.equal(await val('SELECT count(*)FROM storage.objects'),2);
 });
 await scope();await check('same actor and sector can replay an already committed deletion',async()=>{const replay=await call();assert.equal(replay.idempotent,true);assert.equal(replay.batch_header_hash,result.batch_header_hash);assert.equal(replay.storage_cleanup.length,2);});
 await check('recovery endpoint returns only an already committed deletion with the same outcome contract',async()=>{const replay=await resume();assert.equal(replay.mode,'hard_deleted');assert.equal(replay.batch_id,batch);assert.equal(replay.idempotent,true);assert.equal(replay.storage_cleanup.length,2);assert.equal(replay.batch_header_hash,result.batch_header_hash);});
 await check('private receipts and manifests remain inaccessible directly',async()=>{
  await assert.rejects(db.query('SELECT * FROM private.pcp_import_deletion_receipts'),/permission denied/);await assert.rejects(db.query('DELETE FROM private.pcp_import_deletion_objects'),/permission denied/);
 });
 await check('receipt authorizes only its exact committed storage object identity',async()=>{
  assert.equal(await val('SELECT private.can_cleanup_deleted_pcp_object($1,$2,$3)',['pcp-piece-images',batch+'/diagram.png',image]),true);
  assert.equal(await val('SELECT private.can_cleanup_deleted_pcp_object($1,$2,$3)',['pcp-piece-images',batch+'/other.png',image]),false);
  assert.equal(await val('SELECT private.can_cleanup_deleted_pcp_object($1,$2,$3)',['pcp-piece-images',batch+'/diagram.png',id(999)]),false);
 });
 await scope(actor,null);await check('Storage request without an explicit workspace cannot use its receipt',async()=>{
  assert.equal(await val('SELECT count(*)FROM storage.objects'),0);assert.equal((await db.query('DELETE FROM storage.objects RETURNING id')).rows.length,0);await assert.rejects(call(),/autorizados no PCP/);await assert.rejects(resume());
 });await scope();
 await check('Storage RLS exposes only committed manifest objects; other paths and identities remain hidden',async()=>{
  await db.exec('RESET ROLE');await db.query("INSERT INTO storage.objects(id,bucket_id,name,owner_id)VALUES($1,'pcp-piece-images',$2,$3)",[id(999),batch+'/other.png',actor]);await scope();
  assert.equal(await val('SELECT count(*)FROM storage.objects'),2);
  assert.equal((await db.query('DELETE FROM storage.objects WHERE id=$1 RETURNING id',[id(999)])).rows.length,0);
 });
 for(const[label,user,selected]of[['different actor',otherActor,sector],['other sector',actor,otherSector],['anonymous',null,sector]]){
  await scope(user,selected);await check(`${label} cannot replay the deletion or clean its objects`,async()=>{await assert.rejects(call());await assert.rejects(resume());assert.equal(await val('SELECT private.can_cleanup_deleted_pcp_object($1,$2,$3)',['pcp-piece-images',batch+'/diagram.png',image]),false);assert.equal(await val('SELECT count(*)FROM storage.objects'),0);assert.equal((await db.query('DELETE FROM storage.objects RETURNING id')).rows.length,0);});
 }
 await scope();await check('Storage can delete its exact manifest after commit and replay excludes removed identities',async()=>{
  assert.equal((await db.query('DELETE FROM storage.objects WHERE id=$1 RETURNING id',[image])).rows.length,1);
  assert.equal((await call()).storage_cleanup.length,1);
  await db.exec('RESET ROLE');await db.query("INSERT INTO storage.objects(id,bucket_id,name,owner_id)VALUES($1,'pcp-piece-images',$2,$3)",[id(998),batch+'/diagram.png',actor]);await scope();
  assert.equal((await db.query('DELETE FROM storage.objects WHERE id=$1 RETURNING id',[id(998)])).rows.length,0);
  assert.equal((await call()).storage_cleanup.length,1);
  assert.equal((await resume()).storage_cleanup.length,1);
 });
 await scope();await db.exec('RESET ROLE');
 await db.query("INSERT INTO public.promob_import_batches(id,status,raw_xml_storage_path)VALUES($1,'processed','test/source.csv')",[id(11)]);await scope();
 await check('a source path referenced by another live batch remains protected',async()=>assert.equal(await val('SELECT private.can_cleanup_deleted_pcp_object($1,$2,$3)',['productive-backups','test/source.csv',source]),false));
 await reset();await check('unknown batch without a receipt cannot mint cleanup rights',async()=>{await assert.rejects(val('SELECT public.delete_promob_import_batch($1)',[id(987)]),/não encontrada/);assert.equal(await val('SELECT count(*)FROM storage.objects'),0);});
 await check('forged local recovery ID cannot initiate an active batch deletion or create a receipt',async()=>{await assert.rejects(resume(),/ainda existe/);await assert.rejects(resume(id(987)),/Recibo de exclusão indisponível/);await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*)FROM public.production_pieces'),2);assert.equal(await val('SELECT count(*)FROM private.pcp_import_deletion_receipts'),0);});
 await reset();await db.exec('RESET ROLE');await db.exec('ALTER TABLE public.promob_import_batches ENABLE ROW LEVEL SECURITY;GRANT SELECT ON public.promob_import_batches TO authenticated;');await scope();
 await check('invisible existing batch cannot be deleted by cleanup recovery',async()=>{assert.equal(await val('SELECT count(*)FROM public.promob_import_batches'),0);await assert.rejects(resume(),/ainda existe/);await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*)FROM public.production_pieces'),2);assert.equal(await val('SELECT count(*)FROM private.pcp_import_deletion_receipts'),0);});
 await db.exec('ALTER TABLE public.promob_import_batches DISABLE ROW LEVEL SECURITY');
 await reset();await scope(actor,otherSector);await check('explicit wrong sector cannot delete an existing batch',async()=>{await assert.rejects(call(),/indisponível neste setor/);await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*)FROM public.production_pieces'),2);});
 await reset();await call();await db.exec('RESET ROLE');await db.exec("UPDATE private.pcp_import_deletion_receipts SET header_hash='different'");await scope();
 await check('inconsistent immutable header hash blocks replay and Storage cleanup',async()=>{await assert.rejects(call(),/recibo indisponível/);await assert.rejects(resume());assert.equal(await val('SELECT count(*)FROM storage.objects'),0);});
 await reset();await call();await db.exec('RESET ROLE');await db.exec("UPDATE private.pcp_import_deletion_receipts SET batch_header=batch_header||'{\"file_name\":\"tampered.csv\"}'");await scope();
 await check('changed retained source header cannot replay or authorize Storage cleanup',async()=>{await assert.rejects(call(),/recibo indisponível/);await assert.rejects(resume());assert.equal(await val('SELECT count(*)FROM storage.objects'),0);});
 for(const[label,mutate]of[['inactive',"UPDATE public.profiles SET active=false WHERE id='"+actor+"'"],['permission revoked',"UPDATE public.profiles SET permissions='{}'WHERE id='"+actor+"'"]]){
  await reset();await call();await db.exec('RESET ROLE');await db.exec(mutate);await scope();
  await check(`${label} after deletion cannot reuse its old Storage receipt`,async()=>{await assert.rejects(call());await assert.rejects(resume());assert.equal(await val('SELECT count(*)FROM storage.objects'),0);assert.equal((await db.query('DELETE FROM storage.objects RETURNING id')).rows.length,0);});
 }
 for(const[label,mutate]of[['inactive',"UPDATE public.profiles SET active=false WHERE id='"+actor+"'"],['permission revoked',"UPDATE public.profiles SET permissions='{}'WHERE id='"+actor+"'"],['operator role',"UPDATE public.profiles SET role='operator'WHERE id='"+actor+"'"]]){
  await reset();await db.exec('RESET ROLE');await db.exec(mutate);await scope();await check(`${label} cannot delete or mint a receipt`,async()=>{await assert.rejects(call());await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*)FROM private.pcp_import_deletion_receipts'),0);assert.equal(await val('SELECT count(*)FROM public.production_pieces'),2);});
 }
 for(const role of ['admin','manager'])for(const permission of ['view_pcp','manage_pcp']){
  await reset();await db.exec('RESET ROLE');await db.query("UPDATE public.profiles SET role=$1,permissions=permissions||jsonb_build_object($2::text,false)WHERE id=$3",[role,permission,actor]);await scope();
  await check(`${role} explicit ${permission}=false blocks deletion despite role defaults`,async()=>{await assert.rejects(call(),/autorizados no PCP/);await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*)FROM private.pcp_import_deletion_receipts'),0);assert.equal(await val('SELECT count(*)FROM public.production_pieces'),2);});
  await reset();await call();await db.exec('RESET ROLE');await db.query("UPDATE public.profiles SET role=$1,permissions=permissions||jsonb_build_object($2::text,false)WHERE id=$3",[role,permission,actor]);await scope();
  await check(`${role} explicit ${permission}=false revokes committed Storage receipt`,async()=>{await assert.rejects(call(),/autorizados no PCP/);await assert.rejects(resume());assert.equal(await val('SELECT count(*)FROM storage.objects'),0);assert.equal((await db.query('DELETE FROM storage.objects RETURNING id')).rows.length,0);});
 }
 const preserveCases=[
  ['reading',"INSERT INTO public.production_stage_readings(id,piece_id,lot_id,production_order_id,status)VALUES('"+id(700)+"','"+piece+"','"+lot+"','"+order+"','approved')"],
  ['collection event',"INSERT INTO public.production_collection_events(id,pcp_import_batch_id,piece_id,lot_id)VALUES('"+id(701)+"','"+batch+"','"+piece+"','"+lot+"')"],
  ['production entry',"INSERT INTO public.production_entries(id,pcp_import_batch_id,lot_id)VALUES('"+id(702)+"','"+batch+"','"+lot+"')"],
  ['manual production',"INSERT INTO public.manual_production_records(id,pcp_import_batch_id,quantity)VALUES('"+id(703)+"','"+batch+"',1)"],
  ['unknown production event',"INSERT INTO public.production_events(id,piece_id,lot_id,event_type)VALUES('"+id(709)+"','"+piece+"','"+lot+"',NULL)"],
  ['outbox decision',"INSERT INTO public.collection_projection_outbox(id,piece_id,lot_id)VALUES('"+id(704)+"','"+piece+"','"+lot+"')"],
  ['legacy trace',"INSERT INTO public.rastreabilidade_pecas(id,ordem_producao_id)VALUES('"+id(705)+"','"+order+"')"],
  ['accepted external evidence',"UPDATE private.external_packaging_imports SET state='completed';UPDATE private.external_packaging_decisions SET processed=true;INSERT INTO private.external_packaging_evidence(import_id,piece_id,step_code,proven)VALUES('"+id(600)+"','"+piece+"','cut',false)"],
 ];
 for(const[label,sql]of preserveCases){
  await reset();await db.exec('RESET ROLE');await db.exec(sql);const facts=await val("SELECT jsonb_build_object('readings',(SELECT jsonb_agg(to_jsonb(t))FROM public.production_stage_readings t),'entries',(SELECT jsonb_agg(to_jsonb(t))FROM public.production_entries t),'events',(SELECT jsonb_agg(to_jsonb(t))FROM public.production_collection_events t),'manual',(SELECT jsonb_agg(to_jsonb(t))FROM public.manual_production_records t),'outbox',(SELECT jsonb_agg(to_jsonb(t))FROM public.collection_projection_outbox t),'legacy',(SELECT jsonb_agg(to_jsonb(t))FROM public.rastreabilidade_pecas t),'external',(SELECT jsonb_agg(to_jsonb(t))FROM private.external_packaging_evidence t))");await scope();
  await check(`${label} selects cancellation while preserving every industrial fact and source file`,async()=>{
   const cancelled=await call();assert.equal(cancelled.mode,'cancelled_preserving_history');assert.equal(cancelled.had_production,true);assert.deepEqual(cancelled.storage_cleanup,[]);
   await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*)FROM public.production_pieces'),2);assert.equal(await val('SELECT count(*)FROM storage.objects'),2);assert.equal(await val('SELECT count(*)FROM public.pcp_piece_images'),1);assert.equal(await val('SELECT count(*)FROM private.pcp_import_deletion_receipts'),0);
   const now=await val("SELECT jsonb_build_object('readings',(SELECT jsonb_agg(to_jsonb(t))FROM public.production_stage_readings t),'entries',(SELECT jsonb_agg(to_jsonb(t))FROM public.production_entries t),'events',(SELECT jsonb_agg(to_jsonb(t))FROM public.production_collection_events t),'manual',(SELECT jsonb_agg(to_jsonb(t))FROM public.manual_production_records t),'outbox',(SELECT jsonb_agg(to_jsonb(t))FROM public.collection_projection_outbox t),'legacy',(SELECT jsonb_agg(to_jsonb(t))FROM public.rastreabilidade_pecas t),'external',(SELECT jsonb_agg(to_jsonb(t))FROM private.external_packaging_evidence t))");assert.deepEqual(now,facts);
   const notes=await val('SELECT notes FROM public.promob_import_batches');await scope();const repeat=await call();assert.equal(repeat.idempotent,true);await db.exec('RESET ROLE');assert.equal(await val('SELECT notes FROM public.promob_import_batches'),notes);
   await scope();await assert.rejects(resume(),/ainda existe/);assert.equal(await val('SELECT count(*)FROM storage.objects'),0);assert.equal((await db.query('DELETE FROM storage.objects RETURNING id')).rows.length,0);
  });
 }
 await reset();await db.exec('RESET ROLE');await db.query("UPDATE private.ws_ownership SET sector_id=$1 WHERE relation_name='production_pieces'AND resource_id=$2",[otherSector,piece]);await scope();
 await check('conflicting child ownership blocks the entire transaction',async()=>{await assert.rejects(call(),/setor ausentes ou conflitantes/);await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*)FROM public.production_pieces'),2);assert.equal(await val('SELECT count(*)FROM private.pcp_import_deletion_receipts'),0);});
 await reset();await db.exec('RESET ROLE');await db.query("INSERT INTO public.production_lots(id,production_order_id,order_id,status)VALUES($1,$2,$2,'planned')",[id(21),order]);await owned('production_lots',id(21));await scope();
 await check('shared production order and unrelated child lot are retained',async()=>{const deleted=await call();assert.equal(deleted.deleted_orders,0);assert.equal(deleted.retained_shared_orders,1);await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*)FROM public.production_orders'),1);assert.equal(await val('SELECT count(*)FROM public.production_lots'),1);});
 await check('existing CSV, collector and initial import paths do not consult the new bulk context',async()=>{
  for(const path of ['csv','collector','import']){
   await reset();await db.exec('RESET ROLE');
   if(path==='import')await db.query("INSERT INTO public.production_pieces(id,piece_uid,traceability_code,status,is_active)VALUES($1,'ATTACH','ATTACH','planned',true)",[id(9998)]);
   await db.exec('BEGIN');
   if(path==='csv')await db.query('INSERT INTO private.external_packaging_context VALUES(txid_current(),$1,$2)',[actor,batch]);
   if(path==='collector')await db.exec("SELECT set_config('acprod.collection_v3_decision','on',true);CREATE OR REPLACE FUNCTION private.collection_immediate_context_active_v3()RETURNS boolean LANGUAGE sql AS $$SELECT true$$;");
   await db.exec('DROP TABLE private.pcp_batch_deletion_progress_context_v1');
   if(path==='import')await db.query('UPDATE public.production_pieces SET pcp_import_batch_id=$1 WHERE id=$2',[batch,id(9998)]);
   else await db.query("UPDATE public.production_pieces SET status='in_progress'WHERE id=$1",[piece]);
   assert.equal(await val('SELECT count(*)FROM private.progress_refresh_probe_v1'),0);
   await db.exec('ROLLBACK');
  }
 });
 await reset(3000);await db.exec('RESET ROLE');
 await db.query("INSERT INTO public.production_stage_readings(id,piece_id,lot_id,production_order_id,status)VALUES($1,$2,$3,$4,'approved')",[id(700),piece,lot,order]);await scope();
 await check('3000-piece cancellation computes canonical progress once after every piece is inactive',async()=>{
  const cancelled=await call();assert.equal(cancelled.mode,'cancelled_preserving_history');assert.equal(cancelled.preserved_pieces,3000);
  await db.exec('RESET ROLE');const calls=(await db.query('SELECT * FROM private.progress_refresh_probe_v1')).rows;
  assert.equal(calls.length,1);assert.equal(calls[0].batch_id,batch);assert.equal(calls[0].active_pieces,0);
  assert.equal(await val('SELECT count(*)FROM private.pcp_batch_deletion_progress_context_v1'),0);
  assert.equal(await val('SELECT count(*)FROM public.production_stage_readings'),1);assert.equal(await val('SELECT count(*)FROM storage.objects'),2);
  await scope();const repeated=await call();assert.equal(repeated.idempotent,true);await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*)FROM private.progress_refresh_probe_v1'),1);
 });
 await reset();await db.exec('RESET ROLE');
 await db.query("INSERT INTO public.promob_import_batches(id,status,file_name,general_lot_code)VALUES($1,'processed','OTHER.csv','OTHER')",[id(11)]);
 await db.query("INSERT INTO public.production_pieces(id,piece_uid,traceability_code,pcp_import_batch_id,status,is_active,route_steps,completed_steps)VALUES($1,'OTHER','OTHER',$2,'planned',true,ARRAY['cut','packaging'],'{}')",[id(9999),id(11)]);
 await check('bulk context suppresses only its exact transaction, actor, sector and batch',async()=>{
  await db.exec('BEGIN');
  await db.query('INSERT INTO private.pcp_batch_deletion_progress_context_v1 VALUES(txid_current(),$1,$2,$3)',[actor,batch,sector]);
  await db.query("UPDATE public.production_pieces SET status='in_progress'WHERE id=$1",[piece]);
  assert.equal(await val('SELECT count(*)FROM private.progress_refresh_probe_v1'),0);
  await db.query("UPDATE public.production_pieces SET status='in_progress'WHERE id=$1",[id(9999)]);
  assert.equal(await val('SELECT count(*)FROM private.progress_refresh_probe_v1 WHERE batch_id=$1',[id(11)]),1);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[otherActor]);
  await db.query("UPDATE public.production_pieces SET status='planned'WHERE id=$1",[piece]);
  assert.equal(await val('SELECT count(*)FROM private.progress_refresh_probe_v1 WHERE batch_id=$1',[batch]),1);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('test.sector',$2,true)",[actor,otherSector]);
  await db.query("UPDATE public.production_pieces SET status='in_progress'WHERE id=$1",[piece]);
  assert.equal(await val('SELECT count(*)FROM private.progress_refresh_probe_v1 WHERE batch_id=$1',[batch]),2);
  await db.exec('ROLLBACK');assert.equal(await val('SELECT count(*)FROM private.pcp_batch_deletion_progress_context_v1'),0);
 });
 await reset();await db.exec('RESET ROLE');
 await db.query("INSERT INTO public.production_stage_readings(id,piece_id,lot_id,production_order_id,status)VALUES($1,$2,$3,$4,'approved')",[id(700),piece,lot,order]);
 await db.query('INSERT INTO private.progress_refresh_failure_v1 VALUES($1)',[batch]);await scope();
 await check('a final-refresh failure rolls back cancellation, audit and private context together',async()=>{
  await assert.rejects(call(),/SYNTHETIC_REFRESH_FAILURE/);await db.exec('RESET ROLE');
  assert.equal(await val('SELECT count(*)FROM private.pcp_batch_deletion_progress_context_v1'),0);
  assert.equal(await val('SELECT count(*)FROM private.progress_refresh_probe_v1'),0);
  assert.equal(await val('SELECT count(*)FROM public.production_pieces WHERE is_active'),2);
  assert.equal(await val('SELECT status FROM public.promob_import_batches'),'processed');
  assert.equal(await val('SELECT count(*)FROM public.system_audit_logs'),0);
 });
 await reset(2701);await scope();
 await check('2701-piece import removes tags and pieces with indexed foreign keys and bounded manifest',async()=>{const large=await call();assert.equal(large.deleted_pieces,2701);assert.equal(large.storage_cleanup.length,2);await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*)FROM public.production_tags'),0);assert.equal(await val('SELECT count(*)FROM public.production_pieces'),0);});
 await check('all three missing foreign-key access indexes exist',async()=>assert.equal(await val("SELECT count(*)FROM pg_indexes WHERE indexname IN('idx_pcp_delete_tags_piece','idx_pcp_delete_tags_lot','idx_pcp_delete_piece_original')"),3));
 await db.exec('RESET ROLE');
 await check('cleanup resume wrapper is invoker and neither function grants anonymous/service-role access',async()=>{
  assert.equal(await val("SELECT prosecdef FROM pg_proc WHERE oid='public.resume_deleted_pcp_cleanup_v1(uuid)'::regprocedure"),false);
  for(const signature of ['private.resume_deleted_pcp_cleanup_v1(uuid)','public.resume_deleted_pcp_cleanup_v1(uuid)'])for(const role of ['anon','service_role'])assert.equal(await val('SELECT has_function_privilege($1,$2,\'EXECUTE\')',[role,signature]),false);
 });
 await check('concurrency rollback restores both exact functions while preserving facts and deletion receipts',async()=>{
  const count=await val('SELECT count(*)FROM private.pcp_import_deletion_receipts');
  await db.exec('BEGIN;'+concurrencyRollback+'COMMIT;');
  assert.deepEqual(await metadata(),beforeConcurrency);assert.deepEqual(await syncMetadata(),beforeSync);
  assert.equal(await val('SELECT count(*)FROM private.pcp_import_deletion_receipts'),count);
  assert.equal(await val("SELECT to_regclass('private.pcp_batch_deletion_progress_context_v1')"),null);
 });
 await check('concurrency migration rejects a changed trigger before installing any bypass',async()=>{
  await db.exec("ALTER FUNCTION public.sync_pcp_batch_progress_from_piece()SET statement_timeout='2s'");
  await assert.rejects(db.exec('BEGIN;'+concurrencyMigration+'COMMIT;'),/PCP_DELETE_CONCURRENCY_DRIFT/);await db.exec('ROLLBACK');
  assert.equal(await val("SELECT to_regclass('private.pcp_batch_deletion_progress_context_v1')"),null);
  await db.exec(await read('tests/import-deletion/fixtures/sync-pcp-batch-progress-production.sql'));
 });
 await check('guarded rollback restores exact source/ACL/settings and retains receipts and access indexes',async()=>{
  const receiptCount=await val('SELECT count(*)FROM private.pcp_import_deletion_receipts');
  const rollback=(await readdir(new URL('supabase/rollbacks/',root))).filter(x=>x.endsWith('_pcp_import_deletion_indexed_atomic.sql')).sort().at(-1);
  await db.exec(await read(`supabase/rollbacks/${rollback}`));assert.deepEqual(await metadata(),before);
  assert.equal(await val('SELECT count(*)FROM private.pcp_import_deletion_receipts'),receiptCount);
  assert.equal(await val("SELECT count(*)FROM pg_policies WHERE policyname IN('pcp_deleted_receipt_read','pcp_deleted_receipt_cleanup')"),0);
  assert.equal(await val("SELECT has_function_privilege('authenticated','private.can_cleanup_deleted_pcp_object(text,text,uuid)','EXECUTE')"),false);
  assert.equal(await val("SELECT has_function_privilege('authenticated','public.resume_deleted_pcp_cleanup_v1(uuid)','EXECUTE')"),false);
  assert.equal(await val("SELECT has_function_privilege('authenticated','private.resume_deleted_pcp_cleanup_v1(uuid)','EXECUTE')"),false);
  assert.equal(await val("SELECT count(*)FROM pg_indexes WHERE indexname IN('idx_pcp_delete_tags_piece','idx_pcp_delete_tags_lot','idx_pcp_delete_piece_original')"),3);
  await db.exec(await read(`supabase/rollbacks/${rollback}`));assert.deepEqual(await metadata(),before);
 });
 await check('migration refuses changed baseline source before granting any cleanup policy',async()=>{
  await db.exec("ALTER FUNCTION public.delete_promob_import_batch(uuid)SET statement_timeout='2s'");
  await assert.rejects(db.exec(await read(`supabase/migrations/${name}`)),/PCP_DELETE_BASELINE_CHANGED/);await db.exec('ROLLBACK');
  assert.equal(await val("SELECT count(*)FROM pg_policies WHERE policyname IN('pcp_deleted_receipt_read','pcp_deleted_receipt_cleanup')"),0);
 });
 console.log(JSON.stringify({passed:true,checks,after,productionMutations:0,isolatedPostgreSQL:true}));
}finally{await db.close();}

