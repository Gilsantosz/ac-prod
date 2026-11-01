import {commonHotPathProof} from './hot-path-proof.mjs';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {proofPath} from './proof-paths.mjs';
import {createNativeRealCore,clusters} from './native-real-core-factory.mjs';
const owned=[];let error;
globalThis.__LEOFLOW_ROLE_PARITY_RESULTS=[];globalThis.__LEOFLOW_REAL_CORE_FACTORY=async()=>{const db=await createNativeRealCore();owned.push(db);return db;};
process.env.LEOFLOW_LOCAL_EXTERNAL_EVIDENCE_FIX='1';process.env.LEOFLOW_LOCAL_PARENT_OWNERSHIP_FIX='1';
try{await import('./combined-external-evidence.test.mjs');assert.equal(process.exitCode||0,0);await import('./combined-volume-ownership.test.mjs');assert.equal(process.exitCode||0,0);}catch(e){error={code:e.code,message:e.message};process.exitCode=1;}
finally{
 delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;for(const db of owned)await db.close().catch(e=>{error={message:e.message};process.exitCode=1;});
 const results=[];for(const name of ['combined-external-evidence-result.json','combined-volume-ownership-result.json']){try{results.push(JSON.parse(await readFile(proofPath(name),'utf8')));}catch{}}
 let hot_path;try{hot_path=commonHotPathProof(results.map(r=>r.hot_path));}catch(e){error={message:e.message};process.exitCode=1;}
 const pass=!error&&!process.exitCode&&results.length===2&&results.every(r=>r.full_dto_equivalence?.pairs===16)&&globalThis.__LEOFLOW_ROLE_PARITY_RESULTS.length===2&&globalThis.__LEOFLOW_ROLE_PARITY_RESULTS.every(r=>r.parity)&&clusters.every(c=>c.stopped);
 const report={phase:pass?'PASS':'FAIL',remote_calls:0,capacity_claim:false,industrial_write_equivalence:false,hot_path,results,role_parity:globalThis.__LEOFLOW_ROLE_PARITY_RESULTS,clusters,all_clusters_stopped:clusters.every(c=>c.stopped),error};
 await writeFile(proofPath('native-auxiliary-full-dto-result.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});console.log(JSON.stringify({phase:report.phase,auxiliary_cases:results.length,all_clusters_stopped:report.all_clusters_stopped,error}));if(!pass)process.exitCode=1;
}
