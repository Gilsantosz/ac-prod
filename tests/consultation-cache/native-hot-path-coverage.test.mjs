import {tmpdir} from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {cacheHotPathCandidate,HOT_PATH_READ_BODY_MD5,HOT_PATH_REVISION_BODY_MD5,HOT_PATH_POLICY_COMPILED_MD5,HOT_PATH_CATALOG_BODY_MD5} from './build-cache-hot-path.mjs';
import {checkNativeHotPathCoverage} from './check-native-hot-path-coverage.mjs';
import {COLD_WAITER_CHECK_IDS,SCOPE_REUSE_WINDOW_CHECK_IDS} from './cold-waiters-proof.mjs';
const suiteFiles={ownership:'native-role-parity-result.json',configuration:'native-configuration-role-parity-result.json',scaled:'native-scaled-role-parity-result.json','late-fill':'native-late-fill-extended-result.json','maintenance-base':'native-maintenance-rollback-result.json','maintenance-truncate-a1':'native-maintenance-rollback-result.json','maintenance-truncate-a2':'native-maintenance-rollback-result.json','maintenance-truncate-b':'native-maintenance-rollback-result.json','maintenance-truncate-c':'native-maintenance-rollback-result.json',auxiliary:'native-auxiliary-full-dto-result.json',guards:'native-baseline-guards-result.json',guarded:'guarded-reactivation-result.json',unmapped:'result.json','cold-waiters':'native-cold-waiters-result.json'};
test('all14 artifacts must agree on installed policy/read/revision/catalog, including guarded and all nested fixtures',async()=>{
 const root=await mkdtemp(join(tmpdir(),'leoflow-native-hot-path-coverage-unit-')),source='a'.repeat(40),candidate=await cacheHotPathCandidate();
 const proof={hot_path_sha256:candidate.hot_path_sha256,read_body_md5:HOT_PATH_READ_BODY_MD5,revision_body_md5:HOT_PATH_REVISION_BODY_MD5,policy_compiled_md5:HOT_PATH_POLICY_COMPILED_MD5,catalog_body_md5:HOT_PATH_CATALOG_BODY_MD5},records=new Map();
 const save=async(record)=>{await writeFile(record.summaryFile,JSON.stringify(record.summary));await writeFile(record.resultFile,JSON.stringify(record.result));};
 try{
  for(const [name,file]of Object.entries(suiteFiles)){
   const folder=join(root,'consultation-cache-'+name);await mkdir(join(folder,name),{recursive:true});
   const catalogOnly=name==='guards',summary={status:'PASS',git_head:source,worktree_dirty:false,remote_calls:0,input_manifest_sha256:'e'.repeat(64),hot_path_source_sha256:candidate.hot_path_sha256,suites:[{suite:name,status:'PASS',all_clusters_stopped:true,catalog_only:catalogOnly,hot_path:catalogOnly?null:proof}]};
   const result={remote_calls:0,capacity_claim:false,clusters:[{stopped:true}],all_clusters_stopped:true};
   if(!catalogOnly){summary.hot_path=proof;result.hot_path=proof;}
   if(name==='guarded'){result.revision_hot_path_checks=Array.from({length:6},(_,i)=>'revision-'+i);result.cache_surface_drift_checks=['cache-policy-open','cache-rls-disabled'];}
   if(name==='cold-waiters'){result.phase='PASS';result.checks=COLD_WAITER_CHECK_IDS.map(id=>({id,passed:true}));result.cold_waiters={count:9,post_publication_without_target_lock:9,entry_count:1};result.scope_reuse_window_checks=SCOPE_REUSE_WINDOW_CHECK_IDS.map(id=>({id,passed:true}));}
   if(['ownership','configuration','unmapped'].includes(name))result.cases=Array.from({length:{ownership:12,configuration:9,unmapped:4}[name]},()=>({hot_path:proof}));
   if(['scaled','auxiliary'].includes(name))result.results=[{hot_path:proof},{hot_path:proof}];
   if(name==='late-fill'||name.startsWith('maintenance-'))result.hot_path_fixtures=[proof,proof];
   const record={summary,result,summaryFile:join(folder,'summary.json'),resultFile:join(folder,name,file)};records.set(name,record);await save(record);
  }
  const valid=await checkNativeHotPathCoverage(root,{expectedSourceSha:source});assert.equal(valid.native_suite_count,14);assert.equal(valid.cache_suite_count,13);assert.equal(valid.compiled_verification_count,43);assert.equal(valid.capacity_claim,false);
  for(const [name,mutate]of [
   ['guarded',r=>{r.result.hot_path={...proof,policy_compiled_md5:'f'.repeat(32)};}],
   ['ownership',r=>{r.result.cases[11]={hot_path:{...proof,read_body_md5:'f'.repeat(32)}};}],
   ['configuration',r=>{r.result.cases.pop();}],
   ['scaled',r=>{delete r.result.results;}],
   ['late-fill',r=>{r.result.hot_path_fixtures[1]={...proof,revision_body_md5:'f'.repeat(32)};}],
   ['maintenance-truncate-c',r=>{r.summary.hot_path_source_sha256='f'.repeat(64);}],
   ['auxiliary',r=>{r.summary.git_head='f'.repeat(40);}],
   ['unmapped',r=>{r.result.clusters=[];}],
   ['guards',r=>{r.summary.hot_path=proof;}],
   ['cold-waiters',r=>{r.result.hot_path={...proof,read_body_md5:'f'.repeat(32)};}],
   ['cold-waiters',r=>{r.result.checks.pop();}],
   ['cold-waiters',r=>{r.result.checks[0].passed=false;}],
   ['cold-waiters',r=>{r.result.checks[1].id=r.result.checks[0].id;}],
   ['cold-waiters',r=>{r.result.cold_waiters.post_publication_without_target_lock=8;}],
   ['cold-waiters',r=>{r.result.cold_waiters.entry_count=2;}],
   ['cold-waiters',r=>{r.result.scope_reuse_window_checks.pop();}],
   ['cold-waiters',r=>{r.result.scope_reuse_window_checks[0].passed=false;}],
   ['guarded',r=>{r.summary.input_manifest_sha256='f'.repeat(64);}],
   ['guarded',r=>{r.summary.worktree_dirty=true;}],
   ['guarded',r=>{r.result.cache_surface_drift_checks.pop();}],
   ['guarded',r=>{r.result.hot_path={...proof,catalog_body_md5:'f'.repeat(32)};}],
   ['guarded',r=>{r.result.revision_hot_path_checks.pop();}],
  ]){
   const original=records.get(name),changed=structuredClone(original);mutate(changed);await save(changed);await assert.rejects(checkNativeHotPathCoverage(root,{expectedSourceSha:source}));await save(original);
  }
  // Agreement between artifacts cannot bless the same wrong compiled policy.
  const poison=node=>{if(!node||typeof node!=='object')return;for(const [key,value]of Object.entries(node)){if(key==='policy_compiled_md5')node[key]='f'.repeat(32);else poison(value);}};
  for(const record of records.values()){const changed=structuredClone(record);poison(changed.summary);poison(changed.result);await save(changed);}
  await assert.rejects(checkNativeHotPathCoverage(root,{expectedSourceSha:source}));
  for(const record of records.values())await save(record);
  await rm(records.get('guarded').resultFile);await assert.rejects(checkNativeHotPathCoverage(root,{expectedSourceSha:source}));
 }finally{await rm(root,{recursive:true,force:true});}
});
