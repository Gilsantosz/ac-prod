import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { makeSyntheticFiles } from './leoflow-synthetic-files.mjs';
import { prepareAuthFixture,assertCapacityFixtureTarget,CAPACITY_PROJECT_REF } from './leoflow-capacity-auth-fixture.mjs';
import { durablePcpPlan,durableCsvPlan } from './leoflow-durable-plans.mjs';
import { executePlan,validatePlan } from './leoflow-load-core.mjs';

test('synthetic 20k preserves source quantities, leading zeros, long codes, equivalent specifications and 2MiB CSV limit',()=>{
  const data=makeSyntheticFiles({runTag:'cap100-test',volume:20000});
  assert.equal(data.normalized.length,20000);assert.equal(data.normalized[0].physicalBarcode.length,27);assert.equal(data.normalized[0].physicalBarcode[0],'0');
  assert.ok(data.csvs.all_missing.bytes.length<=2*1024*1024);assert.equal(data.csvs.all_missing.expected.declared_missing_quantity,20000);
  assert.equal(data.csvs.equivalent_quantity.expected.declared_missing_quantity,3);assert.equal(data.csvs.equivalent_quantity.expected.source_rows,1);
  assert.equal(new Set(data.normalized.slice(0,10).map(row=>JSON.stringify([row.pieceName,row.material,row.color,row.width,row.height,row.thickness,row.route,row.machiningSideA,row.machiningSideB,row.imageFileName]))).size,1);
  assert.equal(data.csvs.zero_missing.expected.requires_explicit_official_declaration,true);
  assert.equal(data.csvs.unmatched_source.expected.can_apply,false);assert.equal(data.oracle.shipping_inferred,0);assert.equal(data.oracle.operator_production_entries_delta,0);
  assert.notEqual(makeSyntheticFiles({runTag:'cap100-test',volume:1000,version:1}).generalLotCode,makeSyntheticFiles({runTag:'cap100-test',volume:1000,version:2}).generalLotCode);
});
test('the factory PCP limit has exactly3500 independent physical pieces and distinct next-file identities',()=>{
  const first=makeSyntheticFiles({runTag:'factory-go100',volume:3500,version:1});
  const next=makeSyntheticFiles({runTag:'factory-go100',volume:3500,version:2});
  assert.equal(first.normalized.length,3500);
  assert.equal(first.normalized.reduce((sum,row)=>sum+row.quantity,0),3500);
  const identities=new Set(first.normalized.map(row=>row.physicalBarcode));
  assert.equal(identities.size,3500);
  assert.equal(next.normalized.some(row=>identities.has(row.physicalBarcode)),false);
  assert.notDeepEqual(first.pcp,next.pcp);
  assert.equal(first.csvs.few_missing.expected.declared_missing_quantity,35);
  assert.equal(first.csvs.all_missing.expected.declared_missing_quantity,3500);
  assert.equal(first.csvs.zero_missing.expected.requires_explicit_official_declaration,true);
  assert.ok(first.csvs.all_missing.bytes.length<=2*1024*1024);
  assert.equal(first.oracle.operator_production_entries_delta,0);
});
test('Auth fixture preparation has a hard staging target, additive guard and no plaintext password in SQL',async()=>{
  assert.throws(()=>assertCapacityFixtureTarget('uozuzdfvnufsjsonswag'));
  const root=await mkdtemp('/private/tmp/leoflow-auth-fixture-unit-'),directory=join(root,'private');
  try{
    await prepareAuthFixture({projectRef:CAPACITY_PROJECT_REF,runTag:'unit-auth-canary',count:2,directory,hasher:async()=>'$2b$10$'+'a'.repeat(53)});
    const accounts=JSON.parse(await readFile(join(directory,'accounts.private.json'),'utf8')),sql=await readFile(join(directory,'seed-auth.private.sql'),'utf8');
    for(const account of Object.values(accounts))assert.equal(sql.includes(account.password),false);
    assert.ok(sql.includes('CAPACITY_FIXTURE_GUARD_MISMATCH'));assert.ok(sql.includes("'view_order_consultation',true"));
    assert.equal(/UPDATE auth\.users|DELETE FROM auth\.|TRUNCATE|DROP TABLE/i.test(sql),false);
  }finally{await rm(root,{recursive:true,force:true});}
});
test('durable plans bind real RPCs and stage every normalized part before one durable acceptance',async()=>{
  validatePlan(durablePcpPlan());validatePlan(durableCsvPlan());
  const calls=[];const session={sectorId:'10000000-0000-4000-8000-000000000001',accessToken:'fixture-only',refresh:async()=>{}};
  const result=await executePlan({name:'upload-parts',steps:[{path:'/rest/v1/rpc/begin_pcp_file_job_v1',body:{},expect:{status:200},capture:{jobId:'job_id'}},
    {forEach:{$value:'resource.rowsParts'},as:'part',steps:[{name:'stage-part',path:'/rest/v1/rpc/stage_pcp_file_job_part_v1',body:{p_job_id:{$value:'jobId'},p_part:{$value:'part.part'},p_rows:{$value:'part.rows'}},transferPart:true,expect:{status:200}}]},
    {path:'/rest/v1/rpc/accept_pcp_file_job_v1',body:{p_job_id:{$value:'jobId'}},receipt:true,expect:{status:200}}]},
  {origin:'http://localhost:54321',key:'fixture-key',session,context:{resource:{rowsParts:[{part:0,rows:[{row_number:1}]},{part:1,rows:[{row_number:2}]}]}},fetcher:async(url,options)=>{calls.push({path:new URL(url).pathname,body:JSON.parse(options.body)});return new Response(JSON.stringify({job_id:'same-job',durable:true}),{status:200});}});
  assert.equal(result.success,true);assert.equal(calls.length,4);assert.equal(calls[1].body.p_part,0);assert.equal(calls[2].body.p_part,1);assert.equal(calls[3].body.p_job_id,'same-job');assert.ok(result.receiptMs>=0);
});
