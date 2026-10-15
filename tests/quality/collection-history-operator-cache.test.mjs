import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const { PGlite } = await import(process.env.PGLITE_MODULE);
const db = new PGlite();
const repo = new URL('../../', import.meta.url);
const readRepo = p => fs.readFile(new URL(p, repo), 'utf8');
const historyFunctions = JSON.parse(await fs.readFile(new URL('./fixtures/collection-history-functions.json',import.meta.url),'utf8'));
const countFunctions = JSON.parse(await fs.readFile(new URL('./fixtures/collection-history-count-functions.json',import.meta.url),'utf8')).filter(x=>x.identity.startsWith('get_collection_history_count'));
const columns = JSON.parse(await fs.readFile(new URL('./fixtures/collection-history-columns.json',import.meta.url),'utf8'));
const sourceViews = JSON.parse(await fs.readFile(new URL('./fixtures/collection-history-source-views.json',import.meta.url),'utf8'));
let checks=0;
const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
const admin='00000000-0000-0000-0000-000000000001';
const actorA='00000000-0000-0000-0000-000000000002';
const actorB='00000000-0000-0000-0000-000000000003';
const multi='00000000-0000-0000-0000-000000000004';
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const id=(prefix,n)=>`${prefix}0000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
async function scope(user,sector,role='authenticated'){
 await db.exec('RESET ROLE');
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.headers',$3,false)",[user||'',role||'',sector?JSON.stringify({'x-client-info':'acprod-workspace/1/'+sector}):'{}']);
 if(role)await db.exec('SET ROLE '+role);
}
async function maintenance(){await scope(null,null,'service_role');await db.exec('RESET ROLE');}
async function call(kind,args){
 const casts=kind==='count'?['uuid','uuid','uuid','text','text','uuid','timestamptz','timestamptz','text']:['uuid','uuid','uuid','text','text','uuid','integer','integer','timestamptz','timestamptz','text'];
 try{return(await db.query(`SELECT * FROM public.get_collection_history${kind==='count'?'_count':''}(${casts.map((t,i)=>'$'+(i+1)+'::'+t).join(',')})`,args)).rows;}
 catch(e){return{denied:e.code,message:e.message};}
}
async function install(optimized){
 await db.exec('RESET ROLE');
 await db.exec(await fs.readFile(new URL('./fixtures/collection-history-count-optimized.sql',import.meta.url),'utf8'));
 await db.exec(await fs.readFile(new URL(optimized?'./fixtures/collection-history-operator-list-optimized.sql':'./fixtures/collection-history-list-optimized.sql',import.meta.url),'utf8'));
}
try{
 await db.exec(await readRepo('tests/sectors/workspace-fixture.sql'));
 await db.exec(`CREATE TABLE public.production_collection_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid());CREATE TABLE public.alert_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),cell text,resolved boolean);
  ALTER TABLE production_collection_events ENABLE ROW LEVEL SECURITY;ALTER TABLE alert_logs ENABLE ROW LEVEL SECURITY;
  CREATE POLICY fixture_original_policy ON production_collection_events FOR ALL TO authenticated USING(true) WITH CHECK(true);CREATE POLICY fixture_original_policy ON alert_logs FOR ALL TO authenticated USING(true) WITH CHECK(true);
  GRANT ALL ON production_collection_events,alert_logs TO authenticated,service_role;`);
 const existing=(await db.query("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public'")).rows;
 const known=new Set(existing.map(c=>c.table_name+'.'+c.column_name));
 for(const c of columns)if(!known.has(c.table_name+'.'+c.column_name))await db.exec(`ALTER TABLE public.${c.table_name} ADD COLUMN ${c.column_name} ${c.column_type}`);
 for(const file of ['20261001135844_sector_profile_grants_editor_v1.sql','20261001171651_sector_workspace_isolation_v1.sql','20261001173446_sector_legacy_import_assignment_v1.sql','20261002130410_sector_workspace_review_guards.sql','20261012013020_workspace_read_scope_performance.sql','20261013161500_workspace_relational_read_scope.sql','20261013182600_workspace_trusted_maintenance_reads.sql'])await db.exec(await readRepo('supabase/migrations/'+file));
 await db.exec(`CREATE TABLE public.fixture_permissions(profile_id uuid,permission text);
  INSERT INTO fixture_permissions SELECT id,'view_collection' FROM profiles;
  CREATE FUNCTION public.has_permission(permission_name text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT EXISTS(SELECT 1 FROM public.fixture_permissions f JOIN public.profiles p ON p.id=f.profile_id AND p.active WHERE f.profile_id=auth.uid() AND f.permission=permission_name)$$;
  CREATE FUNCTION public.profile_can_access_cell(label text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT EXISTS(SELECT 1 FROM sector_workspace.cells c WHERE c.name=label)$$;
 `);
 for(const fn of historyFunctions)await db.exec(fn.definition);
 for(const fn of countFunctions)await db.exec(fn.definition);
 for(const fn of [...historyFunctions,...countFunctions].filter(x=>x.identity.startsWith('get_collection_history'))){
  await db.exec(`REVOKE ALL ON FUNCTION public.${fn.identity} FROM PUBLIC,anon,authenticated,service_role; GRANT EXECUTE ON FUNCTION public.${fn.identity} TO service_role`);
  if(!fn.identity.includes('_impl('))await db.exec(`GRANT EXECUTE ON FUNCTION public.${fn.identity} TO authenticated`);
 }
 // The fixture starts from a reduced schema with a different physical column
 // order. Recreate the three source views with their exact current definitions
 // and options, so the canonical source hash guard is tested without weakening it.
 for(const view of sourceViews){
  await db.exec(`DROP VIEW sector_workspace.${view.relname} CASCADE`);
  await db.exec(`CREATE VIEW sector_workspace.${view.relname} WITH(security_barrier=true,security_invoker=true) AS ${view.definition}`);
  await db.exec(`GRANT SELECT ON sector_workspace.${view.relname} TO authenticated,service_role`);
 }
 const signatures=[...historyFunctions,...countFunctions].filter(x=>x.identity.startsWith('get_collection_history')).map(x=>'public.'+x.identity);
 const definitions=async()=>(await db.query(`SELECT p.oid::regprocedure::text signature,pg_get_functiondef(p.oid) definition,p.proowner,p.proacl,p.proconfig,p.prosecdef,p.provolatile FROM pg_proc p WHERE p.oid=ANY(SELECT x::regprocedure FROM unnest($1::text[])x) ORDER BY p.oid::regprocedure::text`,[signatures])).rows;
 const original=await definitions();
 const migration=await readRepo('supabase/migrations/20261014165158_collection_history_point_scope.sql');
 const rollback=await readRepo('supabase/rollbacks/20261014165158_collection_history_point_scope.sql');
 await db.exec(migration);
 const optimized=await definitions();
 eq(optimized.find(x=>x.signature.includes('get_collection_history_count_impl(')).definition.trim(),(await fs.readFile(new URL('./fixtures/collection-history-count-optimized.sql',import.meta.url),'utf8')).trim());
 eq(optimized.find(x=>x.signature.includes('get_collection_history_impl(')).definition.trim(),(await fs.readFile(new URL('./fixtures/collection-history-list-optimized.sql',import.meta.url),'utf8')).trim());
 const metadata=rows=>rows.map(({definition,...rest})=>rest);
 eq(metadata(original),metadata(optimized));
 const wrappers=rows=>rows.filter(x=>!x.signature.includes('_impl('));
 eq(wrappers(original),wrappers(optimized));
 await db.exec(migration);
 eq(await definitions(),optimized);
 await db.exec('ALTER VIEW sector_workspace.production_collection_events SET (security_barrier=false)');
 let sourceDrift;
 try{await db.exec(migration);}catch(e){sourceDrift=e.message;}
 eq(sourceDrift,'COLLECTION_HISTORY_POINT_AUTHORIZATION_SOURCE_CHANGED: production_collection_events');
 await db.exec('ALTER VIEW sector_workspace.production_collection_events SET (security_barrier=true)');
 const countOptimized=optimized.find(x=>x.signature.includes('get_collection_history_count_impl(')).definition;
 await db.exec(countOptimized.replace('DECLARE result bigint;','-- Intentional fixture drift\nDECLARE result bigint;'));
 let applyDrift;
 try{await db.exec(migration);}catch(e){applyDrift=e.message;}
 eq(applyDrift,'COLLECTION_HISTORY_POINT_BASELINE_CHANGED');
 let rollbackDrift;
 try{await db.exec(rollback);}catch(e){rollbackDrift=e.message;}
 eq(rollbackDrift,'COLLECTION_HISTORY_POINT_ROLLBACK_DRIFT');
 await db.exec(countOptimized);
 await db.exec(rollback);
 eq(await definitions(),original);
 await install(false);
 const opSource=JSON.parse(await fs.readFile(new URL('./fixtures/collection-history-operator-source.json',import.meta.url),'utf8'))[0];
 await db.exec('DROP VIEW sector_workspace.operators CASCADE');
 await db.exec('CREATE VIEW sector_workspace.operators WITH(security_barrier=true,security_invoker=true) AS '+opSource.operator_view);
 await db.exec('GRANT SELECT ON sector_workspace.operators TO authenticated,service_role');
 const cacheBaseline=await definitions();
 const cacheMigration=await readRepo('supabase/migrations/20261014181107_collection_history_operator_cache.sql');
 const cacheRollback=await readRepo('supabase/rollbacks/20261014181107_collection_history_operator_cache.sql');
 await db.exec(cacheMigration);
 const cacheOptimized=await definitions();
 eq(cacheOptimized.find(x=>x.signature.includes('get_collection_history_impl(')).definition.trim(),(await fs.readFile(new URL('./fixtures/collection-history-operator-list-optimized.sql',import.meta.url),'utf8')).trim());
 eq(metadata(cacheBaseline),metadata(cacheOptimized));
 eq(wrappers(cacheBaseline),wrappers(cacheOptimized));
 eq(cacheBaseline.filter(x=>x.signature.includes('_count_impl(')),cacheOptimized.filter(x=>x.signature.includes('_count_impl(')));
 await db.exec(cacheMigration);eq(await definitions(),cacheOptimized);
 const cacheIdentity=cacheOptimized.find(x=>x.signature.includes('get_collection_history_impl(')).signature;
 await db.exec('REVOKE EXECUTE ON FUNCTION '+cacheIdentity+' FROM service_role');
 let cacheMetadataDrift;try{await db.exec(cacheMigration);}catch(e){cacheMetadataDrift=e.message;}
 eq(cacheMetadataDrift,'COLLECTION_HISTORY_OPERATOR_CACHE_METADATA_CHANGED');
 let cacheMetadataRollbackDrift;try{await db.exec(cacheRollback);}catch(e){cacheMetadataRollbackDrift=e.message;}
 eq(cacheMetadataRollbackDrift,'COLLECTION_HISTORY_OPERATOR_CACHE_ROLLBACK_DRIFT');
 await db.exec('GRANT EXECUTE ON FUNCTION '+cacheIdentity+' TO service_role');

 await db.exec('ALTER VIEW sector_workspace.operators SET (security_barrier=false)');
 let cacheSourceDrift;try{await db.exec(cacheMigration);}catch(e){cacheSourceDrift=e.message;}
 eq(cacheSourceDrift,'COLLECTION_HISTORY_OPERATOR_CACHE_AUTHORIZATION_SOURCE_CHANGED: operators');
 await db.exec('ALTER VIEW sector_workspace.operators SET (security_barrier=true)');
 const cacheBody=cacheOptimized.find(x=>x.signature.includes('get_collection_history_impl(')).definition;
 await db.exec(cacheBody.replace('BEGIN\nRETURN QUERY','BEGIN\n-- Intentional fixture drift\nRETURN QUERY'));
 let cacheApplyDrift;try{await db.exec(cacheMigration);}catch(e){cacheApplyDrift=e.message;}
 eq(cacheApplyDrift,'COLLECTION_HISTORY_OPERATOR_CACHE_BASELINE_CHANGED');
 let cacheRollbackDrift;try{await db.exec(cacheRollback);}catch(e){cacheRollbackDrift=e.message;}
 eq(cacheRollbackDrift,'COLLECTION_HISTORY_OPERATOR_CACHE_ROLLBACK_DRIFT');
 await db.exec(cacheBody);await db.exec(cacheRollback);eq(await definitions(),cacheBaseline);
 // Data-only fixture creation runs as headerless trusted maintenance. No guard
 // or policy is disabled, and no fixture statement is ever sent remotely.
 await maintenance();
 await db.exec(`UPDATE public.production_orders SET order_code=order_number,customer_name='Customer '||order_number;
  UPDATE public.production_lots SET production_order_id=order_id;
  UPDATE public.production_pieces SET piece_uid=piece_code,traceability_code='TR-'||piece_code,piece_name='Synthetic '||piece_code,production_order_id=CASE WHEN lot_id='${id('3',1)}' THEN '${id('2',1)}'::uuid ELSE '${id('2',2)}'::uuid END,route_steps=ARRAY['cut','edge'],completed_steps=ARRAY['cut'];
  INSERT INTO public.promob_import_batches(id,file_name,general_lot_code) VALUES('${id('7',1)}','A.xml','A-BATCH'),('${id('7',2)}','B.xml','B-BATCH');
  INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES('promob_import_batches','${id('7',1)}','${A}','request'),('promob_import_batches','${id('7',2)}','${B}','request');
  UPDATE public.production_pieces SET pcp_import_batch_id='${id('7',1)}' WHERE id='${id('4',1)}';
  UPDATE public.production_pieces SET pcp_import_batch_id='${id('7',2)}' WHERE id='${id('4',2)}';
  INSERT INTO public.production_pieces(id,piece_code,piece_uid,route_steps,completed_steps) VALUES('${id('4',3)}','NO-LOT','NO-LOT',NULL,NULL);
  INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES('production_pieces','${id('4',3)}','${A}','request');
 `);
 const statuses=['approved','duplicated','wrong_step','warning','pending_review','rejected',null,''];
 const seed=[];
 for(let n=1;n<=48;n++){
  const sector=n<=24?A:B,side=n<=24?1:2;
  const stamp=new Date(Date.UTC(2026,9,14,12,0,n)).toISOString();
  const clientStamp=n%4===0?null:new Date(Date.UTC(2026,9,14,11,0,n)).toISOString();
  const status=statuses[n%statuses.length];
  const payload=n%6===0?{status:'approved',entry_type:'replacement_approval',message:'Replacement'}:n%7===0?{result:{status:'approved',entry_type:'baixa_reposicao'}}:n%5===0?{status:'warning'}:{};
  const reading=id('9',n),event=id('8',n),piece=n%11===0?id('4',3):id('4',side);
  await db.query(`INSERT INTO public.production_stage_readings(id,lot_id,piece_id,cell_name,machine_id,shift,status,step_name,operation_name,operator,lot_code) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[reading,n%6===0?null:id('3',side),piece,side===1?'Corte LSM':'Corte CS',id('5',side),'Shift '+side,n%3===0?'approved':'blocked','cut','CUT-SR','Operator snapshot',n%4===0?'READING-LOT':null]);
  await db.query(`INSERT INTO public.production_collection_events(id,client_event_id,reading_id,piece_id,lot_id,cell_name,machine_id,operator_id,shift,result_status,result_payload,status,created_at_client,created_at,processed_at,pcp_import_batch_id,operation_name,raw_value,normalized_value,date,hour) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,[event,'SYNTHETIC-'+n,n%3===0?null:reading,n%4===0?null:piece,n%5===0?null:id('3',side),n%4===0?null:side===1?' Corte LSM ':'Corte CS',n%4===0?null:id('5',side),id('6',1),n%4===0?null:'Shift '+side,status,payload,'synced',clientStamp,stamp,stamp,n%10===0?id('7',side):null,'cut','RAW-'+n,'NORM-'+n,'2026-10-14','12:00']);
  seed.push({n,event,reading,sector});
 }
 // Exercise inferred legacy scope, explicit ownership precedence and missing
 // reading/piece references. Sparse data is deliberately allowed in the fixture.
 for(const s of seed){
  await db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES('production_collection_events',$1,$2,'request') ON CONFLICT(relation_name,resource_id) DO UPDATE SET sector_id=excluded.sector_id",[s.event,s.sector]);
  if(s.n%4===0)await db.query("DELETE FROM private.ws_ownership WHERE relation_name='production_collection_events' AND resource_id=$1",[s.event]);
  if(s.n%5===0)await db.query("DELETE FROM private.ws_ownership WHERE relation_name='production_stage_readings' AND resource_id=$1",[s.reading]);
 }
 await db.exec(`INSERT INTO public.production_collection_events(id,client_event_id,cell_name,status,result_status,result_payload,created_at) VALUES('${id('8',49)}','UNSCOPED',NULL,'synced',NULL,'{}','2026-10-14T10:00:00Z');
 INSERT INTO public.production_collection_events(id,client_event_id,cell_name,status,result_status,result_payload,created_at,piece_id) VALUES('${id('8',50)}','OWNER-PRECEDENCE','Corte LSM','synced','approved','{}','2026-10-14T10:00:01Z','${id('4',1)}');
 INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES('production_collection_events','${id('8',50)}','${B}','request') ON CONFLICT(relation_name,resource_id) DO UPDATE SET sector_id=excluded.sector_id;
 INSERT INTO public.production_collection_events(id,client_event_id,cell_name,status,result_status,result_payload,created_at,reading_id,piece_id) VALUES('${id('8',51)}','MISSING-JOINS','Corte LSM','synced','rejected','{}','2026-10-14T10:00:02Z','${id('9',999)}','${id('4',999)}');
 INSERT INTO public.production_collection_events(id,client_event_id,cell_name,status,result_status,result_payload,created_at,reading_id,piece_id) VALUES('${id('8',52)}','FOREIGN-JOINS','Corte LSM','synced','approved','{}','2026-10-14T10:00:03Z','${id('9',25)}','${id('4',2)}');
 INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES('production_collection_events','${id('8',52)}','${A}','request') ON CONFLICT(relation_name,resource_id) DO UPDATE SET sector_id=excluded.sector_id;`);
 await db.exec(`INSERT INTO public.production_pieces(id,piece_code,piece_uid,lot_id,route_steps,completed_steps) VALUES('${id('4',4)}','LEGACY','LEGACY','${id('3',1)}',ARRAY['cut','edge'],NULL);
 DELETE FROM private.ws_ownership WHERE relation_name='production_pieces' AND resource_id='${id('4',4)}';
 INSERT INTO public.production_collection_events(id,client_event_id,cell_name,status,result_status,result_payload,created_at,piece_id) VALUES('${id('8',53)}','LEGACY-PIECE','Corte LSM','synced','approved','{}','2026-10-14T10:00:04Z','${id('4',4)}');
 DELETE FROM private.ws_ownership WHERE relation_name='production_collection_events' AND resource_id='${id('8',53)}';`);
 // Repeated, missing, foreign and null operator IDs exercise the per-statement
 // cache while keeping immutable event snapshots ahead of current metadata.
 await db.exec(`UPDATE public.operators SET registration='COMMON-REG' WHERE id='${id('6',1)}';
 INSERT INTO public.operators(id,name,registration) VALUES('${id('6',2)}','Foreign operator','FOREIGN-REG');
 INSERT INTO public.sector_operators(sector_id,operator_id) VALUES('${B}','${id('6',2)}');
 UPDATE public.production_collection_events SET operator_name='Frozen operator',registration='FROZEN-REG' WHERE id='${id('8',2)}';
 UPDATE public.production_collection_events SET operator_id='${id('6',2)}' WHERE id='${id('8',3)}';
 UPDATE public.production_collection_events SET operator_id='${id('6',999)}' WHERE id='${id('8',5)}';
 UPDATE public.production_collection_events SET operator_id=NULL WHERE id='${id('8',6)}';`);
 const scopes=[[admin,A],[admin,B],[admin,null],[actorA,A],[actorA,null],[actorB,B],[multi,A],[multi,B],[null,null,'service_role'],[null,A,'service_role'],[null,null,'anon'],[actorA,B],[actorA,'bad-sector']];
 const scenarios=[
  [null,null,null,null,null,null,null,null,null],
  [id('1',1),null,null,null,null,null,null,null,'Corte LSM'],
  [null,null,null,null,null,null,null,null,' Corte LSM '],
  [id('1',2),null,null,null,null,null,null,null,'Corte CS'],
  [null,null,null,null,'approved',null,null,null,'Corte LSM'],
  [null,null,null,null,'blocked',null,null,null,'Corte LSM'],
  [null,null,null,null,'duplicated',null,null,null,'Corte CS'],
  [null,null,null,null,'approved_via_replacement',null,null,null,'Corte LSM'],
  [null,null,null,null,'',null,null,null,'Corte LSM'],
  [null,id('5',1),null,null,null,null,null,null,'Corte LSM'],
  [null,null,id('6',1),'Shift 1',null,null,null,null,'Corte LSM'],
  [null,null,null,null,null,id('3',1),null,null,'Corte LSM'],
  [null,null,null,null,null,null,'2026-10-14T11:00:01Z','2026-10-14T12:00:24Z','Corte LSM'],
  [null,null,null,null,null,null,'2026-10-14T12:00:01Z','2026-10-14T12:00:24Z','Corte LSM'],
  [null,null,null,null,null,null,'2026-10-15T00:00:00Z','2026-10-14T00:00:00Z','Corte LSM'],
  [id('1',1),null,null,null,null,null,null,null,'Corte CS'],
  [null,null,null,null,null,null,null,null,'Unknown'],
 ];
 const records=[];
 const snapshot=(await db.query('SELECT (SELECT count(*)::int FROM production_collection_events) events,(SELECT count(*)::int FROM production_stage_readings) readings')).rows;
 for(const optimized of [false,true]){
  await maintenance();await install(optimized);
  const results=[];
  for(const sc of scopes){
   await scope(...sc);
   for(const args of scenarios){
    const count=await call('count',args);
    const allArgs=[...args.slice(0,6),500,0,...args.slice(6)];
    const all=await call('history',allArgs);
    const page=await call('history',[...args.slice(0,6),3,1,...args.slice(6)]);
    results.push({scope:sc,args,count,all,page});
    if(Array.isArray(count)&&Array.isArray(all)&&Array.isArray(page)){
     eq(Number(Object.values(count[0])[0]),all.length);
     eq(page,all.slice(1,4));
     eq(new Set(all.map(x=>x.id)).size,all.length);
    }
   }
  }
  records.push(results);
 }
 eq(records[0],records[1]);
 const approvedScope=records[1].find(x=>x.scope[0]===actorA&&x.scope[1]===A&&x.args[0]===id('1',1)&&x.args[8]==='Corte LSM');
 assert.ok(Array.isArray(approvedScope.all),'normal actor history must execute successfully');
 checks++;
 eq(approvedScope.all.map(x=>x.client_event_id).sort(),[...Array.from({length:24},(_,n)=>n+1).filter(n=>n!==12&&n!==24).map(n=>'SYNTHETIC-'+n),'MISSING-JOINS','FOREIGN-JOINS','LEGACY-PIECE'].sort());
 const sharedOperator=approvedScope.all.find(x=>x.client_event_id==='SYNTHETIC-1');
 eq(sharedOperator.operator_name,'Operador compartilhado');eq(sharedOperator.registration,'COMMON-REG');
 const frozenOperator=approvedScope.all.find(x=>x.client_event_id==='SYNTHETIC-2');
 eq(frozenOperator.operator_name,'Frozen operator');eq(frozenOperator.registration,'FROZEN-REG');
 for(const code of ['SYNTHETIC-3','SYNTHETIC-6']){
  const row=approvedScope.all.find(x=>x.client_event_id===code);eq(row.operator_name,null);eq(row.registration,null);
 }
 const missingOperator=approvedScope.all.find(x=>x.client_event_id==='SYNTHETIC-5');
 eq(missingOperator.operator_name,'Operator snapshot');eq(missingOperator.registration,null);
 const legacy=approvedScope.all.find(x=>x.client_event_id==='LEGACY-PIECE');
 eq(legacy.piece_id,id('4',4));
 eq(legacy.lot_id,id('3',1));
 const absent=approvedScope.all.find(x=>x.client_event_id==='MISSING-JOINS');
 eq(absent.piece_name,null);
 eq(absent.route_steps,[]);
 const foreign=approvedScope.all.find(x=>x.client_event_id==='FOREIGN-JOINS');
 eq(foreign.piece_name,null);
 eq(foreign.pcp_batch_name,null);
 await maintenance();
 eq((await db.query('SELECT (SELECT count(*)::int FROM production_collection_events) events,(SELECT count(*)::int FROM production_stage_readings) readings')).rows,snapshot);
 for(const action of [`UPDATE profiles SET active=false WHERE id='${actorA}'`,`UPDATE profiles SET active=true WHERE id='${actorA}'; DELETE FROM sector_profiles WHERE profile_id='${actorA}'`]){
  await maintenance();await db.exec(action);
  const outcomes=[];
  for(const optimized of [false,true]){await maintenance();await install(optimized);await scope(actorA,A);outcomes.push(await call('count',[id('1',1),null,null,null,null,null,null,null,'Corte LSM']));}
  eq(outcomes[0],outcomes[1]);
  eq(outcomes[1].denied,'42501');
 }
 console.log(JSON.stringify({passed:true,checks,scenarioComparisons:scopes.length*scenarios.length,publicWrappersTested:true,scopedOwnedAndUnownedEquivalent:true,statusReplacementAndNullFiltersEquivalent:true,pagingAndCardinalityEquivalent:true,revocationEnforced:true,operatorSnapshotsForeignMissingNullEquivalent:true}));
}catch(error){console.error(JSON.stringify({passed:false,checks,message:error.message,code:error.code,detail:error.detail,where:error.where,query:error.query?.slice(-600),stack:error.code?undefined:error.stack}));process.exitCode=1;}
finally{await db.close();}
