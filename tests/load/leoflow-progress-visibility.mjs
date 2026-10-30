const percentile=(values,q)=>values.length?[...values].sort((a,b)=>a-b)[Math.ceil(values.length*q)-1]:null;
const round=value=>value===null?null:Math.round(value*100)/100;

/** The database timestamp was generated between sending and receiving this
 * request. Keep the whole RTT interval, including millisecond quantization. */
export function calibrateDatabaseClock({sentAtMs,receivedAtMs,elapsedMs,serverNow}){
  const serverMs=typeof serverNow==='string'?Date.parse(serverNow):NaN,wallElapsed=receivedAtMs-sentAtMs;
  if(![sentAtMs,receivedAtMs,elapsedMs,serverMs].every(Number.isFinite)||wallElapsed<0||elapsedMs<0||Math.abs(wallElapsed-elapsedMs)>10)return {valid:false,reason:'invalid_timestamp_or_client_clock_jump'};
  return {valid:true,sent_at:new Date(sentAtMs).toISOString(),received_at:new Date(receivedAtMs).toISOString(),server_now:serverNow,
    midpoint_client_ms:(sentAtMs+receivedAtMs)/2,rtt_ms:round(elapsedMs),offset_lower_ms:serverMs-receivedAtMs-1,offset_upper_ms:serverMs-sentAtMs+1};
}

function distribution(samples){
  const valid=samples.filter(sample=>sample.lag_upper_ms!==null),lower=valid.map(sample=>sample.lag_lower_ms),upper=valid.map(sample=>sample.lag_upper_ms);
  return {samples:samples.length,bounded:valid.length,unbounded:samples.length-valid.length,p95_lower_ms:round(percentile(lower,.95)),p95_upper_ms:round(percentile(upper,.95)),p99_upper_ms:round(percentile(upper,.99)),
    passed:samples.length?valid.length===samples.length&&percentile(upper,.95)<=5000:null};
}

/** Repeated unchanged polls are retained in raw telemetry but cannot improve
 * progress/completion percentiles. State-only, progress and completion each
 * have their own distribution, further separated by server job class. */
export function deriveCheckpointVisibility({observations,calibrations,expectedCompletions=0,maxCalibrationDistanceMs=30000}){
  const clocks=calibrations.filter(c=>c.valid).sort((a,b)=>a.midpoint_client_ms-b.midpoint_client_ms),last=new Map(),events=[];
  let unchangedPolls=0,initialWaitingPolls=0;
  for(const observed of [...observations].sort((a,b)=>Date.parse(a.received_at)-Date.parse(b.received_at))){
    const previous=last.get(observed.job_id),completed=observed.state==='completed',progress=observed.processed>(previous?.processed??0),changed=previous&&(observed.state!==previous.state||observed.phase!==previous.phase);
    if(previous&&observed.processed<previous.processed){events.push({...observed,event:'counter_regression',lag_lower_ms:null,lag_upper_ms:null,uncertainty_reason:'server_counter_regressed'});continue;}
    last.set(observed.job_id,{state:observed.state,phase:observed.phase,processed:Math.max(observed.processed,previous?.processed??0),request_sent_at:observed.request_sent_at,server_updated_at:observed.server_updated_at});
    if(completed&&previous?.state==='completed'||(!completed&&!progress&&!changed&&previous)){unchangedPolls++;continue;}
    if(!completed&&!progress&&!changed){initialWaitingPolls++;continue;}
    const event=completed?'completion':progress?'progress':'state_transition',clientMs=Date.parse(observed.received_at),serverTimestamp=completed?observed.server_completed_at:observed.server_updated_at,serverMs=Date.parse(serverTimestamp);
    const before=[...clocks].reverse().find(c=>c.midpoint_client_ms<=clientMs),after=clocks.find(c=>c.midpoint_client_ms>=clientMs),near=[before,after].filter(Boolean).filter(c=>Math.abs(c.midpoint_client_ms-clientMs)<=maxCalibrationDistanceMs);
    let bounds={lag_lower_ms:null,lag_upper_ms:null,uncertainty_reason:'missing_nearby_database_clock_calibration'};
    if(near.length&&Number.isFinite(clientMs)&&Number.isFinite(serverMs)){
      // Union of adjacent offset intervals is conservative across observed
      // drift. It does not silently assume symmetric network transit.
      const low=Math.min(...near.map(c=>c.offset_lower_ms)),high=Math.max(...near.map(c=>c.offset_upper_ms));
      const lower=clientMs+low-serverMs,publicationUpper=clientMs+high-serverMs;
      // Latest updated_at alone can hide a long poll gap while the worker
      // continues progressing. Bound the earliest unseen checkpoint by the
      // last successful snapshot (or initial durable acceptance).
      const priorSent=Date.parse(previous?.request_sent_at),priorUpdated=Date.parse(previous?.server_updated_at),accepted=Date.parse(observed.server_accepted_at);
      const possibleLowerBounds=[accepted,priorUpdated,Number.isFinite(priorSent)?priorSent+low:NaN].filter(Number.isFinite);
      const gapUpper=possibleLowerBounds.length?clientMs+high-Math.max(...possibleLowerBounds):NaN;
      const upper=Number.isFinite(gapUpper)?Math.max(publicationUpper,gapUpper):NaN;
      bounds=upper<0?{lag_lower_ms:null,lag_upper_ms:null,uncertainty_reason:'event_clock_inconsistent'}:
        !Number.isFinite(upper)?{lag_lower_ms:null,lag_upper_ms:null,uncertainty_reason:'missing_prior_snapshot_or_acceptance'}:
        {lag_lower_ms:round(Math.max(0,lower)),lag_upper_ms:round(Math.max(0,upper)),publication_lag_upper_ms:round(Math.max(0,publicationUpper)),unseen_checkpoint_gap_upper_ms:round(Math.max(0,gapUpper)),clock_offset_lower_ms:low,clock_offset_upper_ms:high,
          calibration_rtt_max_ms:Math.max(...near.map(c=>c.rtt_ms)),uncertainty_reason:null};
    }else if(!Number.isFinite(serverMs))bounds.uncertainty_reason='missing_server_checkpoint_timestamp';
    events.push({...observed,event,server_timestamp_basis:completed?'completed_at':'updated_at',...bounds});
  }
  const completions=events.filter(e=>e.event==='completion'),classes=['pcp','external_preview','external'],byKind=Object.fromEntries(classes.map(kind=>[kind,Object.fromEntries(['progress','completion','state_transition'].map(event=>[event,distribution(events.filter(e=>e.kind===kind&&e.event===event))]))]));
  const all=Object.values(byKind).flatMap(v=>Object.values(v));
  return {format:'leoflow-api-checkpoint-observation-v1',required:expectedCompletions>0,expected_completions:expectedCompletions,observed_completions:completions.length,
    unchanged_polls_excluded:unchangedPolls,initial_waiting_polls_excluded:initialWaitingPolls,calibrations:clocks.length,
    passed:expectedCompletions>0?completions.length===expectedCompletions&&events.every(e=>e.event!=='counter_regression')&&all.every(d=>d.passed!==false):null,
    by_kind:byKind,observations:events,rendered_progress_proven:false,
    limitations:['API observation, not DOM rendering or independent device visibility.','Offset bounds retain full observer RTT and adjacent observed drift; an unobserved clock jump is not ruled out.','updated_at/completed_at are generated inside the database transaction; lag includes any remaining commit/publication delay.','No unchanged or initial waiting poll contributes to progress/completion percentiles.']};
}
