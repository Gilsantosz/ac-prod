import test from 'node:test';
import assert from 'node:assert/strict';
import {createScopedReadExecutor} from './leoflow-scoped-read-executor.mjs';
import {arrivalSchedule} from './leoflow-load-core.mjs';
const initial={name:'initial',steps:[{path:'/rest/v1/rpc/get_order_consultation_initial_v2'}]},page={name:'page',steps:[{path:'/rest/v1/rpc/list_order_consultation_pieces_v2',body:{p_after:null}}]},poll={name:'poll',steps:[{path:'/rest/v1/rpc/get_order_consultation_revision_v2'}]};
const session=()=>({subject:'actor',session:Math.random().toString(),sectorId:'sector'}),resource={kind:'general_lot',id:'batch'};
const ok=(revision='r1')=>({success:true,context:{revision},requests:1,requestBytes:10,responseBytes:20,http429:0,operations:[{success:true}]});
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const clock=()=>{
  let time=0,sequence=0;const timers=new Map();
  return {now:()=>time,setTimer:(callback,delay)=>{timers.set(++sequence,{callback,due:time+delay});return sequence;},clearTimer:id=>timers.delete(id),
    advance:next=>{time=next;for(const [id,timer] of timers)if(timer.due<=time){timers.delete(id);timer.callback();}}};
};
test('independent session/resource caches always open once before using a revision',async()=>{
  const calls=[],one=session(),two=session();const run=createScopedReadExecutor({openingPlan:initial,execute:async(plan,options)=>{calls.push({name:plan.name,revision:options.context.revision});assert.equal(Number.isInteger(options.timeoutMs),true);return ok();}});
  await run({session:one,resource,plan:page});await run({session:one,resource,plan:page});await run({session:two,resource,plan:page});await run({session:one,resource:{...resource,id:'another'},plan:page});
  assert.deepEqual(calls.map(c=>c.name),['initial','page','initial','initial']);assert.equal(calls[1].revision,'r1');assert.equal(calls[2].revision,undefined);
});
test('40001 permits one coherent reset and retry while preserving every failed attempt and wait',async()=>{
  const one=session(),calls=[];let stale=true;const run=createScopedReadExecutor({openingPlan:initial,execute:async(plan)=>{calls.push(plan.name);if(plan===page&&stale){stale=false;return{...ok(),success:false,revisionChanged:true,serverCode:'40001',code:'http_409',operations:[{success:false,code:'http_409'}]};}return ok(plan===initial?'fresh':'fresh');}});
  await run({session:one,resource,plan:initial,forceOpening:true});const result=await run({session:one,resource,plan:page});
  assert.deepEqual(calls,['initial','page','initial','page']);assert.equal(result.success,true);assert.equal(result.requests,3);assert.equal(result.transientRevisionErrors,1);assert.equal(result.controlledResnapshots,1);assert.equal(result.retries,1);assert.equal(result.operations[0].success,false);assert.equal(result.code,'recovered_revision_change');
});
test('a second revision conflict fails without an unbounded reset loop',async()=>{
  const one=session(),calls=[];const run=createScopedReadExecutor({openingPlan:initial,execute:async(plan)=>{calls.push(plan.name);return plan===page?{...ok(),success:false,revisionChanged:true,code:'http_409'}:ok();}});
  await run({session:one,resource,plan:initial});const result=await run({session:one,resource,plan:page});assert.deepEqual(calls,['initial','page','initial','page']);assert.equal(result.success,false);assert.equal(result.controlledResnapshots,1);assert.equal(result.transientRevisionErrors,2);
});
test('changed background revision reloads the initial DTO rather than assigning a token to stale data',async()=>{
  const one=session(),calls=[];const run=createScopedReadExecutor({openingPlan:initial,execute:async(plan,options)=>{calls.push({name:plan.name,revision:options.context.revision});return ok(plan===poll?'changed':calls.length===1?'r1':'changed');}});
  await run({session:one,resource,plan:initial});const result=await run({session:one,resource,plan:poll,revisionPoll:true});await run({session:one,resource,plan:page});
  assert.deepEqual(calls.map(c=>c.name),['initial','poll','initial','page']);assert.equal(calls[2].revision,undefined);assert.equal(calls[3].revision,'changed');assert.equal(result.controlledResnapshots,1);assert.equal(result.action,'poll:resnapshot');
});

