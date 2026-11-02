import test from 'node:test';
import assert from 'node:assert/strict';
import {commonHotPathProof} from './hot-path-proof.mjs';
const proof={hot_path_sha256:'a'.repeat(64),read_body_md5:'b'.repeat(32),revision_body_md5:'e'.repeat(32),policy_compiled_md5:'c'.repeat(32),catalog_body_md5:'f'.repeat(32)};
test('rejects missing, stale and hybrid compiled hot-path fixture evidence',()=>{
 assert.deepEqual(commonHotPathProof([proof,{...proof}],{expectedHotPathSha:proof.hot_path_sha256}),proof);
 for(const proofs of [[],[null],[{}],[{...proof,read_body_md5:null}],[proof,{...proof,hot_path_sha256:'d'.repeat(64)}],[proof,{...proof,read_body_md5:'d'.repeat(32)}],[proof,{...proof,revision_body_md5:'d'.repeat(32)}],[proof,{...proof,policy_compiled_md5:'d'.repeat(32)}],[proof,{...proof,catalog_body_md5:'d'.repeat(32)}],[{...proof,catalog_body_md5:null}]])assert.throws(()=>commonHotPathProof(proofs));
 assert.throws(()=>commonHotPathProof([proof],{expectedHotPathSha:'d'.repeat(64)}));
});
