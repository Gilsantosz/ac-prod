import {commonHotPathProof} from './hot-path-proof.mjs';
import {proofPath} from './proof-paths.mjs';
import {readFile,writeFile,copyFile} from 'node:fs/promises';
import {createNativeRealCore,clusters} from './native-real-core-factory.mjs';
const owned=[],reports=[];let failure;
globalThis.__LEOFLOW_ROLE_PARITY_RESULTS=[];
globalThis.__LEOFLOW_REAL_CORE_FACTORY=async()=>{const db=await createNativeRealCore();owned.push(db);return db;};
try{
 for(const relation of ['production_entries','production_stage_readings','production_collection_events']){
  process.env.LEOFLOW_LOCAL_EVIDENCE_RELATION=relation;
  await import('./ownership-full-matrix.test.mjs?relation='+relation);
  const file=proofPath('ownership-full-matrix-result.json');const report=JSON.parse(await readFile(file,'utf8'));reports.push(report);
  await copyFile(file,proofPath('role-parity-'+relation+'-result.json'));if(process.exitCode)break;
 }
}catch(e){failure={message:e.message,code:e.code};process.exitCode=1;}
finally{
 delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;
 for(const db of owned)await db.close().catch(e=>{failure={message:e.message};process.exitCode=1;});
 const cases=reports.flatMap(r=>r.cases.map(c=>({...c,relation:r.evidence_relation}))),role_parity=globalThis.__LEOFLOW_ROLE_PARITY_RESULTS;
 let hot_path;try{hot_path=commonHotPathProof(reports.map(r=>r.hot_path));}catch(e){failure={message:e.message};process.exitCode=1;}
 const pass=!failure&&!process.exitCode&&cases.length===12&&cases.every(c=>c.status==='pass')&&role_parity.length===12&&role_parity.every(r=>r.parity)&&clusters.every(c=>c.stopped);
 const report={phase:pass?'PASS':'FAIL',engine:'Native PostgreSQL17; captured read RLS and exact captured application role flags; synthetic Auth',remote_calls:0,industrial_write_equivalence:false,capacity_claim:false,hot_path,cases,role_parity,clusters,failure};
 await writeFile(proofPath('native-role-parity-result.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});
 console.log(JSON.stringify({phase:report.phase,cases:cases.length,pass:cases.filter(c=>c.status==='pass').length,role_parity_assertions:role_parity.length,all_clusters_stopped:clusters.every(c=>c.stopped),remote_calls:0,capacity_claim:false}));
 if(!pass)process.exitCode=1;
}
