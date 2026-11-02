import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {cacheHotPathCandidate,CACHE_CLEAR_SQL} from './build-cache-hot-path.mjs';
import {createNativeRealCore,clusters} from './native-real-core-factory.mjs';
import {proofPath} from './proof-paths.mjs';
const modulePath=process.env.LEOFLOW_TEST_SAFEUPDATE_MODULE;
assert.match(modulePath||'',/^\/private\/tmp\/[-a-zA-Z0-9_/]+\/safeupdate\.so$/,'Explicit locally compiled pg-safeupdate module required');
const report={phase:'running',remote_calls:0,capacity_claim:false,checks:[],extension_source:'eradman/pg-safeupdate@37dbc9c4acf5e2504adf2b218e9c6b41751022f3'};
let db;
try{
 db=await createNativeRealCore();await db.exec('LOAD '+"'"+modulePath+"'");
 const value=async sql=>Object.values((await db.query(sql)).rows[0]||{})[0];
 assert.equal(await value("SELECT current_setting('safeupdate.enabled')"),'on');
 await db.exec(`CREATE SCHEMA private;
 CREATE TABLE private.consultation_cache_settings_v3(singleton boolean PRIMARY KEY,capture_enabled boolean);INSERT INTO private.consultation_cache_settings_v3 VALUES(true,true);
 CREATE TABLE private.consultation_cache_entries_v3(kind text NOT NULL CHECK(kind IN('general_lot','lot','order')),target_id uuid NOT NULL);
 CREATE TABLE private.consultation_resource_revisions_v2(kind text,target_id uuid,transaction_id bigint);
 CREATE FUNCTION private.bump_consultation_revision_v2(text,uuid) RETURNS void LANGUAGE sql AS $$INSERT INTO private.consultation_resource_revisions_v2 VALUES($1,$2,txid_current())$$;
 CREATE TABLE public.mutation(id int PRIMARY KEY,value int);INSERT INTO public.mutation VALUES(1,0);`);
 const candidate=(await cacheHotPathCandidate()).sql;
 const next=candidate.match(/CREATE FUNCTION private\.consultation_cache_invalidate_v3\(\)[\s\S]*?\$f\$;/g);assert.equal(next?.length,1);
 const old=next[0].replaceAll(CACHE_CLEAR_SQL,'DELETE FROM private.consultation_cache_entries_v3;');
 await db.exec(old+`CREATE TRIGGER cache_mutation AFTER UPDATE ON public.mutation FOR EACH STATEMENT EXECUTE FUNCTION private.consultation_cache_invalidate_v3();CREATE TRIGGER cache_truncate AFTER TRUNCATE ON public.mutation FOR EACH STATEMENT EXECUTE FUNCTION private.consultation_cache_invalidate_v3();`);
 await db.exec("BEGIN;INSERT INTO private.consultation_resource_revisions_v2 VALUES('authority','00000000-0000-0000-0000-000000000000',txid_current());SAVEPOINT regression");
 await assert.rejects(()=>db.exec('UPDATE public.mutation SET value=1 WHERE id=1'),e=>e.code==='21000'&&e.message.includes('DELETE requires a WHERE clause'));
 await db.exec('ROLLBACK');report.checks.push('original-authority-invalidation-reproduces-21000-with-real-safeupdate');
 await db.exec(next[0].replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION'));
 for(const operation of ['authority','target','truncate']){
  await db.exec('BEGIN');
  await db.exec("INSERT INTO private.consultation_cache_entries_v3 SELECT kind,'00000000-0000-0000-0000-000000000001' FROM unnest(ARRAY['general_lot','lot','order']) kinds(kind)");
  if(operation==='authority')await db.exec("INSERT INTO private.consultation_resource_revisions_v2 VALUES('authority','00000000-0000-0000-0000-000000000000',txid_current())");
  if(operation==='target')await db.exec("INSERT INTO private.consultation_resource_revisions_v2 VALUES('lot','00000000-0000-0000-0000-000000000001',txid_current())");
  await db.exec(operation==='truncate'?'TRUNCATE public.mutation':'UPDATE public.mutation SET value=value+1 WHERE id=1');
  assert.equal(await value('SELECT count(*)::int FROM private.consultation_cache_entries_v3'),operation==='target'?2:0);
  assert.equal(await value("SELECT current_setting('safeupdate.enabled')"),'on');
  await db.exec('ROLLBACK');report.checks.push(operation+'-invalidation-correct-with-protection-enabled');
 }
 report.invalidator_body_md5=await value("SELECT md5(prosrc) FROM pg_proc WHERE oid='private.consultation_cache_invalidate_v3()'::regprocedure");
 report.candidate_sha256=createHash('sha256').update(candidate).digest('hex');report.phase='PASS';
}catch(e){report.phase='FAIL';report.error={code:e.code,message:e.message};process.exitCode=1;}
finally{await db?.close();report.all_clusters_stopped=clusters.every(c=>c.stopped);await writeFile(proofPath('native-safeupdate-result.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});console.log(JSON.stringify(report));}
