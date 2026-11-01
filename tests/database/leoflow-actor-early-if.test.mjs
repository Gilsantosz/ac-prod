import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const root=new URL('../../',import.meta.url);
const read=p=>readFile(new URL(p,root),'utf8');
const live=JSON.parse(await read('tests/database/fixtures/leoflow-consultation-workspace-live.json'));
const migration=await read('supabase/migrations/20261030151951_actor_early_if_capacity_v3.sql');
const candidates=migration.match(/CREATE OR REPLACE FUNCTION private\.file_job_(?:actor|sector)_v1\(\)[\s\S]*?\$function\$;/g);
assert.equal(candidates.length,2);
const db=new PGlite();let checks=0;const timings=[];
const equal=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
const value=async sql=>Object.values((await db.query(sql)).rows[0])[0];
const actor='10000000-0000-4000-8000-000000000001',owner='10000000-0000-4000-8000-000000000002',sector='10000000-0000-4000-8000-000000000003',job='10000000-0000-4000-8000-000000000004',token='10000000-0000-4000-8000-000000000005';
await db.exec(`CREATE ROLE authenticated;CREATE SCHEMA auth;CREATE SCHEMA private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
CREATE TABLE private.file_jobs_v1(id uuid PRIMARY KEY,created_by uuid,sector_id uuid,execution_token uuid,lease_until timestamptz,state text);
CREATE TABLE private.file_job_context_v1(txid bigint PRIMARY KEY,job_id uuid,execution_token uuid);
CREATE FUNCTION private.file_job_context_trusted_v1() RETURNS boolean LANGUAGE plpgsql STABLE AS $$BEGIN
 IF current_setting('test.trust',true)='error' THEN RAISE EXCEPTION 'TRUSTED_BRANCH_EXECUTED';END IF;
 RETURN coalesce(current_setting('test.trust',true)='true',false);END$$;
GRANT USAGE ON SCHEMA auth,private TO authenticated;`);
const names=['private.file_job_actor_v1()','private.file_job_sector_v1()'];
const installBefore=async()=>{for(const name of names)await db.exec(live.functions.find(x=>x.identity===name).definition);};
await installBefore();
await db.exec('REVOKE ALL ON FUNCTION private.file_job_actor_v1(),private.file_job_sector_v1() FROM PUBLIC;GRANT EXECUTE ON FUNCTION private.file_job_actor_v1() TO authenticated');
const metaSql="SELECT proname,to_jsonb(p)-'prosrc'-'prolang' catalog FROM pg_proc p WHERE p.oid IN('private.file_job_actor_v1()'::regprocedure,'private.file_job_sector_v1()'::regprocedure) ORDER BY proname";
const beforeMeta=(await db.query(metaSql)).rows;
async function scenario(name,uid,seed,trust='true'){
 const values=[];
 for(const phase of ['before','after']){
  await installBefore();if(phase==='after')for(const sql of candidates)await db.exec(sql);
  await db.exec('BEGIN;TRUNCATE private.file_jobs_v1,private.file_job_context_v1');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('test.trust',$2,true)",[uid||'',trust]);
  if(seed)await seed();
  try{values.push((await db.query('SELECT private.file_job_actor_v1() actor,private.file_job_sector_v1() sector')).rows[0]);}
  catch(error){values.push({error:error.message,code:error.code});}
  await db.exec('ROLLBACK');
 }
 equal(values[1],values[0],name+' preserves canonical result or error');return values[1];
}
const seed=async(options={})=>{
 await db.query("INSERT INTO private.file_jobs_v1 VALUES($1,$2,$3,$4,clock_timestamp()+($5::integer*interval '1 second'),$6)",[job,owner,sector,options.jobToken||token,options.ttl??60,options.state||'processing']);
 await db.query('INSERT INTO private.file_job_context_v1 VALUES(txid_current()+$1::integer,$2,$3)',[options.oldTx?1:0,job,options.contextToken||token]);
};
equal(await scenario('real UID without context',actor,null,'error'),{actor,sector:null},'real UID returns immediately and never validates a headless context');
equal(await scenario('real UID wins over matching private worker context',actor,()=>seed(),'error'),{actor,sector:null},'private context cannot replace real UID or selected sector');
equal(await scenario('headless without context',null,null),{actor:null,sector:null},'absence remains denied');
for(const state of ['processing','validating'])equal(await scenario('headless matching '+state,null,()=>seed({state})),{actor:owner,sector},'valid trusted job derives its saved actor and sector');
for(const [name,options,trust]of [['expired lease',{ttl:-60},'true'],['wrong context token',{contextToken:actor},'true'],['wrong job token',{jobToken:actor},'true'],['stale transaction',{oldTx:true},'true'],['queued state',{state:'queued'},'true'],['completed state',{state:'completed'},'true'],['failed state',{state:'failed'},'true'],['untrusted schema',{},'false']])equal(await scenario(name,null,()=>seed(options),trust),{actor:null,sector:null},name+' remains denied');
equal((await scenario('trusted guard failure propagates',null,()=>seed(),'error')).error,'TRUSTED_BRANCH_EXECUTED','worker path does not bypass the trusted schema guard');
for(const sql of candidates)await db.exec(sql);
equal((await db.query(metaSql)).rows,beforeMeta,'OIDs, owner, ACL, config, volatility, return types and all remaining pg_proc metadata preserved');
await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[actor]);
await db.exec('SET ROLE authenticated');
equal(await value('SELECT private.file_job_actor_v1()'),actor,'authenticated retains only the existing actor function grant');
await assert.rejects(db.query('SELECT private.file_job_sector_v1()'),error=>error.code==='42501');checks++;
await db.exec('RESET ROLE');
for(const name of names){for(const phase of ['before','after']){await installBefore();if(phase==='after')for(const sql of candidates)await db.exec(sql);await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('test.trust','error',false)",[actor]);const started=performance.now();const count=await value('SELECT count('+name+') FROM generate_series(1,20000)');equal(Number(count),name===names[0]?20000:0,'benchmark evaluates identical values');timings.push({name,phase,calls:20000,ms:performance.now()-started});}}
const report={checks,engine:'PGlite/PostgreSQL',migration_sha256:createHash('sha256').update(migration).digest('hex'),timings,limits:'Local helper semantics and repeated-call timings; no Supabase concurrency or capacity claim.'};
if(process.env.LEOFLOW_WRITE_EVIDENCE==='1')await writeFile(new URL('docs/performance/evidence-20261029-100-machines/actor-early-if-local.json',root),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report));await db.close();
