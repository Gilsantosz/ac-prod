// Exclusão de importação PCP com produção: apaga tudo do banco (20261206170000).
// PostgreSQL isolado (PGlite); nenhum dado real nem conexão remota.
import assert from 'node:assert/strict';
import {readFile,readdir}from'node:fs/promises';
import {PGlite}from'@electric-sql/pglite';

const db=new PGlite();const root=new URL('../../',import.meta.url);
const read=name=>readFile(new URL(name,root),'utf8');
const migrationFile=async suffix=>{const name=(await readdir(new URL('supabase/migrations/',root))).filter(x=>x.endsWith(suffix)).sort().at(-1);assert.ok(name,suffix);return name;};
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const actor=id(90),otherActor=id(91),sector=id(1),otherSector=id(2),batch=id(10),lot=id(20),order=id(30),piece=id(100),image=id(400),source=id(401);
let checks=0;const check=async(label,fn)=>{await fn();checks++;console.log(`PASS ${label}`);};
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const call=(batchId=batch)=>val('SELECT public.delete_promob_import_batch($1)',[batchId]);
const count=table=>val(`SELECT count(*)::int FROM ${table}`);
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
// Every productive fact that must vanish with the batch.
const facts=['public.production_stage_readings','public.production_collection_events','public.production_entries','public.manual_production_records',
 'public.collection_projection_outbox','public.collection_projection_applied','public.rastreabilidade_pecas','private.external_packaging_evidence',
 'public.production_events','public.production_archive_jobs','public.production_archive_manifests','private.manual_daily_report_entries',
 'public.packing_volumes','public.packing_volume_items','public.packing_scans','public.shipments','public.shipment_items','public.shipment_scans',
 'public.shipment_exceptions','public.customer_cover_events','public.packages','public.replacement_orders','public.rework_orders','public.occurrences',
 'public.quality_nonconformities','public.production_tags','public.production_pieces','public.production_lots','public.promob_import_batches'];
