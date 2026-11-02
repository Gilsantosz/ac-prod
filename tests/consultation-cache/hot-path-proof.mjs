import assert from 'node:assert/strict';

// The whole candidate can differ in the guarded fixture and in the intentional
// late-fill canonical pause. The read/revision/catalog bodies and compiled read
// policy must agree across every installed fixture.
export function commonHotPathProof(proofs,{expectedHotPathSha}={}){
 assert.ok(Array.isArray(proofs)&&proofs.length>0,'At least one installed hot-path proof is required');
 const normalized=proofs.map(proof=>{
  assert.ok(proof&&typeof proof==='object','Missing installed hot-path proof');
  for(const key of ['hot_path_sha256','read_body_md5','revision_body_md5','policy_compiled_md5','catalog_body_md5'])assert.match(proof[key]||'',key.endsWith('sha256')?/^[a-f0-9]{64}$/:/^[a-f0-9]{32}$/,'Missing or invalid installed hot-path field: '+key);
  if(expectedHotPathSha!==undefined)assert.equal(proof.hot_path_sha256,expectedHotPathSha,'Installed fixture uses a different hot-path source');
  return{hot_path_sha256:proof.hot_path_sha256,read_body_md5:proof.read_body_md5,revision_body_md5:proof.revision_body_md5,policy_compiled_md5:proof.policy_compiled_md5,catalog_body_md5:proof.catalog_body_md5};
 });
 for(const proof of normalized)assert.deepEqual(proof,normalized[0],'Fixtures must use the same hot-path source, read/revision/catalog bodies and compiled policy');
 return normalized[0];
}
