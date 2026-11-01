import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const root=new URL('../../',import.meta.url),read=path=>readFile(new URL(path,root),'utf8');
const db=new PGlite(),id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
let checks=0;
const eq=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
const value=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const ids=async(name='current_profile_readable_lot_ids')=>(await db.query('SELECT id::text FROM public.'+name+'() id ORDER BY id')).rows.map(row=>row.id);
process.on('uncaughtException',error=>{console.error(JSON.stringify({message:error.message,code:error.code,where:error.where}));process.exit(1);});
await db.exec(await read('tests/database/fixtures/leoflow-readable-lots-scope.sql'));
await db.exec([
 "CREATE TABLE private.file_jobs_v1(id uuid,created_by uuid,sector_id uuid,execution_token uuid,lease_until timestamptz,state text);",
 "CREATE TABLE private.file_job_context_v1(txid bigint,job_id uuid,execution_token uuid);",
 "CREATE FUNCTION private.file_job_context_trusted_v1() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;",
].join('\n'));
const live=JSON.parse(await read('tests/database/fixtures/leoflow-consultation-workspace-live.json'));
for(const identity of ['private.file_job_actor_v1()','private.file_job_sector_v1()']) await db.exec(live.functions.find(item=>item.identity===identity).definition);
await db.exec([
 "CREATE OR REPLACE FUNCTION public.can_view_order_consultation()RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce((SELECT active IS TRUE AND permissions->>'view_order_consultation'='true' FROM public.profiles WHERE id=private.file_job_actor_v1()),false)$$;",
 "CREATE OR REPLACE FUNCTION private.current_profile_authorized_cells()RETURNS SETOF text LANGUAGE sql STABLE AS $$SELECT unnest(string_to_array(nullif(current_setting('test.cells',true),''),'|')) WHERE EXISTS(SELECT 1 FROM public.profiles WHERE id=private.file_job_actor_v1()AND active IS TRUE)$$;",
 "CREATE OR REPLACE FUNCTION public.current_profile_has_global_cell_access()RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.global',true)='true' AND EXISTS(SELECT 1 FROM public.profiles WHERE id=private.file_job_actor_v1() AND active IS TRUE)$$;",
].join('\n'));
await db.query('INSERT INTO public.profiles VALUES($1,true,$2)',[id(91),{view_order_consultation:true}]);
await db.query("UPDATE public.test_lots SET current_cell='Corte' WHERE id=$1",[id(20)]);
for(const n of [3,4,5,6,7,8,9,10,11]) await db.query('INSERT INTO public.test_lots VALUES($1,NULL,$2,NULL,$3,$4)',[id(n),n===7?id(77):null,id(1000),id(10)]);
await db.query("INSERT INTO public.test_items VALUES($1,'Corte',$5),($2,' Corte',$5),($3,'Expedição !',$5),($4,'Furação',$5)",[id(3),id(9),id(10),id(11),id(1000)]);
await db.query("INSERT INTO public.test_routes VALUES($1,'Corte',$2)",[id(4),id(1000)]);
await db.query("INSERT INTO public.test_readings VALUES($1,'Corte',$2)",[id(5),id(1000)]);
await db.query("INSERT INTO public.test_events VALUES($1,'Corte',$2)",[id(6),id(1000)]);
await db.query("INSERT INTO public.test_entries VALUES($1,'Corte',$2)",[id(77),id(1000)]);
await db.query("INSERT INTO public.production_pieces VALUES($1,$2,$3,true,'in_progress',NULL,'cut',ARRAY['cut','edge','packaging'],ARRAY[]::text[])",[id(800),id(8),id(10)]);
await db.query("INSERT INTO private.ws_ownership VALUES('production_lots',$1,$3),('production_pieces',$2,$3)",[id(8),id(800),id(1000)]);
await db.query("INSERT INTO public.production_pieces VALUES($1,$2,$3,true,'completed','packed','Concluída',ARRAY['cut','edge','packaging'],ARRAY['cut','edge','packaging'])",[id(100),id(1),id(10)]);
await db.query("INSERT INTO private.external_packaging_imports VALUES($1,$2,$3,'completed',true,decode('616263','hex'))",[id(500),id(10),id(1000)]);
await db.query("INSERT INTO private.external_packaging_decisions VALUES($1,$2,$2,true,'complete','externally_completed',ARRAY['cut','edge','packaging'])",[id(500),id(100)]);
await db.query("INSERT INTO private.external_packaging_evidence SELECT $1,$2,unnest(ARRAY['cut','edge','packaging'])",[id(500),id(100)]);
await db.query("INSERT INTO private.ws_ownership VALUES('production_lots',$1,$3),('production_pieces',$2,$3)",[id(1),id(100),id(1000)]);
const baseline=await read('tests/database/fixtures/leoflow-readable-lots-before.sql');
await db.exec(baseline);await db.exec(baseline.replace('public.current_profile_readable_lot_ids()','public.readable_lots_oracle_v2()'));
await db.exec('REVOKE ALL ON FUNCTION public.current_profile_readable_lot_ids() FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.current_profile_readable_lot_ids() TO service_role,anon,authenticated');
eq(await value("SELECT md5(prosrc) FROM pg_proc WHERE oid='public.current_profile_readable_lot_ids()'::regprocedure"),'7cb2468327dafe3069bcd07b4d4a50fd','exact captured real source before');
const metadata=()=>value("SELECT to_jsonb(p)-'prosrc'-'proconfig' FROM pg_proc p WHERE oid='public.current_profile_readable_lot_ids()'::regprocedure");
const beforeMetadata=await metadata();
await db.exec(await read('tests/database/fixtures/leoflow-readable-lots-candidate.sql'));
eq(await value("SELECT md5(prosrc) FROM pg_proc WHERE oid='public.current_profile_readable_lot_ids()'::regprocedure"),'3c19c05c4214818324065c6a5645a445','exact static source');
eq(await value("SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid='public.current_profile_readable_lot_ids()'::regprocedure"),'3f9fb788cba948304eb7bb7babb500b6','exact full definition including local generic planner setting');
eq(await metadata(),beforeMetadata,'all other catalog metadata, ACL and owner preserved');
const scope=async(c={})=>{await db.exec('RESET ROLE');await db.query("SELECT set_config('test.actor',$1,false),set_config('test.sector',$2,false),set_config('test.cells',$3,false),set_config('test.global',$4,false)",[c.actor===null?'':c.actor||id(90),c.sector||id(1000),c.cells===undefined?'Corte':c.cells,String(c.global||false)]);await db.exec('SET ROLE authenticated');};
const same=async(label,expected)=>{const prior=await ids('readable_lots_oracle_v2'),actual=await ids();eq(actual,prior,label+' exact authority equivalence');if(expected)eq(actual,expected.map(id),label+' expected domain outcome');};
await scope();for(let n=0;n<8;n++)await ids();
await same('warm original cell including official completion and planned pieces',[1,2,3,4,5,6,7,8]);
for(const [label,c,expected] of [
 ['foreign sector',{actor:id(91),sector:id(2000)},[20]],
 ['empty cells',{cells:''},[]],
 // Raw cell joins remain exact; the established canonical stage contract also
 // authorizes the planned/completed lots 1 and 8 for these normalized aliases.
 ['literal whitespace plus canonical stage evidence',{cells:' Corte'},[1,8,9]],
 ['exact raw case plus canonical stage evidence',{cells:'corte'},[1,8]],
 ['punctuation',{cells:'Expedição !'},[10]],
 ['duplicates and multiple cells',{cells:'Corte|Furação|Corte'},[1,2,3,4,5,6,7,8,11]],
 ['anonymous',{actor:null},[]],
 ['global scoped access',{global:true},[1,2,3,4,5,6,7,8,9,10,11]],
 ['global remains sector scoped',{actor:id(91),sector:id(2000),global:true},[20]],
 ['switch back after all other subjects',{},[1,2,3,4,5,6,7,8]],
]){await scope(c);await same(label,expected);}
const negative=[
 ['inactive current profile',"UPDATE public.profiles SET active=false WHERE id='"+id(90)+"'"],
 ['consultation permission revoked',"UPDATE public.profiles SET permissions='{\"view_order_consultation\":false}' WHERE id='"+id(90)+"'"],
 ['preview is never completion',"UPDATE private.external_packaging_imports SET state='preview'"],
 ['unprocessed decision',"UPDATE private.external_packaging_decisions SET processed=false"],
 ['missing is never completion',"UPDATE private.external_packaging_decisions SET action='missing'"],
 ['missing audited prefix',"DELETE FROM private.external_packaging_evidence WHERE step_code='edge'"],
 ['prefix not completed',"UPDATE public.production_pieces SET completed_steps=ARRAY['cut','packaging'] WHERE id='"+id(100)+"'"],
 ['completed piece inactive',"UPDATE public.production_pieces SET is_active=false WHERE id='"+id(100)+"'"],
 ['completed piece unpacked',"UPDATE public.production_pieces SET packaging_status='pending' WHERE id='"+id(100)+"'"],
 ['foreign completion ownership',"UPDATE private.ws_ownership SET sector_id='"+id(2000)+"' WHERE relation_name='production_pieces' AND resource_id='"+id(100)+"'"],
 ['foreign completion import',"UPDATE private.external_packaging_imports SET sector_id='"+id(2000)+"'"],
 ['different parent batch',"UPDATE public.test_lots SET pcp_import_batch_id='"+id(11)+"' WHERE id='"+id(1)+"'"],
 ['different original route',"UPDATE public.production_pieces SET route_steps=ARRAY['cnc','packaging'] WHERE id='"+id(100)+"'"],
];
for(const[label,sql]of negative){await scope();await db.exec('RESET ROLE;BEGIN');try{await db.exec(sql);await db.exec('SET ROLE authenticated');await same(label);}finally{await db.exec('ROLLBACK;RESET ROLE');}}
await scope();await db.exec('RESET ROLE;SET plan_cache_mode=force_custom_plan');await ids();eq(await value('SHOW plan_cache_mode'),'force_custom_plan','generic plan setting is restored on exit');await db.exec('SET plan_cache_mode=auto');
// Current protected job context also binds a fresh subject per transaction.
await db.exec('BEGIN');try{
 await db.query("INSERT INTO private.file_jobs_v1 VALUES($1,$2,$3,$4,clock_timestamp()+interval '1 minute','processing')",[id(10000),id(90),id(1000),id(10001)]);
 await db.query('INSERT INTO private.file_job_context_v1 VALUES(txid_current(),$1,$2)',[id(10000),id(10001)]);
 await db.query("SELECT set_config('test.actor','',false),set_config('test.sector',$1,false)",[id(1000)]);
 await db.exec('SET ROLE authenticated');await same('trusted private job actor with no auth UID',[1,2,3,4,5,6,7,8]);
 await db.exec('RESET ROLE');await db.query('UPDATE private.file_jobs_v1 SET created_by=$1,sector_id=$2',[id(91),id(2000)]);await db.query("SELECT set_config('test.sector',$1,false)",[id(2000)]);await db.exec('SET ROLE authenticated');
 await same('changed protected worker subject on same cached plan',[20]);
}finally{await db.exec('ROLLBACK;RESET ROLE');}
await scope({actor:null});await same('stale private job txid cannot become an identity',[]);
await db.exec('RESET ROLE');
await db.exec("CREATE TABLE public.test_orders(id uuid PRIMARY KEY,sector_id uuid);CREATE VIEW sector_workspace.production_orders WITH(security_barrier=true) AS SELECT * FROM public.test_orders WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;");
for(const n of [1,2,3,4,5,6,7,8,9,10,11,20]){
 const ord=n===7?id(77):id(700+n);
 await db.query('UPDATE public.test_lots SET production_order_id=$1 WHERE id=$2',[ord,id(n)]);
 await db.query('INSERT INTO public.test_orders VALUES($1,$2)',[ord,n===20?id(2000):id(1000)]);
}
const ordersBefore=await read('tests/database/fixtures/leoflow-readable-orders-before.sql');
await db.exec(ordersBefore);await db.exec(ordersBefore.replace('public.current_profile_readable_order_ids()','public.readable_orders_oracle_v2()'));
await db.exec('REVOKE ALL ON FUNCTION public.current_profile_readable_order_ids() FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.current_profile_readable_order_ids() TO service_role,anon,authenticated');
const orderMetadata=await value("SELECT to_jsonb(p)-'prosrc'-'proconfig' FROM pg_proc p WHERE oid='public.current_profile_readable_order_ids()'::regprocedure");
eq(await value("SELECT md5(prosrc) FROM pg_proc WHERE oid='public.current_profile_readable_order_ids()'::regprocedure"),'6dbd4da490f2dee42cb2fd3b160440e6','exact captured order source');
await db.exec(await read('tests/database/fixtures/leoflow-readable-orders-candidate.sql'));
eq(await value("SELECT to_jsonb(p)-'prosrc'-'proconfig' FROM pg_proc p WHERE oid='public.current_profile_readable_order_ids()'::regprocedure"),orderMetadata,'orders preserve owner, ACL and every catalog field except intentional source/config');
const sameOrders=async(label)=>eq(await ids('current_profile_readable_order_ids'),await ids('readable_orders_oracle_v2'),label);
await scope();for(let n=0;n<8;n++)await ids('current_profile_readable_order_ids');
for(const[label,c]of [['ordinary current scope',{}],['foreign actor/sector',{actor:id(91),sector:id(2000)}],['empty cells',{cells:''}],['literal cell/canonical stage',{cells:' Corte'}],['case alias stage',{cells:'corte'}],['multiple duplicate cells',{cells:'Corte|Furação|Corte'}],['anonymous remains denied',{actor:null}],['global remains scoped',{global:true}],['foreign global scope',{actor:id(91),sector:id(2000),global:true}],['return to first actor after cache warmup',{}]]){
 await scope(c);await sameOrders('static orders '+label);
}
await scope();await db.exec('RESET ROLE;BEGIN');try{
 await db.query('UPDATE public.profiles SET active=false WHERE id=$1',[id(90)]);await db.exec('SET ROLE authenticated');await sameOrders('orders current inactive profile');
}finally{await db.exec('ROLLBACK;RESET ROLE');}
await scope();await db.exec('RESET ROLE;BEGIN');try{
 await db.query("INSERT INTO private.file_jobs_v1 VALUES($1,$2,$3,$4,clock_timestamp()+interval '1 minute','processing')",[id(10010),id(90),id(1000),id(10011)]);
 await db.query('INSERT INTO private.file_job_context_v1 VALUES(txid_current(),$1,$2)',[id(10010),id(10011)]);
 await db.query("SELECT set_config('test.actor','',false)");await db.exec('SET ROLE authenticated');
 await sameOrders('orders preserve NULL auth.uid denial even with trusted private job actor');
 eq(await ids('current_profile_readable_order_ids'),[],'NULL auth UID behavior is intentionally unchanged');
}finally{await db.exec('ROLLBACK;RESET ROLE');}
await scope();await db.exec('RESET ROLE;SET plan_cache_mode=force_custom_plan');await ids('current_profile_readable_order_ids');
eq(await value('SHOW plan_cache_mode'),'force_custom_plan','orders restore caller planner setting');await db.exec('SET plan_cache_mode=auto');
console.log(JSON.stringify({checks,engine:'PGlite/PostgreSQL',before_source:'7cb2468327dafe3069bcd07b4d4a50fd',after_source:'3c19c05c4214818324065c6a5645a445',plan_only_cache:true,domain_authority_equivalent:true}));await db.close();