test('slow initial is shared by human arrivals while pre-summary polls are explicitly gated',async()=>{
  const timer=clock(),pending=deferred(),one=session(),calls=[];
  const run=createScopedReadExecutor({openingPlan:initial,...timer,timeoutMs:8000,execute:async plan=>{calls.push(plan.name);return plan===initial?pending.promise:ok();}});
  const opening=run({session:one,resource,plan:initial,forceOpening:true,offeredAtMs:0,context:{actorSlot:0}});
  timer.advance(4000);const gated=await run({session:one,resource,plan:poll,revisionPoll:true,offeredAtMs:4000});
  assert.equal(gated.gated,true);assert.equal(gated.success,null);assert.equal(gated.requests,0);assert.equal(gated.code,'revision_poll_gated');
  timer.advance(5000);const human=run({session:one,resource,plan:page,offeredAtMs:5000});
  assert.deepEqual(calls,['initial']);timer.advance(6000);pending.resolve(ok());
  const [first,second]=await Promise.all([opening,human]);
  assert.equal(first.success,true);assert.equal(second.success,true);assert.equal(first.requests,1);assert.equal(second.requests,0);
  assert.equal(second.sharedInitial,true);assert.equal(second.sharedInitialWaitMs,1000);
  timer.advance(8000);const healthy=await run({session:one,resource,plan:poll,revisionPoll:true,offeredAtMs:8000});
  assert.equal(healthy.requests,1);assert.deepEqual(calls,['initial','poll']);
  const telemetry=run.telemetry({startedAt:0,finishedAt:8000})[0];
  assert.equal(telemetry.initial_without_revision_ms,6000);assert.equal(telemetry.initial_ready_after_ms,6000);
  assert.equal(telemetry.gated_polls,1);assert.equal(telemetry.eligible_polls_after_ready,1);
});

test('singleflight uses actual subject/session/sector/resource identity and never another principal',async()=>{
  const pending=[],calls=[],one=session(),two=session();
  const run=createScopedReadExecutor({openingPlan:initial,execute:async(plan,options)=>{const d=deferred();pending.push(d);calls.push(options.context.resource.id);return d.promise;}});
  const a=run({session:one,resource,plan:page});
  const clone=run({session:{...one},resource,plan:page});
  const foreign=run({session:two,resource,plan:page});
  const sector=run({session:{...one,sectorId:'other-sector'},resource,plan:page});
  const target=run({session:one,resource:{...resource,id:'other'},plan:page});
  assert.equal(calls.length,4);pending.forEach((d,index)=>d.resolve(ok('revision-'+index)));
  const result=await Promise.all([a,clone,foreign,sector,target]);
  assert.equal(result[1].context.revision,result[0].context.revision);assert.equal(result[1].requests,0);
  assert.notEqual(result[2].context.revision,result[0].context.revision);
  assert.equal(result.reduce((n,r)=>n+r.requests,0),4);
});

test('an old forbidden response cannot erase a newer coherent revision',async()=>{
  const one=session(),late=deferred(),calls=[];let initials=0,pages=0;
  const run=createScopedReadExecutor({openingPlan:initial,execute:async(plan,options)=>{
    calls.push({name:plan.name,revision:options.context.revision});
    if(plan===initial)return ok(++initials===1?'r1':'r2');
    if(plan===poll)return ok('r2');
    return ++pages===1?late.promise:ok('r2');
  }});
  await run({session:one,resource,plan:initial});const old=run({session:one,resource,plan:page});
  const refreshed=await run({session:one,resource,plan:poll,revisionPoll:true});assert.equal(refreshed.success,true);
  late.resolve({...ok(),success:false,serverCode:'42501',code:'http_403',operations:[{success:false,code:'http_403'}]});
  assert.equal((await old).success,false);await run({session:one,resource,plan:page});
  assert.deepEqual(calls.map(c=>c.name),['initial','page','poll','initial','page']);assert.equal(calls.at(-1).revision,'r2');
});

test('ordinary network errors preserve the confirmed summary and remain raw failures',async()=>{
  const one=session(),calls=[];let pages=0;
  const run=createScopedReadExecutor({openingPlan:initial,execute:async plan=>{calls.push(plan.name);return plan===page&&++pages===1?{...ok(),success:false,code:'http_500',operations:[{success:false,code:'http_500'}]}:ok();}});
  await run({session:one,resource,plan:initial});const failed=await run({session:one,resource,plan:page});
  assert.equal(failed.success,false);assert.equal(failed.requests,1);assert.equal(failed.operations[0].code,'http_500');
  await run({session:one,resource,plan:page});assert.deepEqual(calls,['initial','page','page']);
});

