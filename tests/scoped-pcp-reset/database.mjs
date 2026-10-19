import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const db=new PGlite();
const read=path=>readFile(new URL('../../'+path,import.meta.url),'utf8');
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const actor=id(1),sector=id(2),foreignSector=id(3),b1=id(10),b2=id(11),l1=id(20),l2=id(21),o1=id(30),o2=id(31),p1=id(40),p2=id(41),request=id(50);
let checks=0;
const val=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const check=async(label,fn)=>{await fn();checks++;console.log('PASS '+label);};
const preview=(ids=[b1])=>val('SELECT public.preview_pcp_lot_reset_v1($1)',[ids]);
const apply=(plan,ids=plan.batch_ids)=>val('SELECT public.apply_pcp_lot_reset_v1($1,$2,$3)',[ids,plan.fingerprint,request]);
async function scope(user=actor,s=sector){await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('test.sector',$2,false)",[user||'',s||'']);await db.exec('SET ROLE authenticated');}
async function seed(){
 await db.exec('RESET ROLE');
 const tables=(await db.query("SELECT n.nspname||'.'||c.relname name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='r' AND n.nspname IN('public','private','storage')")).rows;
 await db.exec('TRUNCATE '+tables.map(x=>x.name).join(',')+' CASCADE');
 await db.query("INSERT INTO public.profiles(id,role,active,permissions)VALUES($1,'admin',true,'{}')",[actor]);
 for(const [b,l,o,p,code]of[[b1,l1,o1,p1,'SYN-SELECTED'],[b2,l2,o2,p2,'SYN-PRESERVED']]){
  await db.query("INSERT INTO public.production_orders(id,status)VALUES($1,'planned')",[o]);
  await db.query("INSERT INTO public.promob_import_batches(id,status,imported_by,general_lot_code,file_name)VALUES($1,'processed',$2,$3,'SYNTHETIC.csv')",[b,actor,code]);
  await db.query("INSERT INTO public.production_lots(id,pcp_import_batch_id,production_order_id,order_id,status,current_status)VALUES($1,$2,$3,$3,'planned','planned')",[l,b,o]);
  await db.query("INSERT INTO public.production_pieces(id,piece_uid,piece_name,lot_id,pcp_import_batch_id,production_order_id,status,is_active)VALUES($1,$2,'SYNTHETIC PIECE',$3,$4,$5,'planned',true)",[p,code,l,b,o]);
  for(const[t,key]of[['promob_import_batches',b],['production_lots',l],['production_orders',o],['production_pieces',p]])await db.query('INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id)VALUES($1,$2,$3)',[t,key,sector]);
 }
 await scope();
}
try{
 await db.exec(`CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role;CREATE SCHEMA private;CREATE SCHEMA auth;CREATE SCHEMA storage;
 CREATE FUNCTION auth.uid()RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 CREATE FUNCTION auth.role()RETURNS text LANGUAGE sql STABLE AS $$SELECT 'authenticated'::text$$;`);
 await db.exec(await read('tests/import-deletion/fixtures/dependency-schema.sql'));
 const schema=JSON.parse(await read('tests/scoped-pcp-reset/live-extra-schema.json'));
 for(const table of schema.tables){
  const exists=await val('SELECT to_regclass($1) IS NOT NULL',[`${table.schema}.${table.relname}`]);
  if(!exists)await db.exec(`CREATE TABLE ${table.schema}.${table.relname}(${table.columns});`);
  else for(const col of table.columns.split(',\n')){const name=col.split(' ')[0];if(!await val('SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 AND column_name=$3)',[table.schema,table.relname,name]))await db.exec(`ALTER TABLE ${table.schema}.${table.relname} ADD COLUMN ${col}`);}
 }
 for(const c of schema.constraints.filter(c=>c.definition.startsWith('PRIMARY KEY'))){if(!await val('SELECT EXISTS(SELECT 1 FROM pg_constraint WHERE conname=$1)',[c.conname]))await db.exec(`ALTER TABLE ${c.relation} ADD CONSTRAINT "${c.conname}" ${c.definition}`);}
 await db.exec('ALTER TABLE public.system_audit_logs ALTER COLUMN id SET DEFAULT gen_random_uuid()');
 const fks=JSON.parse(await read('tests/scoped-pcp-reset/live-public-fks.json'));
 for(const c of fks){if(await val('SELECT to_regclass($1)IS NOT NULL AND to_regclass($2)IS NOT NULL',[c.relation,c.target])&&!await val('SELECT EXISTS(SELECT 1 FROM pg_constraint WHERE conname=$1)',[c.conname]))await db.exec(`ALTER TABLE ${c.relation} ADD CONSTRAINT "${c.conname}" ${c.definition}`);}
 await db.exec(`CREATE FUNCTION private.ws_requested_sector()RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;
 CREATE FUNCTION private.sector_can_read(s uuid)RETURNS boolean LANGUAGE sql STABLE AS $$SELECT s IN('${sector}','${foreignSector}')$$;
 CREATE FUNCTION private.ws_matches_in_sector(s uuid,t text,b jsonb)RETURNS boolean LANGUAGE sql STABLE AS $$SELECT EXISTS(SELECT 1 FROM private.ws_ownership WHERE sector_id=s AND relation_name=t AND resource_id=b->>'id')$$;
 CREATE FUNCTION public.reset_production_data()RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$;
 GRANT EXECUTE ON FUNCTION public.reset_production_data() TO authenticated;
 GRANT USAGE ON SCHEMA private,auth,storage TO authenticated;
 ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;GRANT SELECT,DELETE ON storage.objects TO authenticated;
 CREATE POLICY legacy_broad_delete ON storage.objects FOR DELETE TO authenticated USING(true);`);
 const migration=await read('supabase/migrations/20261019021000_scoped_pcp_reset.sql');
 const baselineHash=await val("SELECT md5(pg_get_functiondef('public.reset_production_data()'::regprocedure))");
 await db.exec(migration.replace('930b10de0683848696a87a3346ffcce3',baselineHash));
 await seed();
 await check('preview lists exactly the selected lot and does not delete anything',async()=>{const plan=await preview();assert.equal(plan.counts.pieces,1);assert.equal(plan.lots[0].lot,'SYN-SELECTED');assert.equal(plan.can_apply,true);await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*) FROM public.production_pieces'),2);});
 await scope();const first=await preview();await apply(first);
 await check('single lot is deleted while the unselected lot and master profile survive',async()=>{await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*) FROM public.production_pieces WHERE id=$1',[p1]),0);assert.equal(await val('SELECT count(*) FROM public.production_pieces WHERE id=$1',[p2]),1);assert.equal(await val('SELECT count(*) FROM public.profiles'),1);assert.equal(await val('SELECT count(*) FROM private.pcp_reset_receipts'),1);});
 await scope();await check('the same committed request is idempotent',async()=>assert.equal((await apply(first)).idempotent,true));
 await check('a receipt cannot be reused with a different selection',async()=>assert.rejects(apply(first,[b2]),/Recibo/));
 await seed();const both=await preview([b2,b1]);await apply(both);await check('multiple lots are removed together with exact counts',async()=>{await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*) FROM public.production_pieces'),0);assert.equal(await val('SELECT count(*) FROM public.promob_import_batches'),0);});
 for(const [label,ids]of[['empty',[]],['duplicate',[b1,b1]],['null',[null]],['unknown',[id(999)]]]){await seed();await check(`${label} selection is refused`,async()=>assert.rejects(preview(ids)));}
 for(const mutation of ["UPDATE public.profiles SET active=false", "UPDATE public.profiles SET role='manager'", "UPDATE public.profiles SET permissions='{\"manage_backups\":false}'", "UPDATE public.profiles SET permissions='{\"view_pcp\":false}'"]){await seed();await db.exec('RESET ROLE');await db.exec(mutation);await scope();await check('inactive, non-admin or explicitly denied profiles cannot preview or reset: '+mutation,async()=>assert.rejects(preview(),/obrigatório/));}
 await seed();await scope(null);await check('anonymous caller cannot preview',async()=>assert.rejects(preview()));
 await seed();await scope(actor,foreignSector);await check('foreign sector cannot preview selected IDs',async()=>assert.rejects(preview(),/indisponível/));
 await seed();await scope(actor,null);await check('missing sector cannot preview',async()=>assert.rejects(preview(),/obrigatório/));
 await seed();const stale=await preview();await db.exec('RESET ROLE');await db.query("UPDATE public.production_pieces SET piece_name='CHANGED' WHERE id=$1",[p1]);await scope();await check('changed production state requires a new preview',async()=>assert.rejects(apply(stale),/mudaram/));
 await seed();await db.exec('RESET ROLE');await db.query("UPDATE public.promob_import_batches SET status='pending' WHERE id=$1",[b1]);await scope();await check('an import in progress blocks confirmation',async()=>{const plan=await preview();assert.equal(plan.can_apply,false);await assert.rejects(apply(plan),/importação/);});
 await seed();await db.exec('RESET ROLE');await db.query("INSERT INTO public.collection_projection_outbox(id,piece_id,lot_id)VALUES($1,$2,$3)",[id(70),p1,l1]);await scope();await check('unprojected collections block deletion',async()=>{const plan=await preview();assert.equal(plan.can_apply,false);await assert.rejects(apply(plan),/coletas/);});
 await seed();await db.exec('RESET ROLE');await db.query('INSERT INTO public.production_archive_manifests(id,lot_id)VALUES($1,$2)',[id(71),l1]);await scope();await check('protected production archives are preserved',async()=>{const plan=await preview();assert.equal(plan.can_apply,false);await assert.rejects(apply(plan),/protegido/);});
 await seed();await db.exec('RESET ROLE');await db.query('UPDATE public.production_lots SET production_order_id=$1,order_id=$1 WHERE id=$2',[o1,l2]);await db.query('UPDATE public.production_pieces SET production_order_id=$1 WHERE id=$2',[o1,p2]);await scope();const shared=await preview();await check('shared orders are explicitly preserved',async()=>{assert.equal(shared.counts.shared_orders_preserved,1);await apply(shared);await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*)FROM public.production_orders WHERE id=$1',[o1]),1);assert.equal(await val('SELECT count(*)FROM public.production_lots WHERE id=$1',[l2]),1);});
 await seed();await db.exec('RESET ROLE');await db.query('UPDATE public.production_pieces SET original_piece_id=$1 WHERE id=$2',[p1,p2]);await scope();await check('replacement descendants in an unselected lot block deletion',async()=>assert.equal((await preview()).can_apply,false));
 await seed();await db.exec('RESET ROLE');
 await db.query("INSERT INTO public.production_entries(id,lot_id,pcp_import_batch_id,produced)VALUES($1,$2,$3,1)",[id(80),l1,b1]);
 await db.query("INSERT INTO public.production_stage_readings(id,lot_id,piece_id,production_entry_id,status)VALUES($1,$2,$3,$4,'approved')",[id(81),l1,p1,id(80)]);
 await db.query('INSERT INTO public.production_collection_events(id,lot_id,piece_id,pcp_import_batch_id,reading_id,production_entry_id)VALUES($1,$2,$3,$4,$5,$6)',[id(82),l1,p1,b1,id(81),id(80)]);
 await db.query('INSERT INTO public.collection_projection_outbox(id,lot_id,piece_id,reading_id,projected_at)VALUES($1,$2,$3,$4,now())',[id(83),l1,p1,id(81)]);
 await db.query("INSERT INTO public.collection_projection_applied(outbox_id,projection_type)VALUES($1,'test')",[id(83)]);
 await db.query('INSERT INTO public.replacement_orders(id,lot_id,original_piece_id,production_order_id)VALUES($1,$2,$3,$4)',[id(84),l1,p1,o1]);
 await db.query("INSERT INTO private.external_packaging_imports(id,batch_id,state)VALUES($1,$2,'completed')",[id(85),b1]);
 await scope();const productive=await preview();await check('preview counts real readings, entries, replacements and CSV reports',async()=>{assert.equal(productive.counts.readings,1);assert.equal(productive.counts.entries,1);assert.equal(productive.counts.replacements,1);assert.equal(productive.counts.csv_reports,1);});
 await apply(productive);await check('started production is reset by this explicit operation with no orphan readings or CSV',async()=>{await db.exec('RESET ROLE');for(const table of ['production_entries','production_stage_readings','production_collection_events','collection_projection_applied','collection_projection_outbox','replacement_orders','private.external_packaging_imports'])assert.equal(await val('SELECT count(*) FROM '+table),0);assert.equal(await val('SELECT count(*)FROM public.production_pieces'),1);});
 await seed();await db.exec('RESET ROLE');await db.exec("CREATE FUNCTION public.synthetic_fail()RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'SYNTHETIC_FAILURE';END$$;CREATE TRIGGER synthetic_failure BEFORE DELETE ON public.production_lots FOR EACH ROW EXECUTE FUNCTION public.synthetic_fail();");await scope();const fail=await preview();await check('a late failure rolls back every selected lot, piece and receipt',async()=>{await assert.rejects(apply(fail),/SYNTHETIC_FAILURE/);await db.exec('RESET ROLE');assert.equal(await val('SELECT count(*) FROM public.production_pieces'),2);assert.equal(await val('SELECT count(*) FROM private.pcp_reset_receipts'),0);});await db.exec('DROP TRIGGER synthetic_failure ON public.production_lots');
 await seed();await db.exec('RESET ROLE');await db.query("INSERT INTO storage.objects(id,bucket_id,name,owner_id)VALUES($1,'productive-backups','synthetic.csv',$2)",[id(90),actor]);await db.query("UPDATE public.promob_import_batches SET original_storage_path='synthetic.csv' WHERE id=$1",[b1]);await scope();const files=await preview();await apply(files);
 await check('Storage cleanup is available only after commit and exact identity is bound',async()=>{const manifest=await val('SELECT public.get_pcp_reset_cleanup_v1($1)',[request]);assert.equal(manifest.storage_cleanup.length,1);await db.exec('RESET ROLE');await db.query("UPDATE storage.objects SET id=$1 WHERE name='synthetic.csv'",[id(91)]);await scope();assert.equal((await db.query("DELETE FROM storage.objects WHERE name='synthetic.csv' RETURNING id")).rows.length,0);});
 await seed();const noRights=await preview();await db.exec('RESET ROLE');await db.exec("UPDATE public.profiles SET permissions='{\"manage_backups\":false}'");await scope();await check('permission revoked after preview prevents deletion',async()=>assert.rejects(apply(noRights),/Sem autorização/));
 await seed();await db.exec('RESET ROLE');await db.query('INSERT INTO public.packing_volumes(id,lot_id)VALUES($1,$2)',[id(200),l1]);await db.query('INSERT INTO public.packing_volume_items(id,volume_id,piece_id)VALUES($1,$2,$3)',[id(201),id(200),p2]);await scope();await check('packing volume containing another lot is blocked',async()=>assert.equal((await preview()).can_apply,false));
 await seed();await db.exec('RESET ROLE');await db.query('INSERT INTO public.packing_volumes(id,lot_id)VALUES($1,$2)',[id(200),l1]);await db.query('INSERT INTO public.packing_volume_items(id,volume_id,piece_id)VALUES($1,$2,$3)',[id(201),id(200),p1]);await db.query('INSERT INTO public.packing_scans(id,volume_id,piece_id)VALUES($1,$2,$3)',[id(202),id(200),p1]);await db.query('INSERT INTO public.shipments(id,lot_id,order_id)VALUES($1,$2,$3)',[id(203),l1,o1]);await db.query('INSERT INTO public.shipment_items(id,shipment_id,piece_id,volume_id)VALUES($1,$2,$3,$4)',[id(204),id(203),p1,id(200)]);await scope();const packed=await preview();await apply(packed);await check('selected packing and shipping data is removed in dependency order',async()=>{await db.exec('RESET ROLE');for(const table of ['packing_volumes','packing_volume_items','packing_scans','shipments','shipment_items'])assert.equal(await val('SELECT count(*)FROM '+table),0);assert.equal(await val('SELECT count(*)FROM public.production_pieces WHERE id=$1',[p2]),1);});
 await scope();await check('former global reset is not callable by authenticated clients',async()=>assert.rejects(val('SELECT public.reset_production_data()'),/permission denied/));
 console.log(`SCOPED_PCP_RESET_OK ${checks} checks`);
}catch(error){console.error(JSON.stringify({message:error.message,detail:error.detail,where:error.where,query:error.query,params:error.params}));process.exitCode=1;}finally{await db.close();}
