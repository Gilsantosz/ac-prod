import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite(), root=new URL('../../',import.meta.url);
const read=p=>readFile(new URL(p,root),'utf8');
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
let checks=0;
const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
const value=async q=>Object.values((await db.query(q)).rows[0])[0];
const config=async(k,v)=>db.query('SELECT set_config($1,$2,false)',[`test.${k}`,v]);
const queue=()=>value("SELECT public.get_replacement_station_queue_v3('synthetic-session','synthetic-device')");
const metadata=()=>value("SELECT jsonb_build_object('acl',proacl::text,'owner',proowner,'settings',proconfig,'definer',prosecdef) FROM pg_proc WHERE oid='public.get_replacement_station_queue_v3(text,text)'::regprocedure");
try{
 await db.exec(`CREATE ROLE authenticated;CREATE ROLE anon;CREATE ROLE service_role;CREATE SCHEMA private;CREATE SCHEMA sector_workspace;CREATE SCHEMA extensions;
 CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;
 CREATE FUNCTION private.ws_matches_in_sector(s uuid,r text,j jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('test.active',true)='true' AND current_setting('test.grant',true)='true' AND s IS NOT NULL AND (j->>'sector_id')::uuid=s,false)$$;
 CREATE FUNCTION private.sector_access_is_enforced() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
 CREATE FUNCTION private.sector_is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.admin',true)='true'$$;
 CREATE FUNCTION private.sector_readable_cell_keys() RETURNS SETOF text LANGUAGE sql STABLE AS $$SELECT lower(current_setting('test.cell',true))$$;
 CREATE FUNCTION public.has_permission(k text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.permission',true)='true' AND current_setting('test.active',true)='true'$$;
 CREATE FUNCTION public.profile_can_access_cell(c text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT lower(c)=lower(current_setting('test.cell',true))$$;
 CREATE FUNCTION public.normalize_replacement_step_code(c text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT CASE lower(c) WHEN 'corte' THEN 'cut' WHEN 'bordo' THEN 'edge' ELSE lower(c) END$$;
 CREATE TABLE public.replacement_orders(id uuid PRIMARY KEY,sector_id uuid,status text,origin_cell_name text,original_piece_id uuid,replacement_code text,priority text,created_at timestamptz DEFAULT now(),general_lot_code text,order_number text,customer_name text);
 CREATE TABLE public.production_pieces(id uuid PRIMARY KEY,sector_id uuid,piece_code text,piece_name text,traceability_code text,route_steps text[]);
 ALTER TABLE public.replacement_orders ENABLE ROW LEVEL SECURITY;
 CREATE POLICY replacement_orders_scoped_select ON public.replacement_orders FOR SELECT TO authenticated USING((has_permission('view_replacements')OR has_permission('manage_replacements')OR has_permission('approve_replacements')OR has_permission('view_quality')OR has_permission('manage_quality'))AND(origin_cell_name IS NULL OR profile_can_access_cell(origin_cell_name)));
 CREATE POLICY workspace_selected_read ON public.replacement_orders AS RESTRICTIVE FOR SELECT TO authenticated USING(private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'replacement_orders',to_jsonb(replacement_orders.*)));
 CREATE VIEW sector_workspace.replacement_orders AS SELECT * FROM public.replacement_orders WHERE private.ws_matches_in_sector(private.ws_requested_sector(),'replacement_orders',to_jsonb(replacement_orders.*));
 CREATE VIEW sector_workspace.production_pieces AS SELECT * FROM public.production_pieces WHERE private.ws_matches_in_sector(private.ws_requested_sector(),'production_pieces',to_jsonb(production_pieces.*));
 CREATE FUNCTION private.validate_replacement_operator_session_v2(t text,d text,required boolean) RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT jsonb_build_object('success',current_setting('test.session_valid',true)='true' AND current_setting('test.active',true)='true' AND current_setting('test.grant',true)='true')$$;
 CREATE FUNCTION public.get_replacement_station_queue_v2(t text,d text) RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT jsonb_build_object('success',true,'session',jsonb_build_object('cell_name',current_setting('test.cell',true)),'available',jsonb_build_array(jsonb_build_object('id','unchanged-ready')),'on_way','[]'::jsonb,'completed','[]'::jsonb,'summary',jsonb_build_object('available',1))$$;
 GRANT USAGE ON SCHEMA public,private,sector_workspace TO authenticated;
 GRANT SELECT ON public.replacement_orders TO authenticated;
 `);
 await db.exec(await read('tests/quality/replacement-visibility-baseline.sql'));
 for(const[k,v]of Object.entries({sector:id(100),active:'true',grant:'true',admin:'false',permission:'true',cell:'Corte',session_valid:'true'}))await config(k,v);
 for(const[n,sector,origin,status,route]of [[1,100,null,'requested',['cut','edge']],[2,200,null,'requested',['cut']],[3,100,null,'requested',['cut']],[4,100,'Bordo','requested',['edge']],[5,100,null,'released',['cut']],[6,100,null,'approved',['cut']],[7,null,null,'requested',['cut']]]){
  await db.query('INSERT INTO public.production_pieces VALUES($1,$2,$3,$4,$5,$6)',[id(n),sector?id(sector):null,`ITEM-${n}`,`PECA ${n}`,`10000${n}`,route]);
  await db.query('INSERT INTO public.replacement_orders(id,sector_id,status,origin_cell_name,original_piece_id,replacement_code,general_lot_code,order_number) VALUES($1,$2,$3,$4,$1,$5,$6,$7)',[id(n),sector?id(sector):null,status,origin,`REP-${n}`,'15924','146377']);
 }
 const before=await metadata(), rowsBefore=await value('SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.replacement_orders r');
 await db.exec('SET ROLE authenticated');eq(await value('SELECT count(*)::int FROM public.replacement_orders'),0);
 await db.exec('RESET ROLE');
 const migration=await read('supabase/migrations/20261019025136_operational_replacement_visibility.sql');await db.exec(migration);
 eq(await metadata(),before);eq(await value('SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.replacement_orders r'),rowsBefore);
 await db.exec('SET ROLE authenticated');eq(await value('SELECT count(*)::int FROM public.replacement_orders'),4);
 let data=await queue();eq(data.summary.awaiting_release,3);eq(data.awaiting_release.map(r=>r.replacement_order_id),[id(1),id(3),id(6)]);
 eq(data.available,[{id:'unchanged-ready'}]);eq(data.summary.available,1);eq(data.awaiting_release[0].barcode,'100001');
 for(const[k,v]of [['session_valid','false'],['active','false'],['grant','false']]){
  await config(k,v);eq((await queue()).success,false);await config(k,'true');
 }
 await config('permission','false');eq(await value('SELECT count(*)::int FROM public.replacement_orders'),0);await config('permission','true');
 await config('sector',id(200));eq(await value('SELECT count(*)::int FROM public.replacement_orders'),1);eq((await queue()).awaiting_release.map(r=>r.replacement_order_id),[id(2)]);await config('sector',id(100));
 await assert.rejects(db.exec('DELETE FROM public.replacement_orders'),/permission denied/);checks++;
 await db.exec('RESET ROLE');
 await assert.rejects(db.exec(migration),/REPLACEMENT_READ_POLICY_DRIFT/);checks++;await db.exec('ROLLBACK');
 // More than a page of pending requests must keep an explicit full total.
 await db.query("INSERT INTO public.replacement_orders(id,sector_id,status,original_piece_id,replacement_code) SELECT (lpad(to_hex(n),8,'0')||'-0000-4000-8000-000000000000')::uuid,$1,'requested',$2,'REP-'||n FROM generate_series(1000,1200)n",[id(100),id(1)]);
 await db.exec('SET ROLE authenticated');data=await queue();eq(data.awaiting_release.length,200);eq(data.summary.awaiting_release,204);
 await db.exec('RESET ROLE');eq(await value("SELECT count(*)::int FROM public.replacement_orders WHERE status IN('requested','approved')"),207);
 console.log(JSON.stringify({passed:true,checks,isolatedPostgreSQL:true,livePolicyBaseline:true,mutationsToProductionData:0}));
}catch(e){console.error(JSON.stringify({passed:false,checks,message:e.message,where:e.where}));process.exitCode=1;}finally{await db.exec('ROLLBACK;RESET ROLE');await db.close();}