const factCounts=async()=>{const out={};for(const t of facts)out[t]=await count(t);return out;};
const metadata=()=>val("SELECT jsonb_build_object('hash',md5(pg_get_functiondef(oid)),'owner',proowner,'acl',proacl::text,'config',proconfig)FROM pg_proc WHERE oid='public.delete_promob_import_batch(uuid)'::regprocedure");
try{
 await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA auth;CREATE SCHEMA private;CREATE SCHEMA sector_workspace;CREATE SCHEMA storage;
 CREATE FUNCTION auth.uid()RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 CREATE FUNCTION auth.role()RETURNS text LANGUAGE sql STABLE AS $$SELECT 'authenticated'::text$$;`);
 await db.exec(await read('tests/import-deletion/fixtures/dependency-schema.sql'));
 // Tables that only the full purge touches (columns/FKs as in production, 2026-12-06).
 await db.exec(`
 CREATE TABLE public.collection_projection_applied(outbox_id uuid NOT NULL REFERENCES public.collection_projection_outbox(id)ON DELETE RESTRICT);
 CREATE TABLE public.production_archive_jobs(id uuid PRIMARY KEY,lot_id uuid REFERENCES public.production_lots(id)ON DELETE CASCADE,status text);
 ALTER TABLE public.production_archive_manifests ADD FOREIGN KEY(job_id)REFERENCES public.production_archive_jobs(id)ON DELETE RESTRICT;
 CREATE TABLE private.manual_daily_report_entries(report_id uuid,row_key text,shift text,entry_id uuid REFERENCES public.production_entries(id));
 CREATE TABLE public.packing_volumes(id uuid PRIMARY KEY,lot_id uuid REFERENCES public.production_lots(id)ON DELETE CASCADE,production_order_id uuid REFERENCES public.production_orders(id)ON DELETE CASCADE);
 ALTER TABLE public.packing_volume_items ADD FOREIGN KEY(volume_id)REFERENCES public.packing_volumes(id)ON DELETE CASCADE;
 ALTER TABLE public.production_pieces ADD FOREIGN KEY(volume_id)REFERENCES public.packing_volumes(id)ON DELETE SET NULL;
 CREATE TABLE public.packing_scans(id uuid PRIMARY KEY,piece_id uuid REFERENCES public.production_pieces(id)ON DELETE SET NULL,volume_id uuid REFERENCES public.packing_volumes(id)ON DELETE CASCADE);
 CREATE TABLE public.shipments(id uuid PRIMARY KEY,lot_id uuid REFERENCES public.production_lots(id)ON DELETE SET NULL,order_id uuid REFERENCES public.production_orders(id)ON DELETE CASCADE);
 ALTER TABLE public.shipment_items ADD FOREIGN KEY(shipment_id)REFERENCES public.shipments(id)ON DELETE CASCADE;
 ALTER TABLE public.shipment_items ADD FOREIGN KEY(volume_id)REFERENCES public.packing_volumes(id)ON DELETE SET NULL;
 CREATE TABLE public.shipment_scans(id uuid PRIMARY KEY,piece_id uuid,volume_id uuid REFERENCES public.packing_volumes(id),shipment_id uuid REFERENCES public.shipments(id));
 CREATE TABLE public.shipment_exceptions(id uuid PRIMARY KEY,piece_id uuid,volume_id uuid REFERENCES public.packing_volumes(id),shipment_id uuid REFERENCES public.shipments(id));
 CREATE TABLE public.customer_cover_events(id uuid PRIMARY KEY,piece_id uuid,lot_id uuid,volume_id uuid REFERENCES public.packing_volumes(id),shipment_id uuid REFERENCES public.shipments(id));
 CREATE TABLE public.packages(id uuid PRIMARY KEY,lot_id uuid REFERENCES public.production_lots(id)ON DELETE CASCADE,order_id uuid REFERENCES public.production_orders(id)ON DELETE CASCADE);`);
 await db.exec(`CREATE TABLE public.system_audit_logs(id uuid DEFAULT gen_random_uuid()PRIMARY KEY,user_id uuid,action text,entity text,entity_id text,metadata jsonb,success boolean);
 CREATE FUNCTION private.ws_requested_sector()RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;
 CREATE FUNCTION private.sector_can_read(selected uuid)RETURNS boolean LANGUAGE sql STABLE AS $$SELECT selected IN('${sector}','${otherSector}')AND EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid()AND active IS TRUE)$$;
 CREATE FUNCTION private.ws_matches_in_sector(selected uuid,relation_name text,body jsonb)RETURNS boolean LANGUAGE sql STABLE AS $$SELECT EXISTS(SELECT 1 FROM private.ws_ownership o WHERE o.relation_name=$2 AND o.resource_id=$3->>'id'AND o.sector_id=$1)$$;
 GRANT USAGE ON SCHEMA auth,private,storage,sector_workspace TO authenticated,anon,service_role;
 GRANT SELECT ON public.profiles TO authenticated;
 ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
 GRANT SELECT,DELETE ON storage.objects TO authenticated;`);
 await db.exec(await read('tests/import-deletion/fixtures/has-permission-production.sql'));
 for(const t of ['profiles','promob_import_batches','production_lots','production_pieces','production_orders','production_stage_readings','production_collection_events','production_entries','production_events']){
  await db.exec(`CREATE VIEW sector_workspace.${t} AS SELECT * FROM public.${t};`);
 }
 await db.exec(await read('tests/import-deletion/fixtures/delete-promob-production.sql'));
 await db.exec('REVOKE ALL ON FUNCTION public.delete_promob_import_batch(uuid)FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.delete_promob_import_batch(uuid)TO authenticated;GRANT EXECUTE ON FUNCTION public.delete_promob_import_batch(uuid)TO service_role;');
 await db.exec(await read(`supabase/migrations/${await migrationFile('_pcp_import_deletion_indexed_atomic.sql')}`));
 await db.exec(`CREATE TABLE private.external_packaging_context(txid bigint,actor_id uuid,batch_id uuid);
 CREATE FUNCTION private.collection_immediate_context_active_v3()RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
 CREATE FUNCTION public.refresh_pcp_batch_progress(p_batch_id uuid)RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT jsonb_build_object('batch_id',p_batch_id)$$;`);
 await db.exec(await read('tests/import-deletion/fixtures/sync-pcp-batch-progress-production.sql'));
 await db.exec('REVOKE ALL ON FUNCTION public.sync_pcp_batch_progress_from_piece()FROM PUBLIC;CREATE TRIGGER trg_sync_pcp_batch_progress_from_piece AFTER UPDATE OF completed_steps,status,pcp_import_batch_id,route_steps ON public.production_pieces FOR EACH ROW EXECUTE FUNCTION public.sync_pcp_batch_progress_from_piece();');
 await db.exec('BEGIN;'+await read(`supabase/migrations/${await migrationFile('_pcp_batch_deletion_concurrency.sql')}`)+'COMMIT;');
 const previous=await metadata();assert.equal(previous.hash,'b4bd6cdc86adee5b8f769e440909a5dc');

 // A batch cancelled by the old rule (production started) before this migration.
 await reset();await db.exec('RESET ROLE');
 await db.query("INSERT INTO public.production_stage_readings(id,piece_id,lot_id,production_order_id,status)VALUES($1,$2,$3,$4,'approved')",[id(700),piece,lot,order]);
 await scope();const cancelled=await call();assert.equal(cancelled.mode,'cancelled_preserving_history');
 await db.exec('RESET ROLE');assert.equal(await val('SELECT status FROM public.promob_import_batches'),'cancelled');

 const migrationName=await migrationFile('_pcp_batch_delete_full_purge_v1.sql');
 const migration=await read(`supabase/migrations/${migrationName}`);
 const rollback=await read(`supabase/rollbacks/${migrationName}`);
 await db.exec(migration);
 const after=await metadata();
 console.log(JSON.stringify({fullPurgeHash:after.hash}));
 await db.exec(migration);
 await check('migration is idempotent and keeps owner, ACL and bounded settings',async()=>{
  assert.deepEqual(await metadata(),after);assert.equal(after.owner,previous.owner);assert.equal(after.acl,previous.acl);
  assert.ok(after.config.includes('statement_timeout=120s'));assert.ok(after.config.includes('lock_timeout=3s'));
 });
 await scope();
 await check('a batch already cancelled by the old rule is now deleted from the database',async()=>{
  const deleted=await call();assert.equal(deleted.mode,'hard_deleted');assert.equal(deleted.had_production,true);assert.equal(deleted.deleted_readings,1);
  assert.equal(deleted.deleted_pieces,2);assert.equal(deleted.deleted_lots,1);assert.equal(deleted.storage_cleanup.length,2);
  await db.exec('RESET ROLE');assert.equal(await count('public.promob_import_batches'),0);assert.equal(await count('public.production_stage_readings'),0);
  assert.equal(await count('public.production_lots'),0);assert.equal(await count('public.production_orders'),0);assert.equal(await count('private.pcp_import_deletion_receipts'),1);
  assert.equal(await val("SELECT count(*)::int FROM public.system_audit_logs WHERE action='pcp_import.hard_deleted'"),1);
 });
 await scope();await check('replay returns the committed receipt without touching anything',async()=>{const replay=await call();assert.equal(replay.idempotent,true);assert.equal(replay.had_production,true);});

 const productionCases=[
  ['reading',"INSERT INTO public.production_stage_readings(id,piece_id,lot_id,production_order_id,status)VALUES('"+id(700)+"','"+piece+"','"+lot+"','"+order+"','approved')"],
  ['collection event',"INSERT INTO public.production_collection_events(id,pcp_import_batch_id,piece_id,lot_id)VALUES('"+id(701)+"','"+batch+"','"+piece+"','"+lot+"')"],
  ['production entry',"INSERT INTO public.production_entries(id,pcp_import_batch_id,lot_id)VALUES('"+id(702)+"','"+batch+"','"+lot+"')"],
  ['manual production',"INSERT INTO public.manual_production_records(id,pcp_import_batch_id,quantity)VALUES('"+id(703)+"','"+batch+"',1)"],
  ['unknown production event',"INSERT INTO public.production_events(id,piece_id,lot_id,event_type)VALUES('"+id(709)+"','"+piece+"','"+lot+"',NULL)"],
  ['projected outbox',"INSERT INTO public.collection_projection_outbox(id,piece_id,lot_id,created_at,projected_at)VALUES('"+id(704)+"','"+piece+"','"+lot+"',now(),now());INSERT INTO public.collection_projection_applied VALUES('"+id(704)+"')"],
  ['legacy trace',"INSERT INTO public.rastreabilidade_pecas(id,ordem_producao_id)VALUES('"+id(705)+"','"+order+"')"],
  ['accepted external evidence',"UPDATE private.external_packaging_imports SET state='completed';UPDATE private.external_packaging_decisions SET processed=true;INSERT INTO private.external_packaging_evidence(import_id,piece_id,step_code,proven)VALUES('"+id(600)+"','"+piece+"','cut',false)"],
  ['completed piece',"UPDATE public.production_pieces SET completed_steps=ARRAY['cut'],status='completed'WHERE id='"+piece+"'"],
 ];
 for(const[label,sql]of productionCases){
  await reset();await db.exec('RESET ROLE');await db.exec(sql);await scope();
  await check(`${label}: batch and every linked fact are deleted`,async()=>{
   const deleted=await call();assert.equal(deleted.mode,'hard_deleted');assert.equal(deleted.had_production,true);assert.equal(deleted.storage_cleanup.length,2);
   await db.exec('RESET ROLE');for(const[t,n]of Object.entries(await factCounts()))assert.equal(n,0,t);
   assert.equal(await count('public.pcp_piece_images'),0);assert.equal(await count('private.external_packaging_imports'),0);
  });
 }

 await reset();await db.exec('RESET ROLE');
 await db.exec(`
  INSERT INTO public.production_lot_items(id,lot_id)VALUES('${id(800)}','${lot}');
  INSERT INTO public.production_order_items(id,production_order_id,lot_id)VALUES('${id(801)}','${order}','${lot}');
  INSERT INTO public.production_entries(id,lot_id,order_item_id)VALUES('${id(802)}','${lot}','${id(801)}');
  INSERT INTO private.manual_daily_report_entries VALUES('${id(803)}','row','A','${id(802)}');
  INSERT INTO public.production_stage_readings(id,piece_id,item_id,tag_id,production_entry_id,status)VALUES('${id(804)}','${piece}','${id(800)}','${id(10000)}','${id(802)}','approved');
  INSERT INTO public.production_stage_readings(id,tag_id,status)VALUES('${id(805)}','${id(10001)}','approved');
  INSERT INTO public.production_collection_events(id,reading_id)VALUES('${id(806)}','${id(805)}');
  INSERT INTO public.occurrences(id,stage_reading_id)VALUES('${id(807)}','${id(805)}');
  INSERT INTO public.production_events(id,legacy_stage_reading_id,event_type)VALUES('${id(808)}','${id(805)}','collected');
  INSERT INTO public.collection_projection_outbox(id,reading_id,created_at,projected_at)VALUES('${id(809)}','${id(805)}',now()-interval '1 day',NULL);
  INSERT INTO public.packing_volumes(id,lot_id)VALUES('${id(812)}','${lot}');
  INSERT INTO public.packing_volume_items(id,volume_id,piece_id)VALUES('${id(813)}','${id(812)}','${piece}');
  INSERT INTO public.packing_scans(id,piece_id,volume_id)VALUES('${id(814)}','${piece}','${id(812)}');
  INSERT INTO public.shipments(id,lot_id)VALUES('${id(815)}','${lot}');
  INSERT INTO public.shipment_items(id,shipment_id,volume_id,piece_id)VALUES('${id(816)}','${id(815)}','${id(812)}','${piece}');
  INSERT INTO public.shipment_scans(id,shipment_id)VALUES('${id(817)}','${id(815)}');
  INSERT INTO public.shipment_exceptions(id,volume_id)VALUES('${id(818)}','${id(812)}');
  INSERT INTO public.customer_cover_events(id,lot_id)VALUES('${id(819)}','${lot}');
  INSERT INTO public.packages(id,lot_id)VALUES('${id(820)}','${lot}');
  INSERT INTO public.replacement_orders(id,original_piece_id,lot_id)VALUES('${id(821)}','${piece}','${lot}');
  INSERT INTO public.rework_orders(id,original_piece_id)VALUES('${id(822)}','${piece}');
  INSERT INTO public.quality_nonconformities(id,piece_id)VALUES('${id(823)}','${piece}');
  INSERT INTO public.production_lot_stage_counter_shards(lot_id,step_code,shard_number)VALUES('${lot}','cut',0);`);
 await scope();
 await check('full productive history (readings via item/tag, packing, shipping, quality) is deleted atomically',async()=>{
  const deleted=await call();assert.equal(deleted.mode,'hard_deleted');assert.equal(deleted.had_production,true);
  assert.equal(deleted.deleted_readings,2);assert.equal(deleted.deleted_collection_events,1);assert.equal(deleted.deleted_entries,1);
  assert.equal(deleted.deleted_volumes,1);assert.equal(deleted.deleted_shipments,1);
  await db.exec('RESET ROLE');for(const[t,n]of Object.entries(await factCounts()))assert.equal(n,0,t);
  assert.equal(await count('public.production_lot_stage_counter_shards'),0);assert.equal(await count('public.production_order_items'),0);
 });

 await reset();await db.exec('RESET ROLE');
 await db.query("INSERT INTO public.collection_projection_outbox(id,piece_id,lot_id,created_at)VALUES($1,$2,$3,now())",[id(704),piece,lot]);await scope();
 await check('a collection still being projected blocks deletion and changes nothing',async()=>{
  await assert.rejects(call(),/ainda sendo processadas/);await db.exec('RESET ROLE');
  assert.equal(await count('public.production_pieces'),2);assert.equal(await count('private.pcp_import_deletion_receipts'),0);assert.equal(await count('public.collection_projection_outbox'),1);
 });

 await reset();await db.exec('RESET ROLE');
 await db.exec(`INSERT INTO public.production_archive_jobs(id,lot_id,status)VALUES('${id(810)}','${lot}','done');
  INSERT INTO public.production_archive_manifests(id,job_id,lot_id)VALUES('${id(811)}','${id(810)}','${lot}');`);await scope();
 await check('a production archive blocks deletion so its stored object is never orphaned',async()=>{
  await assert.rejects(call(),/arquivamento de produção/);await db.exec('RESET ROLE');
  assert.equal(await count('public.production_archive_manifests'),1);assert.equal(await count('public.production_pieces'),2);assert.equal(await count('private.pcp_import_deletion_receipts'),0);
 });
 await reset();await db.exec('RESET ROLE');
 await db.exec(`INSERT INTO public.production_lots(id,status)VALUES('${id(22)}','planned');
  INSERT INTO public.production_pieces(id,piece_uid,traceability_code,lot_id,status,is_active)VALUES('${id(9100)}','SHARED','SHARED','${id(22)}','planned',true);
  INSERT INTO public.packing_volumes(id,lot_id)VALUES('${id(812)}','${lot}');
  INSERT INTO public.packing_volume_items(id,volume_id,piece_id)VALUES('${id(813)}','${id(812)}','${piece}'),('${id(814)}','${id(812)}','${id(9100)}');`);await scope();
 await check('a packing volume shared with another lot blocks deletion and keeps its items',async()=>{
  await assert.rejects(call(),/volume de embalagem compartilhado/);await db.exec('RESET ROLE');
  assert.equal(await count('public.packing_volume_items'),2);assert.equal(await count('public.packing_volumes'),1);assert.equal(await count('public.production_pieces'),3);
 });
 await reset();await db.exec('RESET ROLE');await db.exec("UPDATE private.external_packaging_imports SET state='applying'");await scope();
 await check('a CSV reconciliation in progress blocks deletion',async()=>{await assert.rejects(call(),/conciliação por CSV/);await db.exec('RESET ROLE');assert.equal(await count('public.production_pieces'),2);});

 await reset();await db.exec('RESET ROLE');
 const otherLot=id(21),otherPiece=id(9000);
 await db.query("INSERT INTO public.production_lots(id,production_order_id,order_id,status)VALUES($1,$2,$2,'planned')",[otherLot,order]);await owned('production_lots',otherLot);
 await db.query("INSERT INTO public.production_pieces(id,piece_uid,traceability_code,lot_id,production_order_id,status,is_active)VALUES($1,'OTHER','OTHER',$2,$3,'planned',true)",[otherPiece,otherLot,order]);
 await db.query("INSERT INTO public.production_stage_readings(id,piece_id,lot_id,production_order_id,status)VALUES($1,$2,$3,$4,'approved'),($5,$6,$7,$4,'approved')",[id(700),piece,lot,order,id(701),otherPiece,otherLot]);
 await scope();
 await check('shared order, other lot and its readings are retained',async()=>{
  const deleted=await call();assert.equal(deleted.deleted_orders,0);assert.equal(deleted.retained_shared_orders,1);assert.equal(deleted.deleted_readings,1);
  await db.exec('RESET ROLE');assert.equal(await count('public.production_orders'),1);assert.equal(await count('public.production_lots'),1);
  assert.equal(await val('SELECT id::text FROM public.production_stage_readings'),id(701));assert.equal(await count('public.production_pieces'),1);
 });

 await reset();await scope(actor,otherSector);
 await check('another sector cannot delete',async()=>{await assert.rejects(call(),/indisponível neste setor/);await db.exec('RESET ROLE');assert.equal(await count('public.production_pieces'),2);});
 await reset();await db.exec('RESET ROLE');await db.exec(`UPDATE public.profiles SET role='operator' WHERE id='${actor}'`);await scope();
 await check('operator cannot delete',async()=>{await assert.rejects(call(),/autorizados no PCP/);await db.exec('RESET ROLE');assert.equal(await count('public.production_pieces'),2);});
 await reset();await db.exec('RESET ROLE');await db.query("UPDATE private.ws_ownership SET sector_id=$1 WHERE relation_name='production_pieces'AND resource_id=$2",[otherSector,piece]);await scope();
 await check('conflicting child ownership blocks the whole transaction',async()=>{await assert.rejects(call(),/setor ausentes ou conflitantes/);await db.exec('RESET ROLE');assert.equal(await count('public.production_pieces'),2);});

 // One-off maintenance script for batches cancelled by the old rule.
 await reset();await db.exec('RESET ROLE');
 await db.query("INSERT INTO public.production_stage_readings(id,piece_id,lot_id,production_order_id,status)VALUES($1,$2,$3,$4,'approved')",[id(700),piece,lot,order]);
 await db.exec(`UPDATE public.promob_import_batches SET status='cancelled',notes='[CANCELAMENTO] Produção iniciada; histórico preservado em 2026-12-01';
  INSERT INTO public.promob_import_batches(id,status,notes)VALUES('${id(12)}','cancelled','[RETIRADA DAS PENDÊNCIAS] outro motivo');
  UPDATE public.profiles SET role='admin' WHERE id='${actor}';
  CREATE OR REPLACE FUNCTION private.ws_requested_sector()RETURNS uuid LANGUAGE sql STABLE AS $$
   SELECT coalesce(nullif(current_setting('test.sector',true),''),substring(nullif(current_setting('request.headers',true),'')::jsonb->>'x-client-info' FROM 20))::uuid$$;`);
 await db.query("SELECT set_config('request.jwt.claim.sub','',false),set_config('test.sector','',false)");
 const purgeScript=(await read('supabase/maintenance/pcp_cancelled_batches_purge_v1.sql')).replace("':admin_id'","'"+actor+"'");
 await check('maintenance script deletes only batches cancelled by the old deletion rule',async()=>{
  await db.exec(purgeScript);
  assert.equal(await count('public.production_stage_readings'),0);assert.equal(await count('public.production_pieces'),0);
  assert.deepEqual((await db.query('SELECT id::text FROM public.promob_import_batches')).rows.map(r=>r.id),[id(12)]);
  assert.equal(await val("SELECT count(*)::int FROM public.system_audit_logs WHERE action='pcp_import.hard_deleted'AND user_id=$1",[actor]),1);
 });
 await db.exec(`CREATE OR REPLACE FUNCTION private.ws_requested_sector()RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;`);

 await db.exec('RESET ROLE');
 await check('rollback restores the previous cancellation function exactly and is idempotent',async()=>{
  await db.exec(rollback);assert.deepEqual(await metadata(),previous);await db.exec(rollback);assert.deepEqual(await metadata(),previous);
 });
 await check('migration refuses an unknown baseline',async()=>{
  await db.exec("ALTER FUNCTION public.delete_promob_import_batch(uuid)SET statement_timeout='2s'");
  await assert.rejects(db.exec(migration),/PCP_DELETE_FULL_PURGE_BASELINE_CHANGED/);await db.exec('ROLLBACK');
 });
 console.log(JSON.stringify({passed:true,checks,productionMutations:0,isolatedPostgreSQL:true}));
}finally{await db.close();}
