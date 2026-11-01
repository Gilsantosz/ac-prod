import test from 'node:test';
import assert from 'node:assert/strict';
import {renderedProgressReport} from './leoflow-rendered-progress-report.mjs';
import {calibrateDatabaseClock} from './leoflow-progress-visibility.mjs';
test('rendered proof requires strict admitted-job coverage, same source/run, bounded DOM latency and real backend',()=>{
  const t=Date.parse('2026-10-30T14:00:00Z'),at=n=>new Date(t+n).toISOString(),source='a'.repeat(40),project='smnsihksrhzbkhcbdjfu';
  const observation={job_id:'job-allowed',kind:'pcp',state:'completed',processed:1000,total:1000,server_accepted_at:at(1000),server_updated_at:at(1500),server_completed_at:at(1500),request_sent_at:at(1900),received_at:at(2000)};
  const manifest={fixtureId:'run',schemaSha:source,target:{projectRef:project},producers:{pcp:{actors:[{credential:'pcp-4',resources:[{jobId:'job-allowed'}]}]}}};
  const load={fixture_id:'run',schema_sha:source,target:{project_ref:project},api_profile_passed:true,samples:[{kind:'pcp',slot:0,sequence:0,started:true}],checkpoint_observations:[{...observation,actor_slot:0,producer_kind:'pcp'}],database_clock:{calibrations:[calibrateDatabaseClock({sentAtMs:t,receivedAtMs:t+200,elapsedMs:200,serverNow:at(1100)})]}};
  const dom={project_ref:project,source_sha:source,run_id:'run',alias:'pcp-4',width:390,allowed_job_ids:['job-allowed'],real_authenticated_api:true,intercepted_backend:false,page_errors:[],observations:[observation]};
  let report=renderedProgressReport({dom,load,manifest});assert.equal(report.rendered_progress_slo_passed,true);assert.equal(report.visibility.rendered_progress_proven,true);assert.equal(report.capacity_certified,false);
  report=renderedProgressReport({dom:{...dom,observations:[]},load,manifest});assert.equal(report.rendered_progress_slo_passed,false);assert.equal(report.visibility.expected_completions,1);
  assert.throws(()=>renderedProgressReport({dom:{...dom,source_sha:'b'.repeat(40)},load,manifest}),/identity/);
  assert.throws(()=>renderedProgressReport({dom:{...dom,intercepted_backend:true},load,manifest}),/identity/);
  report=renderedProgressReport({dom:{...dom,observations:[{...observation,received_at:at(10000)}]},load,manifest});assert.equal(report.rendered_progress_slo_passed,false);
});
