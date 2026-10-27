import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite(),source=await readFile(new URL('../../src/lib/orderConsultationService.js',import.meta.url),'utf8');
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const types=key=>key==='id'||key.endsWith('_id')?'uuid':key.startsWith('is_')||key.startsWith('requires_')||['manual_joinery','production_archived'].includes(key)?'boolean':['route_steps','completed_steps'].includes(key)?'text[]':['length','width','height','thickness','quantity','sequence_number','total_in_lot'].includes(key)?'numeric':key.endsWith('_at')?'timestamptz':'text';
let checks=0;const same=(a,b)=>{assert.deepEqual(a,b);checks++;};
try {
 await db.exec(`CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role;CREATE SCHEMA private;CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.actor',true),'')::uuid$$;
 CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;
 CREATE FUNCTION public.can_view_order_consultation() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT auth.uid() IS NOT NULL AND current_setting('test.page',true)='yes'$$;
 GRANT USAGE ON SCHEMA private,auth TO authenticated;`);
 for(const [table,key]of[['production_pieces','PIECE'],['production_lots','LOT'],['production_orders','ORDER'],['promob_import_batches','BATCH']]){
  let columns=source.match(new RegExp(`const ${key}='([^']+)';`))[1].split(',pcp_item:')[0].split(',');
  if(key==='PIECE')columns.push('legacy_production_lot_item_id');
  await db.exec(`CREATE TABLE public.${table}(${columns.map(name=>`${name} ${types(name)}`).join(',')},sector_id uuid,can_read boolean DEFAULT true);`);
 }
 await db.exec('CREATE TABLE public.production_lot_items(id uuid,product_code text,sector_id uuid,can_read boolean DEFAULT true);');
 for(const table of ['production_pieces','production_lots','production_orders','promob_import_batches','production_lot_items'])await db.exec(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;GRANT SELECT ON public.${table} TO authenticated;CREATE POLICY scoped ON public.${table} FOR SELECT TO authenticated USING(sector_id=private.ws_requested_sector() AND can_read);`);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261026005745_general_lot_consultation_bundle.sql',import.meta.url),'utf8'));
 await db.query("INSERT INTO public.promob_import_batches(id,general_lot_code,file_name,sector_id) VALUES($1,'15944','synthetic.csv',$2)",[id(10),id(900)]);
 await db.query("INSERT INTO public.production_lots(id,pcp_import_batch_id,order_id,lot_code,sector_id) VALUES($1,$2,$3,'SYNTH-LOT',$4)",[id(20),id(10),id(30),id(900)]);
 await db.query("INSERT INTO public.production_orders(id,order_number,sector_id) VALUES($1,'SYNTH-ORDER',$2)",[id(30),id(900)]);
 await db.query("INSERT INTO public.production_pieces(id,lot_id,pcp_import_batch_id,is_active,piece_name,sector_id) SELECT ('00000000-0000-4000-8001-'||lpad(n::text,12,'0'))::uuid,$1,$2,true,'Synthetic piece',$3 FROM generate_series(1,1100)n",[id(20),id(10),id(900)]);
 await db.query("INSERT INTO public.production_pieces(id,lot_id,pcp_import_batch_id,is_active,sector_id,can_read) VALUES($1,$2,NULL,true,$3,true),($4,$2,$5,false,$3,true),($6,$2,$5,true,$3,false),($7,$2,$5,true,$8,true)",[id(1),id(20),id(900),id(2),id(10),id(3),id(4),id(901)]);
 const actor=async(sector=id(900),access='yes',role='authenticated')=>{await db.exec('RESET ROLE');await db.query("SELECT set_config('test.actor',$1,false),set_config('test.sector',$2,false),set_config('test.page',$3,false)",[id(999),sector,access]);await db.exec(`SET ROLE ${role}`);};
 const rpc=async()=> (await db.query('SELECT public.get_general_lot_consultation_v1($1) result',[id(10)])).rows[0].result;
 await db.exec(await readFile(new URL('../../supabase/migrations/20261026010631_optimize_general_lot_consultation_bundle.sql',import.meta.url),'utf8'));
 const optimized=await readFile(new URL('../../supabase/changes/consultation_completion_performance.sql',import.meta.url),'utf8');
 const definition=optimized.slice(optimized.indexOf('CREATE OR REPLACE FUNCTION public.get_general_lot_consultation_v1'));
 await db.exec(definition);
 await actor();const bundle=await rpc();same(bundle.complete,true);same(bundle.piece_count,1101);same(bundle.pieces.length,1101);same(bundle.lots.length,1);same(bundle.orders.length,1);same(bundle.record.id,id(10));same(bundle.pieces.some(p=>p.id===id(1)),true);same(bundle.pieces.some(p=>[id(2),id(3),id(4)].includes(p.id)),false);
 await actor(id(901));same((await rpc()).found,false);
 await actor(id(900),'no');await assert.rejects(rpc);checks++;
 await actor(id(900),'yes','anon');await assert.rejects(rpc);checks++;
 await actor(id(900),'yes','service_role');await assert.rejects(rpc);checks++;
 await db.exec('RESET ROLE');same((await db.query("SELECT prosecdef FROM pg_proc WHERE oid='public.get_general_lot_consultation_v1(uuid)'::regprocedure")).rows[0].prosecdef,false);
 await db.exec(await readFile(new URL('../../supabase/rollbacks/20261026005745_general_lot_consultation_bundle.sql',import.meta.url),'utf8'));
 same((await db.query("SELECT to_regprocedure('public.get_general_lot_consultation_v1(uuid)') value")).rows[0].value,null);
 console.log(`CONSULTATION_BUNDLE_OK ${checks} checks; >1000 rows, legacy links, sector, permission, invoker RLS and rollback`);
}finally{await db.close();}
