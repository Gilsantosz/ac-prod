import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createNativeRealCore,clusters} from './native-real-core-factory.mjs';
import {createRealRlsCoreFixture} from './leoflow-real-rls-core-seed.mjs';
import {guardedCandidate} from './build-guarded-candidate.mjs';
import {revisionPolicyUpgrade} from './build-revision-policy-upgrade.mjs';
import {proofPath} from './proof-paths.mjs';
const report={phase:'running',remote_calls:0,capacity_claim:false,cases:[],checks:[]};let c;
try{
 globalThis.__LEOFLOW_ROLE_PARITY_RESULTS=[];globalThis.__LEOFLOW_REAL_CORE_FACTORY=createNativeRealCore;
 c=await createRealRlsCoreFixture();delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;
 const owner=()=>c.db.exec('SET SESSION AUTHORIZATION postgres;RESET ROLE');await owner();
 await c.db.exec(await readFile(new URL('./complete-scope-fix.sql',import.meta.url),'utf8'));
 await c.db.exec(await guardedCandidate());
 const zero='00000000-0000-0000-0000-000000000000';
 for(const [kind,ids]of [['authority',[zero]],['general_lot',[c.batch,c.otherBatch,c.id(99)]],['lot',[c.lot,c.otherLot,c.id(99)]],['order',[c.order,c.otherOrder,c.id(99)]]])
 for(const id of ids)await c.db.query('INSERT INTO private.consultation_resource_revisions_v2(kind,target_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[kind,id]);
 const policies=()=>c.value("SELECT private.consultation_cache_semantic_v3(private.consultation_cache_catalog_v3())->'policies'");
 const before=await policies();
 const cases=[
  ['a-own',c.actor,c.sector],['b-own',c.otherActor,c.otherSector],['a-foreign',c.actor,c.otherSector],
  ['inactive',c.inactiveActor,c.sector],['no-selection',c.actor,null],['no-actor',null,c.sector],
  ['permission-revoked',c.actor,c.sector,"UPDATE public.profiles SET permissions='{\"view_order_consultation\":false}' WHERE id='"+c.actor+"'"],
  ['membership-revoked',c.actor,c.sector,"DELETE FROM public.sector_profiles WHERE profile_id='"+c.actor+"' AND sector_id='"+c.sector+"'"],
  ...['promob_import_batches','production_lots','production_orders'].map(table=>['parent-deny-'+table,c.actor,c.sector,`CREATE POLICY profile_parent_deny ON public.${table} AS RESTRICTIVE FOR SELECT TO authenticated USING(false)`]),
 ];
 async function collect(){const values=[];for(const [name,actor,sector,change]of cases){await owner();await c.db.exec('BEGIN');try{if(change)await c.db.exec(change);await c.scope(actor,sector);let value;
  try{value=(await c.db.query('SELECT kind,target_id FROM private.consultation_resource_revisions_v2 ORDER BY kind,target_id')).rows;}catch(e){value={code:e.code};}
  values.push({name,value});
 }finally{await c.db.exec('ROLLBACK');await owner();}}return values;}
 const prior=await collect();
 await owner();await c.db.exec(revisionPolicyUpgrade());assert.equal(await c.value('SELECT private.consultation_cache_proven_v3()'),true);
 const next=await collect();assert.deepEqual(next,prior);report.cases=next.map(x=>({case:x.name,visible_rows:Array.isArray(x.value)?x.value.length:null,code:x.value.code,status:'PASS'}));
 assert.equal(next.find(x=>x.name==='a-own').value.length,4);assert.equal(next.find(x=>x.name==='b-own').value.length,4);
 const after=await policies();assert.deepEqual(after.map(p=>p.name==='consultation_revision_read_v2'?{...p,qual:null}:p),before.map(p=>p.name==='consultation_revision_read_v2'?{...p,qual:null}:p));
 report.checks.push('all-parent-kinds-missing-targets-foreign-inactive-unselected-and-live-revocations-match');
 report.checks.push('additional-parent-restrictive-policies-remain-effective');
 await c.db.exec(revisionPolicyUpgrade());assert.deepEqual(await policies(),after);report.checks.push('idempotent-upgrade');
 await c.db.exec(revisionPolicyUpgrade(true));assert.deepEqual(await policies(),before);assert.equal(await c.value('SELECT private.consultation_cache_proven_v3()'),true);report.checks.push('rollback-restores-exact-policy-and-complete-cache-seal');
 await c.db.exec(revisionPolicyUpgrade(true));await c.db.exec(revisionPolicyUpgrade());assert.deepEqual(await collect(),prior);report.checks.push('idempotent-rollback-and-reapply');
 await owner();await c.db.exec('BEGIN');try{await c.db.exec('ALTER POLICY consultation_revision_read_v2 ON private.consultation_resource_revisions_v2 USING(true)');await assert.rejects(()=>c.db.exec(revisionPolicyUpgrade()),e=>e.message.includes('BASELINE_DRIFT'));}finally{await c.db.exec('ROLLBACK');await owner();}report.checks.push('unreviewed-policy-drift-rejects-reseal');
 report.phase='PASS';
}catch(e){report.phase='FAIL';report.error={code:e.code,message:e.message};process.exitCode=1;}
finally{delete globalThis.__LEOFLOW_REAL_CORE_FACTORY;await c?.db.close();report.all_clusters_stopped=clusters.every(x=>x.stopped);await writeFile(proofPath('native-revision-policy-result.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));}
