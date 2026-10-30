import test from 'node:test';
import assert from 'node:assert/strict';
import {calibrateDatabaseClock,deriveCheckpointVisibility} from './leoflow-progress-visibility.mjs';
const base=Date.parse('2026-10-30T14:00:00Z'),iso=ms=>new Date(base+ms).toISOString();
const calibration=(client=0)=>calibrateDatabaseClock({sentAtMs:base+client,receivedAtMs:base+client+200,elapsedMs:200,serverNow:iso(client+1100)});
const poll=(received,processed,state='queued',updated=received-1000)=>({job_id:'synthetic-job',kind:'pcp',state,processed,total:100,request_sent_at:iso(received-100),received_at:iso(received),server_accepted_at:iso(1000),server_updated_at:iso(updated+1000),server_completed_at:state==='completed'?iso(updated+1000):null});

test('database clock calibration retains full RTT, clock offset and quantization instead of assuming symmetric transit',()=>{
  const clock=calibration();assert.equal(clock.valid,true);assert.equal(clock.offset_lower_ms,899);assert.equal(clock.offset_upper_ms,1101);
  assert.equal(calibrateDatabaseClock({sentAtMs:base,receivedAtMs:base+2000,elapsedMs:200,serverNow:iso(1100)}).valid,false);
});
test('unchanged waiting/progress polls cannot hide a late completion or improve percentiles',()=>{
  const observations=[poll(1000,0),poll(2000,25,'queued',1000),...Array.from({length:100},(_,i)=>poll(2100+i,25,'queued',1000)),poll(10000,100,'completed',3000)];
  const result=deriveCheckpointVisibility({observations,calibrations:[calibration(0),calibration(10000)],expectedCompletions:1});
  assert.equal(result.initial_waiting_polls_excluded,1);assert.equal(result.unchanged_polls_excluded,100);assert.equal(result.by_kind.pcp.progress.samples,1);assert.equal(result.by_kind.pcp.completion.samples,1);
  assert.ok(result.by_kind.pcp.completion.p95_upper_ms>7000);assert.equal(result.passed,false);assert.equal(result.rendered_progress_proven,false);
});
test('only first observation of a distinct checkpoint counts; missing clocks/completions and counter regression fail closed',()=>{
  const good=[poll(1000,25,'queued',500),poll(2000,100,'completed',1500),poll(2100,100,'completed',1500)];
  let result=deriveCheckpointVisibility({observations:good,calibrations:[calibration(0),calibration(3000)],expectedCompletions:1});
  assert.equal(result.passed,true);assert.equal(result.observed_completions,1);assert.equal(result.unchanged_polls_excluded,1);assert.ok(result.by_kind.pcp.progress.p95_upper_ms<=1200);
  result=deriveCheckpointVisibility({observations:good,calibrations:[],expectedCompletions:1});assert.equal(result.passed,false);assert.equal(result.by_kind.pcp.completion.unbounded,1);
  assert.equal(deriveCheckpointVisibility({observations:good.slice(0,1),calibrations:[calibration()],expectedCompletions:1}).passed,false);
  assert.equal(deriveCheckpointVisibility({observations:[...good,poll(2500,0,'queued')],calibrations:[calibration()],expectedCompletions:1}).passed,false);
});
test('a long observation gap cannot look fast merely because the worker just wrote a newer checkpoint',()=>{
  const observations=[poll(1000,25,'queued',500),poll(12000,100,'completed',11900)];
  const result=deriveCheckpointVisibility({observations,calibrations:[calibration(),calibration(12000)],expectedCompletions:1});
  assert.ok(result.observations.at(-1).publication_lag_upper_ms<500);assert.ok(result.observations.at(-1).unseen_checkpoint_gap_upper_ms>10000);assert.equal(result.passed,false);
});
test('fast previews cannot dilute a slow external apply completion',()=>{
  const many=Array.from({length:100},(_,i)=>({...poll(2000,0,'completed',1500),job_id:'preview-'+i,kind:'external_preview'}));
  const result=deriveCheckpointVisibility({observations:[...many,{...poll(10000,100,'completed',3000),kind:'external',job_id:'apply'}],calibrations:[calibration(),calibration(10000)],expectedCompletions:101});
  assert.equal(result.by_kind.external_preview.completion.passed,true);assert.equal(result.by_kind.external.completion.passed,false);assert.equal(result.passed,false);
});
