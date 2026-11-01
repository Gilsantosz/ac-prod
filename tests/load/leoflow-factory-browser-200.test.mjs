import test from 'node:test';
import assert from 'node:assert/strict';
import {fixtureTemplate} from './leoflow-fixture-template.mjs';
import {factoryArrivalPcpPlan} from './leoflow-factory-arrival-controller.mjs';
import {durableCsvPlan} from './leoflow-durable-plans.mjs';
import {assertBrowser200Binding,PROFILE} from './leoflow-factory-browser-200.mjs';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function inputs(){
 const source='a'.repeat(40),manifest=fixtureTemplate();
 Object.assign(manifest,{bindingRequired:false,fixtureId:'cap200-unit-main',schemaSha:source,executedSourceSha:source,originalArchiveMeasured:true,machineTopology:'producers-within-readers',factoryArrival:{version:1,parentFixture:'cap200-unit',receiptFile:'/private/tmp/unit200-receipts.jsonl',finalOracleRequired:true,measurementProfile:'simultaneous-200-15m-v1'},
  readers:Array.from({length:200},(_,i)=>({credential:'machine-'+i,sectorId:id(900),resources:[{kind:'general_lot',id:id(700)}]})),observer:{credential:'observer',sectorId:id(900)}});
 for(const [kind,count,start] of [['pcp',3,0],['csv',7,3]])manifest.producers[kind]={plan:kind==='pcp'?factoryArrivalPcpPlan():durableCsvPlan(),actors:Array.from({length:count},(_,i)=>({...manifest.readers[start+i],resources:[{arrivalKey:`factory-${kind==='pcp'?'p':'c'}${i+1}-n0001`,contextFile:'/private/tmp/unit200-source.json',contextSha256:'b'.repeat(64),sourceFileSha256:(i+1).toString(16).repeat(64),...(kind==='csv'?{id:id(800+i)}:{})}]}))};
 manifest.isolationChecks.forEach(c=>{c.credential='machine-0';});
 const build={source_sha:source,project_ref:'smnsihksrhzbkhcbdjfu',consultation_api:manifest.consultationApi,paging:true,durable:true};
 const readiness={source_sha:source,project_ref:build.project_ref,measurement_scope:'already_authenticated_navigation',cold_opening_slo_passed:false,machines:200,pcp:3,csv:7,duration_ms:900000};
 for(const key of ['official_ci_passed','lower_safety_admission_passed','runtime_contract_verified','instrumentation_verified','independent_source_oracle_passed','csv_seeds_verified','current_plan_only'])readiness[key]=true;
 return{manifest,source,build,readiness,baseURL:'http://127.0.0.1:4174/ac-prod/'};
}
test('the sole200-machine15-minute profile is bound to200 independent machines, one3/7burst and the real source before Auth',()=>{
 const good=inputs();assert.equal(assertBrowser200Binding(good),true);assert.equal(PROFILE.durationMs,900000);
 const mutations=[x=>{x.manifest.readers.pop();},x=>{x.manifest.factoryArrival.measurementProfile=null;},x=>{x.manifest.producers.csv.actors[6].credential='outside';},x=>{x.manifest.factoryArrival.finalOracleRequired=false;},x=>{x.manifest.schemaSha='c'.repeat(40);},x=>{x.build.source_sha='c'.repeat(40);},x=>{x.readiness.official_ci_passed=false;},x=>{x.readiness.runtime_contract_verified=false;},x=>{x.readiness.csv_seeds_verified=false;},x=>{x.readiness.measurement_scope='cold_start';},x=>{delete x.readiness.cold_opening_slo_passed;},x=>{x.readiness.machines=210;},x=>{x.readiness.duration_ms=1800000;},x=>{x.baseURL='https://leoflow.net/';}];
 for(const mutate of mutations){const bad=inputs();mutate(bad);assert.throws(()=>assertBrowser200Binding(bad));}
});
