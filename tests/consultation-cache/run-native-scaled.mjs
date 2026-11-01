import {commonHotPathProof} from './hot-path-proof.mjs';
import {proofPath} from './proof-paths.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import {createNativeRealCore,clusters} from './native-real-core-factory.mjs';
const owned=[],results=[];let failure;
globalThis.__LEOFLOW_ROLE_PARITY_RESULTS=[];
globalThis.__LEOFLOW_REAL_CORE_FACTORY=async()=>{const db=await createNativeRealCore();owned.push(db);return db;};
try{for(const volume of [1000,20000]){
 process.env.LEOFLOW_LOCAL_CORE_PIECES=String(volume);
 await import('./scaled-cache-core.test.mjs?volume='+volume);
 const report=JSON.parse(await readFile(proofPath('scaled-cache-core-'+volume+'-result.json'),'utf8'));results.push(report);
 if(process.exitCode||report.phase!=='scaled-local-equivalence-pass')break;
}}catch(e){failure={message:e.message,code:e.code};process.exitCode=1;}
finally{delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;for(const db of owned)await db.close().catch(e=>{failure={message:e.message};process.exitCode=1;});
let hot_path;try{hot_path=commonHotPathProof(results.map(r=>r.hot_path));}catch(e){failure={message:e.message};process.exitCode=1;}
const role_parity=globalThis.__LEOFLOW_ROLE_PARITY_RESULTS;const pass=!failure&&!process.exitCode&&results.length===2&&results.every(r=>r.phase==='scaled-local-equivalence-pass')&&role_parity.length===2&&role_parity.every(r=>r.parity)&&clusters.every(c=>c.stopped);
const report={phase:pass?'PASS':'FAIL',engine:'Native PostgreSQL17, captured read RLS, exact captured role flags and database owner',results,role_parity,clusters,failure,remote_calls:0,industrial_write_equivalence:false,capacity_claim:false,hot_path};
await writeFile(proofPath('native-scaled-role-parity-result.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});console.log(JSON.stringify({phase:report.phase,volumes:results.map(r=>r.volume),checks:results.reduce((n,r)=>n+r.checks.length,0),all_clusters_stopped:clusters.every(c=>c.stopped),remote_calls:0,capacity_claim:false}));if(!pass)process.exitCode=1;}
