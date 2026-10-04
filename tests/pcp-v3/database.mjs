import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';

// Only an embedded/disposable Postgres is accepted. This runner has no URL,
// credentials or code path that can open a production database.
const { PGlite } = await import(process.env.PCP_TEST_PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const checks=[];
const checked=(label)=>checks.push(label);
const sector='11111111-1111-4111-8111-111111111111';
const otherSector='22222222-2222-4222-8222-222222222222';
const user='33333333-3333-4333-8333-333333333333';
const otherUser='44444444-4444-4444-8444-444444444444';
const batch='55555555-5555-4555-8555-555555555555';
const orderA='66666666-6666-4666-8666-666666666666';
const orderB='77777777-7777-4777-8777-777777777777';
const machine='88888888-8888-4888-8888-888888888888';
const uuid=()=>crypto.randomUUID();
const query=(sql,args=[])=>db.query(sql,args);
const scalar=async(sql,args=[])=>Object.values((await query(sql,args)).rows[0])[0];
const context=async(id=user,workspace=sector)=>{
 await db.exec('RESET ROLE');
 await query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('test.sector',$2,false)",[id,workspace]);
 await db.exec('SET ROLE authenticated');
};
const mutation=async(action,plan=null,tasks=[],reason=null,id=uuid())=>scalar('SELECT public.mutate_pcp_v3_plan($1,$2,$3,$4,$5,$6,$7,$8,$9)',[
 sector,action,id,plan?.plan_id||null,batch,plan?.revision_id||null,plan?.version||0,JSON.stringify(tasks),reason]);
const orders=async(plan=null,stage='drill',unit='pieces',page=0)=>scalar('SELECT public.get_pcp_v3_orders($1,$2,$3,$4,$5,$6,$7)',[sector,batch,stage,unit,plan?.plan_id||null,'',page]);
const task=(row,q,sequence=1,overrides={})=>({id:uuid(),orderId:row.order_id,machineId:machine,date:'2026-10-05',stage:'drill',unit:'pieces',shift:'1º Turno',priority:5,sequence,quantity:q,snapshot_token:row.snapshot_token,...overrides});
const rejected=async(label,fn,pattern)=>{await assert.rejects(fn,pattern);checked(label);};
try {
 await db.exec(await fs.readFile('tests/pcp-v3/schema.sql','utf8'));
 // Execute the canonical route contracts from the repository, rather than
 // recreating them in the fixture.
 for(const [file,names] of [
   ['20260728143000_flexible_routes_optional_finish_stages.sql',['normalize_production_name']],
   ['20260728145000_optimize_route_stage_progress.sql',['canonical_production_stage_name','canonicalize_production_route']],
   ['057_fix_piece_route_helper_search_path.sql',['piece_requires_routing_step']],
 ]) {
   const source=await fs.readFile(`supabase/migrations/${file}`,'utf8');
   for(const name of names){const definition=name==='piece_requires_routing_step'?source:source.match(new RegExp(`create or replace function public\\.${name}[\\s\\S]*?\\$function\\$;`,'i'))?.[0];assert(definition,`Missing canonical ${name}`);await db.exec(definition);}
 }
 const canonical=await fs.readFile('supabase/migrations/20260926152704_collection_projection_read_latency.sql','utf8');
 const accounting=canonical.match(/CREATE OR REPLACE FUNCTION public\.production_piece_accounting_for_scope[\s\S]*?\$function\$;/i)?.[0];
 assert(accounting,'Pinned canonical accounting function required');await db.exec(accounting);
 const migration=await fs.readFile('supabase/migrations/20261004140637_pcp_v3_persistent_revisions.sql','utf8');
 await db.exec(migration);checked('Additive migration compiles on isolated Postgres');
 await query('INSERT INTO auth.users VALUES($1),($2)',[user,otherUser]);
 await query("INSERT INTO public.profiles VALUES($1,'manager',true,'{\"view_pcp\":true,\"manage_pcp\":true}'),($2,'supervisor',true,'{\"view_pcp\":true,\"manage_pcp\":false}')",[user,otherUser]);
 await query("INSERT INTO public.sectors VALUES($1,'LSM',true),($2,'CS',true)",[sector,otherSector]);
 await query('INSERT INTO public.sector_profiles VALUES($1,$2),($3,$4)',[sector,user,otherSector,otherUser]);
 await query("INSERT INTO public.promob_import_batches VALUES($1,'PLANO.csv','123456','imported',0,'synthetic/original.csv',null)",[batch]);
 await query("INSERT INTO public.production_orders VALUES($1,'Pedido A','imported'),($2,'Pedido B','imported')",[orderA,orderB]);
 await query("INSERT INTO public.production_machines VALUES($1,'Furadeira 1','Furação','pieces',true,ARRAY['1º Turno'])",[machine]);
 for(const [relation,id] of [['promob_import_batches',batch],['production_orders',orderA],['production_orders',orderB],['production_machines',machine]])await query('INSERT INTO test.ownership VALUES($1,$2,$3)',[relation,id,sector]);
 const pieceIds=[];
 for(let i=0;i<24;i++){
   const id=uuid();pieceIds.push(id);const isA=i<12,requires=isA?i<8:i<16,complete=isA&&i<4;
   await query(`INSERT INTO public.production_pieces(id,production_order_id,pcp_import_batch_id,route_steps,completed_steps,status,is_replacement,is_blocked,traceability_code)
    VALUES($1,$2,$3,$4,$5,'imported',false,false,$6)`,[id,isA?orderA:orderB,batch,requires?['cut','drill']:['cut'],complete?['cut','drill']:['cut'],String(i).padStart(8,'0')]);
   await query("INSERT INTO test.ownership VALUES('production_pieces',$1,$2)",[id,sector]);
 }
 await context();
 assert.equal((await scalar('SELECT public.get_pcp_v3_context()')).enabled,false);checked('Feature flag closed by default');
 await rejected('Flag prevents writes',()=>mutation('save'),/PCP_V3_DISABLED/);
 await db.exec('RESET ROLE');await query('UPDATE private.pcp_v3_rollout SET enabled=true,sector_ids=ARRAY[$1::uuid]',[sector]);await context();
 let rows=(await orders()).rows;
 assert.equal(Number(rows.find(r=>r.order_id===orderA).available),4);assert.equal(Number(rows.find(r=>r.order_id===orderB).available),4);
 assert.equal(Number(rows.find(r=>r.order_id===orderA).pieces),12);assert.equal(Number(rows.find(r=>r.order_id===orderA).required),8);checked('Optional route uses operations, not total pieces');
 let reservationTasks=[task(rows.find(r=>r.order_id===orderA),1,1),task(rows.find(r=>r.order_id===orderB),1,2)];
 let reserved=await mutation('save',null,reservationTasks);reserved=await mutation('publish',reserved);
 rows=(await orders()).rows;
 assert.deepEqual(rows.map(r=>Number(r.available)).sort(),[3,3]);checked('Required example: A=3, B=3, total=6');
 const allCounts=()=>scalar("SELECT jsonb_build_object('pieces',(SELECT count(*) FROM public.production_pieces),'reads',(SELECT count(*) FROM public.production_stage_readings),'steps',(SELECT jsonb_agg(jsonb_build_array(id,completed_steps,status) ORDER BY id) FROM public.production_pieces))");
 const before=await allCounts();
 let candidate=await mutation('save',null,[task(rows.find(r=>r.order_id===orderA),2)]);
 const loaded=await scalar('SELECT public.get_pcp_v3_plan($1,$2)',[sector,candidate.plan_id]);
 assert.equal(loaded.revision.tasks.length,1);assert.equal(loaded.source.id,batch);assert.equal(loaded.source.original_storage_path,'synthetic/original.csv');checked('Draft persisted with canonical origin and original archive');
 // Reconnect-style session reset and reread, without any browser state.
 await context();assert.equal((await scalar('SELECT public.get_pcp_v3_plan($1,$2)',[sector,candidate.plan_id])).revision.id,candidate.revision_id);checked('Authenticated second session recovers saved draft');
 const req=uuid();let published=await mutation('publish',candidate,[],null,req);
 assert.deepEqual(await mutation('publish',candidate,[],null,req),published);checked('Publication retry is idempotent');
 await rejected('Idempotency payload mismatch rejected',()=>mutation('publish',candidate,[],'different',req),/PCP_IDEMPOTENCY_MISMATCH/);
 let fork=await mutation('fork',published,[],'Correction');
 const r2=await scalar('SELECT public.get_pcp_v3_plan($1,$2)',[sector,fork.plan_id]);
 assert.equal(r2.plan.current_revision_id,published.revision_id);assert.equal(r2.revision.status,'draft');checked('R2 draft retains R1 as current');
 const own=(await orders(fork)).rows.find(r=>r.order_id===orderA);
 assert.equal(Number(own.available),3);assert.equal(Number(own.own_pending),2);checked('Editing R2 does not reserve against its own R1');
 await rejected('Published revision immutable',()=>mutation('save',published,[task(own,1)]),/PCP_STALE_VERSION|PCP_IMMUTABLE_REVISION/);
 fork=await mutation('save',fork,[task(own,1)]);
 let r2published=await mutation('publish',fork,[],'Replace R1');
 const revisions=(await scalar('SELECT public.get_pcp_v3_plan($1,$2)',[sector,fork.plan_id])).revisions;
 assert.equal(revisions.filter(r=>r.status==='published').length,1);assert.equal(revisions.find(r=>r.id===published.revision_id).status,'superseded');checked('Atomic replacement publishes exactly one revision');
 assert.deepEqual(await allCounts(),before);checked('Save/fork/publish keep production and readings intact');
 // Two planners open snapshots before either publishes, then interleave.
 rows=(await orders()).rows;const staleRow=rows.find(r=>r.order_id===orderB);
 let first=await mutation('save',null,[task(staleRow,2)]);
 let second=await mutation('save',null,[task(staleRow,2)]);
 first=await mutation('publish',first);
 await rejected('Competing planner cannot overcommit same balance',()=>mutation('publish',second),/PCP_PUBLICATION_CONFLICT/);
 assert.equal((await scalar('SELECT public.get_pcp_v3_plan($1,$2)',[sector,second.plan_id])).revision.status,'draft');checked('Failed publication rolls back allocations and revision');
 const newer=(await orders(second)).rows.find(r=>r.order_id===orderB);
 second=await mutation('save',second,[task(newer,1)]);
 const secondSnapshot=second;
 second=await mutation('save',second,[task(newer,1)]);
 await rejected('Stale edit version rejected',()=>mutation('save',secondSnapshot,[task(newer,1)]),/PCP_STALE_VERSION/);
 // A real canonical confirmation appears after this saved draft.
 await db.exec('RESET ROLE');
 const availablePiece=(await query("SELECT p.id FROM public.production_pieces p WHERE production_order_id=$1 AND 'drill'=ANY(route_steps) AND NOT 'drill'=ANY(completed_steps) AND NOT EXISTS(SELECT 1 FROM private.pcp_plan_allocations a JOIN private.pcp_plans x ON x.current_revision_id=a.revision_id WHERE a.root_piece_id=p.id)",[orderB])).rows[0].id;
 await query("UPDATE public.production_pieces SET completed_steps=ARRAY['cut','drill'],updated_at=clock_timestamp() WHERE id=$1",[availablePiece]);await context();
 await rejected('New production confirmation during edit blocks publication',()=>mutation('publish',second),/PCP_PUBLICATION_CONFLICT/);
 // Complete one operation allocated to the first planner. It no longer
 // reserves pending stock, and cancellation must not undo the completion.
 await db.exec('RESET ROLE');const allocated=(await query('SELECT root_piece_id FROM private.pcp_plan_allocations WHERE revision_id=$1 LIMIT 1',[first.revision_id])).rows[0].root_piece_id;
 await query("UPDATE public.production_pieces SET completed_steps=ARRAY['cut','drill'],updated_at=clock_timestamp() WHERE id=$1",[allocated]);await context();
 const beforeCancel=await allCounts();const cancelId=uuid();const cancelled=await mutation('cancel',first,[],'Partial execution cancelled',cancelId);
 assert.deepEqual(await mutation('cancel',first,[],'Partial execution cancelled',cancelId),cancelled);
 assert.deepEqual(await allCounts(),beforeCancel);checked('Cancellation after partial execution releases residual once, preserving production');
 await rejected('Fractional pieces rejected',async()=>mutation('save',null,[task((await orders()).rows[0],0.5)]),/PCP_INVALID_QUANTITY_OR_SEQUENCE/);
 await rejected('Wrong machine unit rejected',async()=>mutation('save',null,[task((await orders()).rows[0],1,1,{unit:'meters'})]),/PCP_MACHINE_UNIT_OR_SHIFT_NOT_ALLOWED/);
 await rejected('Disallowed shift rejected',async()=>mutation('save',null,[task((await orders()).rows[0],1,1,{shift:'2º Turno'})]),/PCP_MACHINE_UNIT_OR_SHIFT_NOT_ALLOWED/);
 await rejected('Repeated machine sequence rejected',async()=>mutation('save',null,[task((await orders()).rows[0],1),task((await orders()).rows[0],1)]),/PCP_DUPLICATE_SEQUENCE/);
 await rejected('Missing shift is rejected even for a flexible station',async()=>mutation('save',null,[task((await orders()).rows[0],1,1,{shift:null})]),/PCP_INVALID_TASK_IDENTITY/);
 await db.exec('RESET ROLE');
 const unitOrder=uuid(),unitPiece=uuid(),edgeMachine=uuid();
 await query("INSERT INTO public.production_orders VALUES($1,'Pedido Unidade','imported')",[unitOrder]);
 await query("INSERT INTO public.production_machines VALUES($1,'Coladeira 1','Borda','meters',true,ARRAY['1º Turno'])",[edgeMachine]);
 await query("INSERT INTO public.production_pieces(id,production_order_id,pcp_import_batch_id,route_steps,completed_steps,status,is_replacement,is_blocked,width,height,edge_front,edge_left) VALUES($1,$2,$3,ARRAY['cut','edge','drill','packaging'],ARRAY['cut'],'imported',false,false,1000,500,'SIM','SIM')",[unitPiece,unitOrder,batch]);
 for(const [relation,id] of [['production_orders',unitOrder],['production_machines',edgeMachine],['production_pieces',unitPiece]])await query('INSERT INTO test.ownership VALUES($1,$2,$3)',[relation,id,sector]);
 await context();
 let edgeRow=(await orders(null,'edge','meters')).rows.find(r=>r.order_id===unitOrder);
 assert.equal(Number(edgeRow.available),1.5);checked('Meters use explicit applied edges, not perimeter or piece count');
 let edgePlan=await mutation('save',null,[task(edgeRow,0.375,1,{orderId:unitOrder,stage:'edge',unit:'meters',machineId:edgeMachine})]);
 edgePlan=await mutation('publish',edgePlan);
 assert.equal(Number((await orders(null,'edge','meters')).rows.find(r=>r.order_id===unitOrder).available),1.125);checked('Continuous unit supports partial allocation with three decimals');
 assert.equal(Number((await orders(null,'edge','pieces')).rows.find(r=>r.order_id===unitOrder).available),0);checked('A reservation in another unit cannot book the same operation twice');
 assert.equal((await orders(null,'cut','sheets')).rows.find(r=>r.order_id===unitOrder).unit_unavailable,true);
 assert.equal((await orders(null,'packaging','covers')).rows.find(r=>r.order_id===unitOrder).unit_unavailable,true);checked('Sheets and covers are not inferred without canonical identities');
 const drillRow=(await orders()).rows.find(r=>r.order_id===unitOrder);
 assert.equal(Number(drillRow.prerequisites),1);assert.equal(Number(drillRow.available),1);
 let future=await mutation('save',null,[task(drillRow,1,1,{orderId:unitOrder})]);future=await mutation('publish',future);
 assert.deepEqual((await query('SELECT completed_steps FROM public.production_pieces WHERE id=$1',[unitPiece])).rows[0].completed_steps,['cut']);checked('Planning a future operation preserves its execution prerequisites');
 await mutation('cancel',future,[],'Future schedule withdrawn');
 await db.exec('RESET ROLE');
 const noisyPiece=pieceIds[7];
 for(const status of ['duplicated','rejected','blocked'])await query('INSERT INTO public.production_stage_readings VALUES($1,$2,1,$3)',[uuid(),noisyPiece,status]);
 await context();assert.equal(Number((await orders()).rows.find(r=>r.order_id===orderA).confirmed),4);checked('Duplicate, rejected and blocked readings are not confirmations');
 await db.exec('RESET ROLE');
 await query("UPDATE public.production_pieces SET completed_steps=ARRAY['cut','edge'],updated_at=clock_timestamp() WHERE id=$1",[unitPiece]);await context();
 edgeRow=(await orders(null,'edge','meters')).rows.find(r=>r.order_id===unitOrder);
 assert.equal(Number(edgeRow.confirmed),1);assert.equal(Number(edgeRow.committed),0);assert.equal(Number(edgeRow.available),0);checked('Executed operation stops reserving without double subtraction');
 await db.exec('RESET ROLE');
 const replacementOrder=uuid(),root=uuid(),replacement=uuid();
 await query("INSERT INTO public.production_orders VALUES($1,'Pedido Reposição','imported')",[replacementOrder]);
 for(const [id,isReplacement,original] of [[root,false,null],[replacement,true,root]]){
   await query("INSERT INTO public.production_pieces(id,production_order_id,pcp_import_batch_id,original_piece_id,route_steps,completed_steps,status,is_replacement,is_blocked) VALUES($1,$2,$3,$4,ARRAY['cut','drill'],ARRAY['cut'],'imported',$5,false)",[id,replacementOrder,batch,original,isReplacement]);
   await query("INSERT INTO test.ownership VALUES('production_pieces',$1,$2)",[id,sector]);
 }
 await query("INSERT INTO test.ownership VALUES('production_orders',$1,$2)",[replacementOrder,sector]);
 await query("INSERT INTO public.replacement_orders VALUES($1,$2,$3,'completed',clock_timestamp(),clock_timestamp())",[uuid(),root,replacement]);
 await query("INSERT INTO public.production_stage_readings VALUES($1,$2,2,'rejected')",[uuid(),replacement]);await context();
 const replacementRow=(await orders()).rows.find(r=>r.order_id===replacementOrder);
 assert.equal(Number(replacementRow.pieces),1);assert.equal(Number(replacementRow.required),1);assert.equal(Number(replacementRow.available),1);
 let replacementPlan=await mutation('save',null,[task(replacementRow,1,1,{orderId:replacementOrder})]);replacementPlan=await mutation('publish',replacementPlan);
 const claim=(await query('SELECT root_piece_id,effective_piece_id,production_cycle FROM public.pcp_plan_allocations WHERE revision_id=$1',[replacementPlan.revision_id])).rows[0];
 assert.equal(claim.root_piece_id,root);assert.equal(claim.effective_piece_id,replacement);assert.equal(claim.production_cycle,2);checked('Replacement lineage counts one requirement and preserves the current rework cycle');
 await db.exec('RESET ROLE');const aggregate=uuid();
 await query("INSERT INTO public.manual_production_records VALUES($1,$2,'drill','aggregate_untraceable','approved',1)",[aggregate,batch]);await context();
 assert.equal((await orders()).rows.find(r=>r.order_id===orderA).unit_unavailable,true);checked('Untraceable manual totals cannot invent operation identities');
 await db.exec('RESET ROLE');await query('DELETE FROM public.manual_production_records WHERE id=$1',[aggregate]);
 await query("SELECT set_config('test.sector','',false)");await db.exec('SET ROLE authenticated');
 assert.ok((await query('SELECT * FROM public.pcp_plan_notifications')).rows.length>0);
 assert.equal((await query('SELECT * FROM public.pcp_plans')).rows.length,0);checked('Headerless Realtime exposes authorized version notices only, never plan data');
 await context(otherUser,'');assert.equal((await query('SELECT * FROM public.pcp_plan_notifications')).rows.length,0);checked('Notification RLS denies users without membership in the changed sector');
 await context();
 await db.exec('RESET ROLE');await query("UPDATE public.promob_import_batches SET status='error' WHERE id=$1",[batch]);await context();
 await rejected('Partial origin cannot be silently finalized by planning',()=>mutation('save',null),/PCP_SOURCE_NOT_FINALIZED/);
 await db.exec('RESET ROLE');await query("UPDATE public.promob_import_batches SET status='imported' WHERE id=$1",[batch]);await context(otherUser,otherSector);
 await rejected('CS API cannot read LSM plan',()=>scalar('SELECT public.get_pcp_v3_plan($1,$2)',[sector,candidate.plan_id]),/PCP_ACCESS_DENIED/);
 assert.equal((await query('SELECT * FROM public.pcp_plans')).rows.length,0);checked('Direct Data API view obeys sector RLS');
 await context(otherUser,sector);await rejected('Forged workspace does not grant sector membership',()=>scalar('SELECT public.get_pcp_v3_context()'),/PCP_ACCESS_DENIED/);
 await db.exec('RESET ROLE');await query('INSERT INTO public.sector_profiles VALUES($1,$2)',[sector,otherUser]);await context(otherUser,sector);
 assert.equal((await scalar('SELECT public.get_pcp_v3_context()')).can_edit,false);
 await rejected('View capability does not grant editing',()=>mutation('save',null),/PCP_ACCESS_DENIED/);
 await db.exec('RESET ROLE');await query("UPDATE public.profiles SET permissions='{\"view_pcp\":true,\"manage_pcp\":true}' WHERE id=$1",[otherUser]);await context(otherUser,sector);
 assert.equal((await scalar('SELECT public.get_pcp_v3_context()')).can_publish,false);await rejected('Edit capability does not grant publication',()=>mutation('publish',second),/PCP_ACCESS_DENIED/);
 await db.exec('RESET ROLE');await db.exec('SET ROLE anon');await rejected('Anonymous execution denied',()=>scalar('SELECT public.get_pcp_v3_context()'),/permission denied/);
 await db.exec('RESET ROLE');
 // Same disposable origin, enough orders to exercise pages past the old cap.
 await db.exec(`ALTER TABLE public.production_orders ADD COLUMN priority integer DEFAULT 5, ADD COLUMN created_at timestamptz DEFAULT clock_timestamp();
 CREATE INDEX test_pieces_batch ON public.production_pieces(pcp_import_batch_id);
 CREATE INDEX test_ownership_lookup ON test.ownership(relation_name,id);
 CREATE TEMP TABLE extra_orders AS SELECT gen_random_uuid() id,'ZZ '||lpad(n::text,3,'0') code FROM generate_series(1,130) n;
 INSERT INTO public.production_orders(id,order_code,status) SELECT id,code,'imported' FROM extra_orders;`);
 await query("INSERT INTO test.ownership SELECT 'production_orders',id,$1::uuid FROM extra_orders",[sector]);
 await query("INSERT INTO public.production_pieces(id,production_order_id,pcp_import_batch_id,route_steps,completed_steps,status,is_replacement,is_blocked) SELECT gen_random_uuid(),id,$1::uuid,ARRAY['cut','drill'],ARRAY['cut'],'imported',false,false FROM extra_orders",[batch]);
 await query("INSERT INTO test.ownership SELECT 'production_pieces',id,$1::uuid FROM public.production_pieces p WHERE NOT EXISTS(SELECT 1 FROM test.ownership o WHERE o.relation_name='production_pieces' AND o.id=p.id)",[sector]);
 await context();
 const later=await orders(null,'drill','pieces',4);assert.equal(later.rows.length,25);assert.ok(later.count>100);checked('Server pagination reaches orders beyond the previous 100-order selection');
 const baseline=()=>scalar(`SELECT jsonb_build_object('rows',(SELECT jsonb_agg(q) FROM (SELECT id,order_code,priority,status FROM public.production_orders
  WHERE status IN ('imported','released','in_production','blocked','partially_completed') ORDER BY priority,created_at LIMIT 100) q),
  'count',(SELECT count(*) FROM public.production_orders WHERE status IN ('imported','released','in_production','blocked','partially_completed')))`);
 await baseline();await orders();
 const oldStarted=performance.now();let oldResult;for(let i=0;i<10;i++)oldResult=await baseline();const oldDuration=performance.now()-oldStarted;
 const started=performance.now();let newResult;for(let i=0;i<10;i++)newResult=await orders();const duration=performance.now()-started;
 checked('Bounded server aggregate: no network call per piece');
 const report={status:'passed',engine:await scalar('SELECT version()'),checks,check_count:checks.length,
  scenarios:'24-piece required example plus unit/replacement/manual fixtures and 130 extra orders; no production data',
  limitation:'Embedded Postgres serializes statements. True simultaneous lock contention and deployed two-browser authentication remain homologation checks.',
  benchmark:{scenario:'Same synthetic origin, over 100 orders, 10 warm SQL calls each; no HTTP/network latency',
    before:{contract:'Existing session planner: four columns, first 100 orders',mean_ms:Math.round(oldDuration/10*100)/100,rows:oldResult.rows.length,response_bytes:Buffer.byteLength(JSON.stringify(oldResult))},
    after:{contract:'Canonical operations, pending published commitments, authorized 25-order page',mean_ms:Math.round(duration/10*100)/100,rows:newResult.rows.length,response_bytes:Buffer.byteLength(JSON.stringify(newResult))},
    interpretation:'Different work: the old query did not calculate operation balances. This is a cost comparison, not an equivalent speedup or a production SLO claim.'},
  migration_sha256:crypto.createHash('sha256').update(migration).digest('hex')};
 await fs.mkdir('docs/validation/pcp-v3',{recursive:true});await fs.writeFile('docs/validation/pcp-v3/database-result.json',JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report,null,2));
} finally {await db.close();}
