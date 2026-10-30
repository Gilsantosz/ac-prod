import assert from 'node:assert/strict';
import { readFile,writeFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// This fixture installs the captured real workspace functions/views. Industrial
// rows and Auth subjects are synthetic; no token or production payload is used.
const root=new URL('../../',import.meta.url);
const read=path=>readFile(new URL(path,root),'utf8');
const live=JSON.parse(await read('tests/database/fixtures/leoflow-consultation-workspace-live.json'));
const base=await read('supabase/migrations/20261030024837_leoflow_consultation_paging_v2.sql');
const zero=await read('supabase/migrations/20261030033016_consultation_zero_source_projection_v2.sql');
const parents=await read('supabase/migrations/20261030132926_consultation_parent_reads_v2.sql');
const migration=await read('supabase/migrations/20261030133315_consultation_workspace_predicate_v2.sql');
const rollback=await read('supabase/rollbacks/20261030133315_consultation_workspace_predicate_v2.sql');
const arrays=await read('supabase/migrations/20261030134335_consultation_parent_id_arrays_v2.sql');
const arraysRollback=await read('supabase/rollbacks/20261030134335_consultation_parent_id_arrays_v2.sql');
const initialMigration=await read('supabase/migrations/20261030140009_consultation_initial_page_v2.sql');
const actorEarlyIf=process.env.LEOFLOW_ACTOR_EARLY_IF_PROOF==='1';
const actorMigration=actorEarlyIf?await read('supabase/migrations/20261030151951_actor_early_if_capacity_v3.sql'):'';
const actorDefinitions=actorEarlyIf?actorMigration.match(/CREATE OR REPLACE FUNCTION private\.(?:file_job_(?:actor|sector)_v1\(\)[\s\S]*?\$function\$;|consultation_piece_workspace_proven_v2\(\)[\s\S]*?\$proof\$;)/g):[];
if(actorEarlyIf)assert.equal(actorDefinitions.length,3);
const installActorProof=async()=>{for(const definition of actorDefinitions)await db.exec(definition);};
const restoreActorProof=async()=>{if(!actorEarlyIf)return;for(const identity of ['private.file_job_actor_v1()','private.file_job_sector_v1()'])await db.exec(live.functions.find(item=>item.identity===identity).definition);await db.exec(migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION private.consultation_piece_workspace_proven_v2()'),migration.indexOf('REVOKE ALL ON FUNCTION private.consultation_piece_workspace_proven_v2()')));};
const db=new PGlite();
const id=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor=id(90001),otherActor=id(90002),sector=id(90003),otherSector=id(90004),batch=id(90005),lot=id(90006),order=id(90007);
let checks=0;
const timings={};
const timed=async(name,fn)=>{const started=performance.now();const result=await fn();timings[name]=performance.now()-started;console.log(JSON.stringify({volume,step:name,ms:timings[name]}));return result;};
const evidence=()=>({checks,volume,timings,engine:'PGlite/PostgreSQL',scope:'real captured workspace functions/views with synthetic Auth subjects and rows; no concurrency SLO claim'});
const finish=async()=>{if(process.env.LEOFLOW_WRITE_EVIDENCE==='1')await writeFile(new URL('docs/performance/evidence-20261029-100-machines/consultation-workspace-proof-'+volume+(actorEarlyIf?'-actor-early-if':'')+'.json',root),JSON.stringify(evidence(),null,2)+'\n');console.log(JSON.stringify(evidence()));await db.close();};
const eq=(actual,expected,note)=>{assert.deepEqual(actual,expected,note);checks++;};
const value=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
process.on('uncaughtException',error=>{console.error(JSON.stringify({message:error.message,code:error.code,where:error.where}));process.exit(1);});
const fields='id,traceability_code,piece_code,machining_code,machining_side_a,machining_side_b,machining_source,piece_name,description,material,color,length,width,thickness,height,quantity,lot_id,production_order_id,pcp_import_batch_id,is_active,is_rework,is_replacement,is_blocked,block_reason,status,current_stage,updated_at,route_steps,completed_steps,manual_joinery,manual_joinery_reason,requires_joinery,environment,environment_name,order_number,lot_code,general_lot_code,customer_name,module_name,grain_direction,edge_front,edge_back,edge_left,edge_right,sequence_number,total_in_lot,legacy_production_lot_item_id'.split(',');
const uuidFields=new Set(['id','lot_id','production_order_id','pcp_import_batch_id','legacy_production_lot_item_id']);
const boolFields=new Set(['is_active','is_rework','is_replacement','is_blocked','manual_joinery','requires_joinery']);
const numbers=new Set(['length','width','thickness','height','quantity','sequence_number','total_in_lot']);
const columns=fields.map(name=>name+' '+(uuidFields.has(name)?'uuid':boolFields.has(name)?'boolean':numbers.has(name)?'numeric':name==='updated_at'?'timestamptz':['route_steps','completed_steps'].includes(name)?'text[]':'text')+(name==='id'?' PRIMARY KEY':'')).join(',');
await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE ROLE supabase_auth_admin;CREATE ROLE dashboard_user;CREATE SCHEMA private;CREATE SCHEMA auth;GRANT USAGE ON SCHEMA auth TO supabase_auth_admin;');
await db.exec((await read('tests/database/fixtures/leoflow-consultation-core.sql')).replace('__PIECE_COLUMNS__',columns));
await db.exec([
 "CREATE TABLE public.sectors(id uuid PRIMARY KEY,active boolean NOT NULL DEFAULT true);",
 "CREATE TABLE public.sector_profiles(sector_id uuid,profile_id uuid,PRIMARY KEY(sector_id,profile_id));",
 "CREATE TABLE public.production_entries(id uuid PRIMARY KEY);",
 "CREATE TABLE public.production_stage_readings(id uuid PRIMARY KEY);",
 "CREATE TABLE public.production_collection_events(id uuid PRIMARY KEY);",
 "CREATE TABLE public.alert_logs(id uuid PRIMARY KEY);",
 "CREATE TABLE private.file_job_context_v1(txid bigint,job_id uuid,execution_token uuid);",
 "CREATE TABLE private.file_jobs_v1(id uuid,created_by uuid,sector_id uuid,execution_token uuid,lease_until timestamptz,state text);",
 "CREATE FUNCTION private.file_job_context_trusted_v1() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;",
 "CREATE FUNCTION private.ws_infer_sector(text,jsonb) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT (($2)->>'test_sector')::uuid$$;",
 "ALTER TABLE private.external_packaging_imports ADD COLUMN fingerprint text NOT NULL DEFAULT 'fixture';",
].join('\n'));
const orderOfFunctions=['auth.uid()','auth.role()','private.file_job_actor_v1()','private.file_job_sector_v1()','private.sector_can_read(uuid)','private.sector_is_admin()','private.ws_requested_sector()','private.ws_matches_in_sector(uuid,text,jsonb)'];
for(const identity of orderOfFunctions){
 const item=live.functions.find(item=>item.identity===identity);
 await db.exec(item.definition);
 await db.exec('ALTER FUNCTION '+identity+' OWNER TO '+item.owner);
 await db.exec('REVOKE ALL ON FUNCTION '+identity+' FROM PUBLIC,anon,authenticated,service_role,dashboard_user');
 const grants=item.acl.slice(1,-1).split(',').map(part=>part.split('=')[0]||'PUBLIC');
 await db.exec('SET ROLE '+item.owner);
 for(const role of grants) await db.exec('GRANT EXECUTE ON FUNCTION '+identity+' TO '+role);
 await db.exec('RESET ROLE');
}
for(const item of live.views){
 await db.exec('CREATE VIEW '+item.name+' WITH(security_barrier=true,security_invoker=false) AS '+item.definition);
 await db.exec('GRANT SELECT ON '+item.name+' TO authenticated,service_role');
}
await db.exec('ALTER TABLE public.production_pieces ENABLE ROW LEVEL SECURITY;CREATE POLICY original_cell_read ON public.production_pieces FOR SELECT TO authenticated USING(public.can_view_order_consultation());');
await db.exec('CREATE POLICY workspace_selected_read ON public.production_pieces AS RESTRICTIVE FOR SELECT TO authenticated USING('+live.policies[0].qual+')');
for(const table of ['production_lots','production_orders','promob_import_batches']){
 await db.exec('ALTER TABLE public.'+table+' ENABLE ROW LEVEL SECURITY;CREATE POLICY original_scope ON public.'+table+' FOR SELECT TO authenticated USING(test_sector=private.ws_requested_sector() AND public.can_view_order_consultation());');
}
await db.exec('GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated');
await db.query('INSERT INTO public.profiles VALUES($1,true,$3,$4),($2,true,$3,$4)',[actor,otherActor,'operator',{view_order_consultation:true}]);
await db.query('INSERT INTO public.sectors(id) VALUES($1),($2)',[sector,otherSector]);
await db.query('INSERT INTO public.sector_profiles VALUES($1,$2),($3,$4)',[sector,actor,otherSector,otherActor]);
await db.query("INSERT INTO public.promob_import_batches(id,general_lot_code,file_name,created_at,test_sector) VALUES($1,'000011','synthetic.csv',now(),$2)",[batch,sector]);
await db.query("INSERT INTO public.production_orders(id,order_number,created_at,test_sector) VALUES($1,'000022',now(),$2)",[order,sector]);
await db.query("INSERT INTO public.production_lots(id,lot_code,production_order_id,pcp_import_batch_id,created_at,test_sector) VALUES($1,'000011.1',$2,$3,now(),$4)",[lot,order,batch,sector]);
const volume=Number(process.env.LEOFLOW_WORKSPACE_PROOF_VOLUME||1000);
assert.ok(Number.isSafeInteger(volume)&&volume>=1000&&volume<=20000);
await db.query("INSERT INTO public.production_pieces(id,traceability_code,piece_name,description,material,length,width,thickness,quantity,is_active,is_replacement,is_blocked,route_steps,completed_steps,lot_id,production_order_id,pcp_import_batch_id,test_sector) SELECT ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,lpad(n::text,8,'0'),CASE WHEN n=$5-1 THEN 'SORRENTO RARO 600X200X18MM' ELSE 'PRATELEIRA 600X200X18MM' END,'Sintetico','MDF',600,200,18,1,true,n%20=0,n%17=0,ARRAY['cut','edge','packaging'],CASE WHEN n%3=0 THEN ARRAY['cut','edge','packaging'] ELSE ARRAY['cut'] END,$1::uuid,CASE WHEN n>$5-5 THEN NULL ELSE $2::uuid END,CASE WHEN n>$5-5 THEN NULL ELSE $3::uuid END,$4::uuid FROM generate_series(1,$5::integer)n",[lot,order,batch,sector,volume]);
await db.query("INSERT INTO private.ws_ownership SELECT 'production_pieces',id::text,$1 FROM public.production_pieces",[sector]);
await db.exec(base);await db.exec(zero);await db.exec(parents);
await db.exec('SELECT private.start_consultation_projection_v2()');
let backfillSteps=0;let projection;do{projection=await value('SELECT private.backfill_consultation_projection_v2(1000)');backfillSteps++;if(volume>1000&&backfillSteps%5===0)console.log(JSON.stringify({volume,step:'local_backfill',checkpoints:backfillSteps,pending:projection.pending}));}while(projection.pending);
await db.exec('SELECT private.activate_consultation_paging_v2()');
const oldQuery=await value("SELECT private.consultation_feature_query_v2('general_lot')");
// The exact original function body supplies the DTO oracle, including every key.
const originalRaw=base.match(/CREATE FUNCTION private\.consultation_physical_rows_v2[\s\S]*?\n\$f\$;/)[0];
const oracleDefinition=originalRaw.replace('private.consultation_physical_rows_v2','private.consultation_physical_rows_oracle_v2');
await db.exec(oracleDefinition);await db.exec('GRANT EXECUTE ON FUNCTION private.consultation_physical_rows_oracle_v2(text,uuid,uuid[]) TO authenticated');
const scope=async(user=actor,selected=sector)=>{await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.headers',$2,false)",[user,JSON.stringify({'x-client-info':'acprod-workspace/1/'+selected})]);await db.exec('SET ROLE authenticated');};
const queryRows=async(sql=oldQuery,filters=null)=>{
 for(const [i,type] of ['text','uuid','uuid','integer','jsonb'].entries()) sql=sql.replaceAll('$'+(i+1),'$'+(i+1)+'::'+type);
 sql+=' OFFSET CASE WHEN $1::text IS NULL THEN 0 ELSE 0 END';
 return (await db.query(sql,['general_lot',batch,null,null,filters])).rows.sort((a,b)=>a.id.localeCompare(b.id));
};
const dtoRows=async(name,ids=null)=>(await db.query('SELECT * FROM private.'+name+"('general_lot',$1,$2) ORDER BY piece_id",[batch,ids])).rows;
await scope();
const originalFeatures=await timed('original_features',()=>queryRows());
const dtoOracle=await timed('original_full_dto',()=>dtoRows('consultation_physical_rows_oracle_v2'));
await db.exec('RESET ROLE');await db.exec(migration);await db.exec(migration);await db.exec(arrays);await db.exec(arrays);
await db.exec(initialMigration);await installActorProof();
await scope();
eq(await value('SELECT private.consultation_piece_workspace_proven_v2()'),true,'real captured contract is proven for authenticated RLS caller');
const newQuery=await value("SELECT private.consultation_feature_query_v2('general_lot')");
eq(await timed('candidate_features',()=>queryRows(newQuery)),originalFeatures,'all feature values preserve original authorized composition at '+volume);
eq(await timed('candidate_full_dto',()=>dtoRows('consultation_physical_rows_v2')),dtoOracle,'every full DTO value preserved at '+volume);
eq(await dtoRows('consultation_physical_rows_v2',[id(1),id(volume-1),id(volume)]),await dtoRows('consultation_physical_rows_oracle_v2',[id(1),id(volume-1),id(volume)]),'bounded parent DTO is identical');
eq((await queryRows(newQuery,{category:'sorrento',population:'original'})).map(row=>row.id),[id(volume-1)],'rare match after the first 100 candidates is retained');
const summary=await value("SELECT public.get_order_consultation_summary_v2('general_lot',$1)",[batch]);
eq(summary.summary_by_population.original.records,volume-volume/20,'global original totals preserve all records');
const page=await value("SELECT public.list_order_consultation_pieces_v2('general_lot',$1,$2,NULL,50,$3,true)",[batch,summary.revision,{category:'sorrento'}]);
eq(page.rows.map(row=>row.id),[id(volume-1)],'filtered cursor does not limit before a rare match');
for(const[kind,target]of [['general_lot',batch],['lot',lot],['order',order]]){
 const initial=await value('SELECT public.get_order_consultation_initial_v2($1,$2)',[kind,target]);
 const canonical=await value('SELECT public.get_order_consultation_summary_v2($1,$2)',[kind,target]);
 const {initial_page,initial_missing,as_of,...header}=initial;
 const {as_of:oldAsOf,...oldHeader}=canonical;assert.ok(as_of&&oldAsOf);
 eq(header,oldHeader,'real RLS initial summary equals canonical '+kind);
 eq(initial_missing,false,'physical default without an official source');
 eq(initial_page,await value("SELECT public.list_order_consultation_pieces_v2($1,$2,$3,NULL,50,'{}',true)",[kind,target,initial.revision]),'real RLS initial page equals canonical '+kind);
}
if(process.env.LEOFLOW_WORKSPACE_PROOF_VOLUME_ONLY==='1'){await finish();process.exit(0);}
await db.query("SELECT set_config('leoflow.consultation_scope_v2',$1,false)",[JSON.stringify({actor:otherActor,sector:otherSector,target:batch,trusted:true})]);
eq(await queryRows(newQuery),originalFeatures,'forged optimization context has no effect or authority');
await db.exec('RESET ROLE');await db.query("UPDATE private.ws_ownership SET sector_id=$1 WHERE relation_name='production_pieces' AND resource_id=$2",[otherSector,id(1)]);
await scope();
eq(await queryRows(newQuery),await queryRows(),'current moved ownership is still enforced by public RLS');
eq((await queryRows(newQuery)).some(row=>row.id===id(1)),false,'ownership movement removes the piece immediately');
await db.exec('RESET ROLE');await db.query('UPDATE public.profiles SET active=false WHERE id=$1',[actor]);await scope();
await assert.rejects(queryRows(newQuery),/WORKSPACE_ACCESS_DENIED/);checks++;
await db.exec('RESET ROLE');await db.query('UPDATE public.profiles SET active=true WHERE id=$1',[actor]);await db.query('DELETE FROM public.sector_profiles WHERE sector_id=$1 AND profile_id=$2',[sector,actor]);await scope();
await assert.rejects(queryRows(newQuery),/WORKSPACE_ACCESS_DENIED/);checks++;
await db.exec('RESET ROLE');await db.query('INSERT INTO public.sector_profiles VALUES($1,$2)',[sector,actor]);await scope(otherActor,otherSector);
eq(await queryRows(newQuery),await queryRows(),'cross-account and selected sector preserve original authorization');
eq((await queryRows(newQuery)).map(row=>row.id),[id(1)],'other account sees only the newly assigned piece in its own sector');
await scope();
const policy=live.policies[0].qual;
await db.exec('RESET ROLE;ALTER POLICY workspace_selected_read ON public.production_pieces USING(true)');await scope();
eq(await value('SELECT private.consultation_piece_workspace_proven_v2()'),false,'widened public workspace policy disables proof');
eq(await queryRows(newQuery),await queryRows(),'policy drift falls back to original explicit restriction');
eq((await queryRows(newQuery)).some(row=>row.id===id(1)),false,'fallback prevents foreign-sector data after policy drift');
await db.exec('RESET ROLE;ALTER POLICY workspace_selected_read ON public.production_pieces USING('+policy+')');
const matches=live.functions.find(item=>item.identity==='private.ws_matches_in_sector(uuid,text,jsonb)');
await db.exec(matches.definition.replace('DECLARE assigned uuid;','DECLARE assigned uuid; -- benign source drift'));
await scope();
eq(await value('SELECT private.consultation_piece_workspace_proven_v2()'),false,'dependency source drift disables proof');
eq(await queryRows(newQuery),await queryRows(),'dependency drift keeps exact predicate behavior');
await db.exec('RESET ROLE');await db.exec(matches.definition);await scope();
eq(await value('SELECT private.consultation_piece_workspace_proven_v2()'),true,'restored exact contract is proven without changing generation');
if(actorEarlyIf){for(const definition of actorDefinitions.slice(0,2)){await db.exec('RESET ROLE');await db.exec(definition.replace('$function$\n','$function$\n-- source drift must disable only the optimization\n'));await scope();eq(await value('SELECT private.consultation_piece_workspace_proven_v2()'),false,'actor/sector dependency drift disables early-IF proof');eq(await queryRows(newQuery),await queryRows(),'actor/sector drift preserves exact authorized fallback');await db.exec('RESET ROLE');await db.exec(definition);await scope();eq(await value('SELECT private.consultation_piece_workspace_proven_v2()'),true,'restoring the exact actor/sector source re-enables proof');}}
await db.exec('RESET ROLE');await restoreActorProof();await db.exec(arraysRollback);await db.exec(arraysRollback);await db.exec(rollback);await db.exec(rollback);await db.exec(migration);await db.exec(arrays);await installActorProof();await scope();
eq(await queryRows(newQuery),await queryRows(),'rollback and reapply retain current authorization and composition');
await db.exec('RESET ROLE;UPDATE private.consultation_paging_config_v2 SET enabled=false,capture_enabled=false WHERE id;SELECT private.start_consultation_projection_v2()');
await assert.rejects(value('SELECT private.activate_consultation_paging_v2()'),/CONSULTATION_PROJECTION_INCOMPLETE/);checks++;
while((await value('SELECT private.backfill_consultation_projection_v2(1000)')).pending){}
await db.exec('SELECT private.activate_consultation_paging_v2()');await scope();
await assert.rejects(value("SELECT public.list_order_consultation_pieces_v2('general_lot',$1,$2,NULL,50,'{}',false)",[batch,summary.revision]),/CONSULTATION_REVISION_CHANGED/);checks++;
eq(await value('SELECT private.consultation_piece_workspace_proven_v2()'),true,'proof does not cache an actor, generation or data snapshot');
await db.exec('RESET ROLE');
eq(await value('SELECT private.consultation_piece_workspace_proven_v2()'),false,'owner and RLS-bypass callers retain the original explicit predicate');
await finish();
