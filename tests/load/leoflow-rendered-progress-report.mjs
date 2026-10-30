import {readFile,writeFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {deriveCheckpointVisibility} from './leoflow-progress-visibility.mjs';

export function renderedProgressReport({dom,load,manifest}){
  if(dom.project_ref!=='smnsihksrhzbkhcbdjfu'||load.target?.project_ref!==dom.project_ref||manifest.target?.projectRef!==dom.project_ref
    ||dom.source_sha!==load.schema_sha||manifest.schemaSha!==load.schema_sha||dom.run_id!==load.fixture_id||manifest.fixtureId!==load.fixture_id
    ||dom.real_authenticated_api!==true||dom.intercepted_backend!==false)throw new Error('DOM/load/source/staging identity does not match.');
  const slot=manifest.producers?.pcp?.actors?.findIndex(a=>a.credential===dom.alias),producer=manifest.producers?.pcp?.actors?.[slot];
  if(slot<0||!producer||dom.alias!=='pcp-4')throw new Error('The permitted real PCP observer is not a producer in this manifest.');
  const allowed=new Set(producer.resources.map(r=>r.jobId));
  if(!Array.isArray(dom.allowed_job_ids)||new Set(dom.allowed_job_ids).size!==allowed.size||dom.allowed_job_ids.some(id=>!allowed.has(id)))throw new Error('DOM allowlist differs from the immutable producer resources.');
  const offered=new Set((load.samples||[]).filter(s=>s.kind==='pcp'&&s.slot===slot&&s.started).map(s=>producer.resources[s.sequence]?.jobId));
  if(offered.has(undefined))throw new Error('Offered producer arrival has no immutable job receipt.');
  const api=(load.checkpoint_observations||[]).filter(o=>o.producer_kind==='pcp'&&o.actor_slot===slot&&allowed.has(o.job_id)&&Number.isFinite(Date.parse(o.server_accepted_at)));
  const observed=(dom.observations||[]).filter(o=>allowed.has(o.job_id)&&Number.isFinite(Date.parse(o.server_accepted_at)));
  const admitted=new Set([...api,...observed].map(o=>o.job_id)),unexpected=(dom.observations||[]).filter(o=>!allowed.has(o.job_id)).map(o=>o.job_id);
  const unknown=[...offered].filter(id=>!admitted.has(id)),extra=[...admitted].filter(id=>!offered.has(id));
  const visibility=deriveCheckpointVisibility({observations:observed.filter(o=>admitted.has(o.job_id)),calibrations:load.database_clock?.calibrations||[],expectedCompletions:admitted.size});
  const passed=admitted.size>0&&unknown.length===0&&unexpected.length===0&&extra.length===0&&(dom.page_errors||[]).length===0&&visibility.passed===true;
  return {format:'leoflow-rendered-checkpoint-visibility-v1',project_ref:dom.project_ref,source_sha:dom.source_sha,run_id:dom.run_id,alias:dom.alias,width:dom.width,
    offered_job_ids:[...offered],admitted_job_ids:[...admitted],unreconciled_offered_job_ids:unknown,unexpected_dom_job_ids:unexpected,unoffered_admission_job_ids:extra,
    visibility:{...visibility,rendered_progress_proven:passed,limitations:[
      'Only the authenticated visible DOM rows of the admitted PCP actor in this same run are covered.',
      ...visibility.limitations.filter(text=>!text.startsWith('API observation'))]},
    rendered_progress_slo_passed:passed,capacity_certified:false,load_api_profile_passed:load.api_profile_passed};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{
  const{values}=parseArgs({options:{dom:{type:'string'},load:{type:'string'},manifest:{type:'string'},output:{type:'string'},sessions:{type:'string'}}});
  if(!values.dom||!values.load||!values.manifest||!values.output)throw new Error('Explicit DOM, load, manifest and output files are required.');
  const[dom,raw,manifest]=await Promise.all([values.dom,values.load,values.manifest].map(async p=>JSON.parse(await readFile(p,'utf8'))));
  const reports=raw.reports||[raw],matching=reports.filter(r=>r.fixture_id===dom.run_id&&(!values.sessions||r.profile.sessions===Number(values.sessions)));
  if(matching.length!==1)throw new Error('Select exactly one matching load profile with --sessions.');
  const report=renderedProgressReport({dom,load:matching[0],manifest});await writeFile(values.output,JSON.stringify(report,null,2)+'\n',{mode:0o600});console.log(JSON.stringify({rendered_progress_slo_passed:report.rendered_progress_slo_passed,admitted_jobs:report.admitted_job_ids.length,capacity_certified:false}));if(!report.rendered_progress_slo_passed)process.exitCode=1;
}catch(error){console.error(error.message);process.exitCode=1;}}
