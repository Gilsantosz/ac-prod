import {commonHotPathProof} from './hot-path-proof.mjs';
import {proofPath} from './proof-paths.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import {createNativeRealCore,clusters} from './native-real-core-factory.mjs';
const owned=[];let failure;
globalThis.__LEOFLOW_ROLE_PARITY_RESULTS=[];
globalThis.__LEOFLOW_REAL_CORE_FACTORY=async()=>{const db=await createNativeRealCore();owned.push(db);return db;};
try{await import('./configuration-matrix.test.mjs');}catch(e){failure={message:e.message,code:e.code};process.exitCode=1;}
finally{
 delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;
 for(const db of owned)await db.close().catch(e=>{failure={message:e.message,code:e.code};process.exitCode=1;});
 let source;try{source=JSON.parse(await readFile(proofPath('configuration-matrix-result.json'),'utf8'));}catch(e){failure={message:e.message};process.exitCode=1;}
 const role_parity=globalThis.__LEOFLOW_ROLE_PARITY_RESULTS;
 let hot_path;try{hot_path=commonHotPathProof([source?.hot_path]);}catch(e){failure={message:e.message};process.exitCode=1;}
 const pass=!failure&&!process.exitCode&&source?.cases.length===9&&source.cases.every(c=>c.status==='pass')&&role_parity.length===9&&role_parity.every(r=>r.parity)&&clusters.every(c=>c.stopped);
 const report={phase:pass?'PASS':'FAIL',engine:'Native PostgreSQL17 with captured read RLS, exact role flags and database ownership; synthetic Auth',remote_calls:0,industrial_write_equivalence:false,capacity_claim:false,hot_path,cases:source?.cases||[],role_parity,clusters,failure};
 await writeFile(proofPath('native-configuration-role-parity-result.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});
 console.log(JSON.stringify({phase:report.phase,cases:report.cases.length,pass:report.cases.filter(c=>c.status==='pass').length,clusters_started:clusters.length,all_clusters_stopped:clusters.every(c=>c.stopped),remote_calls:0,capacity_claim:false}));
 if(!pass)process.exitCode=1;
}
