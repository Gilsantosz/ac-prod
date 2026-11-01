import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createFixture,load} from './fixture.mjs';
import {createNativeMetricsFixture} from './native-fixture.mjs';
import {seedBatchMetrics} from './batch-seed.mjs';
import {validateDashboardBatchManifest,assertDashboardBatchSnapshot,assertDashboardBatchScope,mergeDashboardBatchMetrics} from '../../src/lib/dashboardExternalCompletionPartitions.mjs';

const directory=process.env.LEOFLOW_DASHBOARD_ARTIFACT_DIR||await mkdtemp(join(process.env.RUNNER_TEMP||'/private/tmp','leoflow-dashboard-native-'));
await mkdir(directory,{recursive:true,mode:0o700});
const report={suite:'dashboard-batch-native',scope:'Synthetic PostgreSQL17 calculation, scope and source fencing; no production RLS, HTTP or capacity claim',remote_calls:0,pieces:7000,pieces_per_lot:3500,programmed_steps:7,runs:[],status:'RUNNING'};
const legacy=JSON.parse(await readFile(new URL('./contract.json',import.meta.url),'utf8'));
const contract=JSON.parse(await readFile(new URL('./batch-contract.json',import.meta.url),'utf8'));
let db;
try{
 db=await createFixture(legacy,await createNativeMetricsFixture({artifactDirectory:directory}));
 await db.exec(await load('migrations/'+legacy.migration));
 const {actor,sector}=await seedBatchMetrics(db,{pieces:7000,perLot:3500,steps:7});
 await db.exec(`INSERT INTO public.production_stage_readings SELECT piece,'approved','Corte' FROM batch_seed WHERE g%2=0;
 INSERT INTO public.production_entries(lot_id,approval_status,is_manual,entry_mode,produced,step_code)
 SELECT ('00000000-0000-4000-8000-'||lpad((8880000+g)::text,12,'0'))::uuid,'valid',true,'manual',1,'cut' FROM generate_series(1,104)g;
 ANALYZE;SET jit=off;SET work_mem='3500kB';`);
 const value=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.value;
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('test.sector',$2,false)",[actor,sector]);
 await db.exec('SET ROLE authenticated');
 const range={from:'2026-10-01',to:'2026-10-30'},params=[range.from,range.to];
 let start=performance.now();
 const expected=await value('SELECT public.get_dashboard_external_completion_metrics_v1($1::date,$2::date) value',params);
 report.runs.push({label:'original-v1',ms:performance.now()-start,operations:expected.coverage.additive_piece_stage_operations});
 assert.equal(expected.coverage.additive_piece_stage_operations,3500*7+3500*3-3500);
 await db.exec('RESET ROLE');await db.exec(await load('migrations/'+contract.migration));
 assert.equal((await value('SELECT public.get_dashboard_external_completion_release_v2() value')).ready,true);
 await db.exec("SET statement_timeout='8s';SET ROLE authenticated");
 const manifest=async()=>validateDashboardBatchManifest(await value('SELECT public.get_dashboard_external_completion_manifest_v2($1::date,$2::date) value',params),range,sector);
 const part=async batch=>value('SELECT public.get_dashboard_external_completion_batch_v2($1::date,$2::date,$3::uuid) value',[...params,batch.id]);
 start=performance.now();let requestStart=performance.now();const first=await manifest();
 const requestMs=[performance.now()-requestStart],parts=[];
 assert.equal(first.batches.length,2);
 for(const batch of first.batches){requestStart=performance.now();const item=await part(batch);assertDashboardBatchScope(batch,item);parts.push(item);requestMs.push(performance.now()-requestStart);}
 requestStart=performance.now();assertDashboardBatchSnapshot(first,await manifest());requestMs.push(performance.now()-requestStart);
 assert.deepEqual(mergeDashboardBatchMetrics(first,parts),expected,'entire JSON agrees, including B1, overlap, metadata, warnings, dimensions and provenance');
 report.runs.push({label:'complete-batch-v2',ms:performance.now()-start,request_ms:requestMs,batches:2,full_json_equal:true,outer_statement_timeout:'8s'});
 // Separate connections prove the fence observes a real committed source change.
 const writer=await db.createFixtureConnection();
 const before=await manifest();
 await writer.exec("UPDATE private.external_packaging_decisions SET processed_at=processed_at+interval '1 second' WHERE id=(SELECT min(id) FROM private.external_packaging_decisions)");
 const after=await manifest();assert.throws(()=>assertDashboardBatchSnapshot(before,after),e=>e.code==='40001');
 report.committed_timestamp_fence=true;
 const scoped=await manifest(),batch=scoped.batches[0];
 await writer.query("UPDATE private.ws_ownership SET sector_id=$1 WHERE relation_name='production_pieces' AND resource_id=(SELECT min(id::text) FROM public.production_pieces WHERE pcp_import_batch_id=$2::uuid)",['00000000-0000-4000-8000-000000000011',batch.id]);
 const changed=await part(batch);assert.throws(()=>assertDashboardBatchScope(batch,changed),e=>e.code==='40001');
 await writer.query("UPDATE private.ws_ownership SET sector_id=$1 WHERE relation_name='production_pieces'",[sector]);
 assertDashboardBatchSnapshot(scoped,await manifest());
 report.committed_scope_flap_fence=true;
 await db.exec('RESET ROLE');await db.exec(await load('rollbacks/'+contract.migration));await db.exec(await load('migrations/'+contract.migration));
 assert.equal((await value('SELECT public.get_dashboard_external_completion_release_v2() value')).ready,true);
 report.rollback_reapply=true;report.status='PASS';
}catch(error){report.status='FAIL';report.error={name:error.name,code:error.code||null,message:error.message};throw error;
}finally{if(db)await db.close();report.cluster_stopped=db?.fixtureState.stopped===true||db?.fixtureState.transport==='explicit empty CI localhost hr_fixture';await writeFile(join(directory,'batch-native.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});console.log(JSON.stringify({...report,artifact_directory:directory}));}