test('shared wait has its own original eight-second deadline and does not cancel another arrival',async()=>{
  const timer=clock(),pending=deferred(),one=session();let calls=0;
  const run=createScopedReadExecutor({openingPlan:initial,...timer,timeoutMs:8000,execute:async()=>{calls++;return pending.promise;}});
  timer.advance(5000);const owner=run({session:one,resource,plan:initial,offeredAtMs:5000});
  timer.advance(6000);const olderArrival=run({session:one,resource,plan:page,offeredAtMs:0});
  timer.advance(8000);const timedOut=await olderArrival;
  assert.equal(timedOut.success,false);assert.equal(timedOut.code,'timeout');assert.equal(timedOut.requests,0);
  assert.equal(timedOut.sharedInitialWaitMs,2000);assert.equal(calls,1);
  timer.advance(9000);pending.resolve(ok());assert.equal((await owner).success,true);
});

test('generator delay reduces the HTTP budget and a late success cannot seed the revision',async()=>{
  const timer=clock(),one=session(),budgets=[];let calls=0;
  const run=createScopedReadExecutor({openingPlan:initial,...timer,timeoutMs:8000,execute:async(plan,options)=>{
    budgets.push(options.timeoutMs);calls++;if(calls===1)timer.advance(8001);return ok(calls===1?'late':'current');
  }});
  timer.advance(5000);const late=await run({session:one,resource,plan:initial,offeredAtMs:0});
  assert.equal(budgets[0],3000);assert.equal(late.success,false);assert.equal(late.code,'timeout');assert.equal(late.requests,1);
  assert.equal(late.operations.length,1);assert.equal(run.telemetry()[0].initial_revision_ready,false);
  await run({session:one,resource,plan:page,offeredAtMs:8001});assert.equal(calls,2);
});

test('concurrent revision conflicts share one reset and retain every raw failed HTTP attempt',async()=>{
  const one=session(),reset=deferred();let initials=0,pages=0;
  const run=createScopedReadExecutor({openingPlan:initial,execute:async plan=>{
    if(plan===initial)return ++initials===1?ok('r1'):reset.promise;
    return ++pages<=2?{...ok('r1'),success:false,revisionChanged:true,code:'http_409',operations:[{success:false,code:'http_409'}]}:ok('r2');
  }});
  await run({session:one,resource,plan:initial});
  const a=run({session:one,resource,plan:page}),b=run({session:one,resource,plan:page});
  await Promise.resolve();await Promise.resolve();assert.equal(initials,2);reset.resolve(ok('r2'));
  const results=await Promise.all([a,b]);assert.equal(results.every(r=>r.success),true);assert.equal(initials,2);
  assert.equal(results.reduce((n,r)=>n+r.requests,0),5);
  assert.equal(results.flatMap(r=>r.operations).filter(o=>o.code==='http_409').length,2);
});

test('healthy100-reader traffic keeps every human action and every scheduled4.0–4.2second poll',async()=>{
  const timer=clock(),sessions=Array.from({length:100},session),calls=[];
  const run=createScopedReadExecutor({openingPlan:initial,...timer,execute:async plan=>{calls.push(plan.name);return ok();}});
  const schedule=arrivalSchedule({sessions:100,durationMs:60000,periodMs:5000,burst:true,revisionPollMs:4000,revisionPollJitterMs:200});
  const outcomes=[];for(const event of schedule){timer.advance(event.dueMs);outcomes.push(await run({session:sessions[event.slot],resource,plan:event.kind==='revision'?poll:page,forceOpening:event.phase==='burst',revisionPoll:event.kind==='revision',offeredAtMs:event.dueMs,context:{actorSlot:event.slot}}));}
  assert.equal(schedule.filter(e=>e.kind==='read').length,1200);
  assert.equal(outcomes.every(r=>r.success===true),true);assert.equal(outcomes.some(r=>r.gated),false);
  assert.equal(calls.filter(c=>c==='initial').length,100);
  assert.equal(calls.filter(c=>c==='poll').length,schedule.filter(e=>e.kind==='revision').length);
  assert.equal(outcomes.reduce((n,r)=>n+r.requests,0),schedule.length);
  assert.equal(run.telemetry().every(s=>s.eligible_polls_after_ready>0),true);
});
