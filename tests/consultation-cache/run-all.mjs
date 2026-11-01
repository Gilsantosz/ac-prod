import {cacheHotPathCandidate} from './build-cache-hot-path.mjs';
import {commonHotPathProof} from './hot-path-proof.mjs';
import {assertColdWaitersProof} from './cold-waiters-proof.mjs';
import {maintenancePartitionCheckCount,maintenancePartitionRelations} from './maintenance-partitions.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {execFileSync} from 'node:child_process';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {proofDirectory} from './proof-paths.mjs';
import {checkCatalog} from './check-catalog.mjs';
const suites={'cold-waiters':['native-cold-waiters.test.mjs','native-cold-waiters-result.json',assertColdWaitersProof],unmapped:['native-unmapped-ownership.test.mjs','result.json',r=>r.phase==='PASS'&&r.cases.length===4&&r.cases.every(c=>c.dto_pairs===16)],guarded:['guarded-reactivation.test.mjs','guarded-reactivation-result.json',r=>r.phase==='PASS'&&r.checks.length===22&&r.revision_hot_path_checks?.length===6&&r.cache_surface_drift_checks?.length===2],ownership:['run-role-parity.mjs','native-role-parity-result.json',r=>r.phase==='PASS'&&r.cases.length===12],configuration:['run-config-role-parity.mjs','native-configuration-role-parity-result.json',r=>r.phase==='PASS'&&r.cases.length===9],scaled:['run-native-scaled.mjs','native-scaled-role-parity-result.json',r=>r.phase==='PASS'&&r.results.reduce((n,r)=>n+r.checks.length,0)===38],'late-fill':['native-late-fill-extended.test.mjs','native-late-fill-extended-result.json',r=>r.phase==='native-real-core-late-fill-extended-pass'&&r.races.length===48],maintenance:['native-maintenance-rollback.test.mjs','native-maintenance-rollback-result.json',r=>r.phase==='PASS'&&r.checks.length===38],auxiliary:['run-auxiliary-native.mjs','native-auxiliary-full-dto-result.json',r=>r.phase==='PASS'&&r.results.length===2&&r.results.every(x=>x.full_dto_equivalence?.pairs===16)],guards:['native-baseline-guards.test.mjs','native-baseline-guards-result.json',r=>r.phase==='PASS'&&r.checks.length===81]};
const defaultSuites=Object.keys(suites);
for(const partition of ['base','truncate-a','truncate-a1','truncate-a2','truncate-b','truncate-c']){
 suites['maintenance-'+partition]=['native-maintenance-rollback.test.mjs','native-maintenance-rollback-result.json',r=>r.phase==='PASS'&&r.partition===partition&&r.checks.length===maintenancePartitionCheckCount(partition)&&r.truncate_catalog.length===21&&JSON.stringify(r.truncate_partition)===JSON.stringify(maintenancePartitionRelations(partition,r.truncate_catalog)),{LEOFLOW_CACHE_MAINTENANCE_PART:partition}];
}
const args=process.argv.slice(2);assert.ok(args.length===0||args.length===2&&args[0]==='--suite'&&Object.hasOwn(suites,args[1]),'Use --suite with a known cache proof suite');
const selected=args.length?[args[1]]:defaultSuites;const catalog=await checkCatalog(),hotPathCandidate=await cacheHotPathCandidate();
const summary={status:'running',repository:'Gilsantosz/ac-prod',domain_target:'https://leoflow.net',git_head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),worktree_dirty:Boolean(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()),input_manifest_sha256:catalog.input_manifest_sha256,proof_directory:proofDirectory,remote_calls:0,capacity_claim:false,hot_path_source_sha256:hotPathCandidate.hot_path_sha256,suites:[]};
await writeFile(join(proofDirectory,'inputs.json'),JSON.stringify(catalog,null,2)+'\n',{mode:0o600});
try{for(const name of selected){
 const [script,resultFile,valid,envOverrides={}]=suites[name],output=join(proofDirectory,name);await mkdir(output,{recursive:true,mode:0o700});console.log(JSON.stringify({suite:name,phase:'starting'}));
 const code=await new Promise((resolve,reject)=>{const p=spawn(process.execPath,[fileURLToPath(new URL(script,import.meta.url))],{stdio:'inherit',env:{...process.env,...envOverrides,LEOFLOW_CACHE_PROOF_OUTPUT:output}});p.on('error',reject);p.on('exit',resolve);});
 assert.equal(code,0,'native suite failed: '+name);const result=JSON.parse(await readFile(join(output,resultFile),'utf8'));assert.ok(valid(result),'native result incomplete: '+name);
 assert.ok(result.all_clusters_stopped??result.clusters?.every(c=>c.stopped),'owned fixture was not fully closed');
 let hot_path=null;if(name!=='guards'){hot_path=commonHotPathProof([result.hot_path],{expectedHotPathSha:hotPathCandidate.hot_path_sha256});summary.hot_path=commonHotPathProof([...(summary.hot_path?[summary.hot_path]:[]),hot_path],{expectedHotPathSha:hotPathCandidate.hot_path_sha256});}
 const row={hot_path,catalog_only:name==='guards',suite:name,status:'PASS',all_clusters_stopped:true,result_file:join(output,resultFile)};summary.suites.push(row);console.log(JSON.stringify(row));
}summary.status='PASS';}catch(e){summary.status='FAIL';summary.error=e.message;process.exitCode=1;}
finally{await writeFile(join(proofDirectory,'summary.json'),JSON.stringify(summary,null,2)+'\n',{mode:0o600});}
console.log(JSON.stringify(summary));
