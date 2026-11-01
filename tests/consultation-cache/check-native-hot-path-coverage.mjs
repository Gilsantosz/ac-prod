import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {cacheHotPathCandidate,HOT_PATH_READ_BODY_MD5,HOT_PATH_REVISION_BODY_MD5,HOT_PATH_POLICY_COMPILED_MD5,HOT_PATH_CATALOG_BODY_MD5} from './build-cache-hot-path.mjs';
import {commonHotPathProof} from './hot-path-proof.mjs';
import {assertColdWaitersProof} from './cold-waiters-proof.mjs';
const suites={ownership:'native-role-parity-result.json',configuration:'native-configuration-role-parity-result.json',scaled:'native-scaled-role-parity-result.json','late-fill':'native-late-fill-extended-result.json','maintenance-base':'native-maintenance-rollback-result.json','maintenance-truncate-a1':'native-maintenance-rollback-result.json','maintenance-truncate-a2':'native-maintenance-rollback-result.json','maintenance-truncate-b':'native-maintenance-rollback-result.json','maintenance-truncate-c':'native-maintenance-rollback-result.json',auxiliary:'native-auxiliary-full-dto-result.json',guards:'native-baseline-guards-result.json',guarded:'guarded-reactivation-result.json',unmapped:'result.json','cold-waiters':'native-cold-waiters-result.json'};
const read=async path=>JSON.parse(await readFile(path,'utf8'));
function fixtureProofs(name,result){
 const rows=name==='ownership'||name==='configuration'||name==='unmapped'?result.cases:name==='scaled'||name==='auxiliary'?result.results:name==='late-fill'||name.startsWith('maintenance-')?result.hot_path_fixtures:null;
 const expected={ownership:12,configuration:9,unmapped:4,scaled:2,auxiliary:2,'late-fill':2}[name]??(name.startsWith('maintenance-')?2:undefined);
 if(expected!==undefined){assert.ok(Array.isArray(rows),'Missing installed fixture evidence: '+name);assert.equal(rows.length,expected,'All installed fixtures need hot-path evidence: '+name);return rows.map(row=>row.hot_path??row);}
 return[];
}
export async function checkNativeHotPathCoverage(directory,{expectedSourceSha,allowDirty=false}={}){
 assert.match(expectedSourceSha||'',/^[a-f0-9]{40}$/,'Exact tested source SHA is required');
 const expected=await cacheHotPathCandidate(),expectedCompiled={hot_path_sha256:expected.hot_path_sha256,read_body_md5:HOT_PATH_READ_BODY_MD5,revision_body_md5:HOT_PATH_REVISION_BODY_MD5,policy_compiled_md5:HOT_PATH_POLICY_COMPILED_MD5,catalog_body_md5:HOT_PATH_CATALOG_BODY_MD5},observed=[],allProofs=[];let inputs;
 for(const [name,resultFile]of Object.entries(suites)){
  const root=join(resolve(directory),'consultation-cache-'+name),summary=await read(join(root,'summary.json')),result=await read(join(root,name,resultFile));
  assert.equal(summary.status,'PASS');assert.equal(summary.git_head,expectedSourceSha);
  if(!allowDirty)assert.equal(summary.worktree_dirty,false,'Dirty source cannot approve CI');
  assert.equal(summary.remote_calls,0);assert.equal(result.remote_calls,0);assert.equal(result.capacity_claim,false);
  if(name==='cold-waiters')assertColdWaitersProof(result);
  if(name==='guarded'){assert.equal(result.revision_hot_path_checks?.length,6,'All revision security subchecks are required');assert.equal(result.cache_surface_drift_checks?.length,2,'Both own-cache RLS/policy drift subchecks are required');}
  assert.match(summary.input_manifest_sha256||'',/^[a-f0-9]{64}$/);inputs??=summary.input_manifest_sha256;assert.equal(summary.input_manifest_sha256,inputs,'All native suites must use identical inputs');
  assert.equal(summary.hot_path_source_sha256,expected.hot_path_sha256,'Native suite used stale hot-path source');
  assert.equal(summary.suites.length,1);const row=summary.suites[0];assert.equal(row.suite,name);assert.equal(row.status,'PASS');assert.equal(row.all_clusters_stopped,true);
  assert.ok(Array.isArray(result.clusters)&&result.clusters.length>0&&result.clusters.every(c=>c.stopped),'Native fixtures must all be stopped');
  assert.equal(result.all_clusters_stopped??result.clusters.every(c=>c.stopped),true,'Native fixture was not fully stopped');
  if(name==='guards'){
   assert.equal(row.catalog_only,true);assert.equal(row.hot_path,null);assert.equal(summary.hot_path,undefined,'Catalog-only suite must not claim compiled cache proof');
   observed.push({suite:name,catalog_only:true,compiled_verifications:0});continue;
  }
  assert.equal(row.catalog_only,false);const proofs=fixtureProofs(name,result),hot_path=commonHotPathProof([expectedCompiled,summary.hot_path,row.hot_path,result.hot_path,...proofs],{expectedHotPathSha:expected.hot_path_sha256});allProofs.push(hot_path);
  observed.push({suite:name,catalog_only:false,compiled_verifications:proofs.length||1,hot_path});
 }
 const hot_path=commonHotPathProof(allProofs,{expectedHotPathSha:expected.hot_path_sha256});
 return{status:'PASS',source_sha:expectedSourceSha,input_manifest_sha256:inputs,hot_path,native_suite_count:observed.length,cache_suite_count:allProofs.length,compiled_verification_count:observed.reduce((sum,row)=>sum+row.compiled_verifications,0),suites:observed,allow_dirty_local_validation:allowDirty,remote_calls:0,capacity_claim:false};
}
