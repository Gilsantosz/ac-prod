import test from 'node:test';
import assert from 'node:assert/strict';
import {createScopedReadExecutor} from './leoflow-scoped-read-executor.mjs';
const initial={name:'initial',steps:[{path:'/rest/v1/rpc/get_order_consultation_initial_v2'}]},page={name:'page',steps:[{path:'/rest/v1/rpc/list_order_consultation_pieces_v2',body:{p_after:null}}]},poll={name:'poll',steps:[{path:'/rest/v1/rpc/get_order_consultation_revision_v2'}]};
const session=()=>({subject:'actor',session:Math.random().toString(),sectorId:'sector'}),resource={kind:'general_lot',id:'batch'};
const ok=(revision='r1')=>({success:true,context:{revision},requests:1,requestBytes:10,responseBytes:20,http429:0,operations:[{success:true}]});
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
