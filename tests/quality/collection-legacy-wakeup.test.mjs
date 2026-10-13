import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {PGlite}=await import(process.env.PGLITE_MODULE);
const db=new PGlite();let checks=0;
try{
 await db.exec(`CREATE SCHEMA private;CREATE TABLE public.coletas_producao(status_sincronizacao text,pipeline_version integer);CREATE TABLE private.fixture_wakes(source text,limit_value integer);
 CREATE FUNCTION private.wake_collection_inbox_worker(text,integer) RETURNS bigint LANGUAGE plpgsql AS $$BEGIN INSERT INTO private.fixture_wakes VALUES($1,$2);RETURN 1;END;$$;`);
 await db.exec(await readFile(new URL('./collection-notify-legacy-baseline.sql',import.meta.url),'utf8'));
 await db.exec(`CREATE TRIGGER fixture_notify AFTER INSERT ON public.coletas_producao REFERENCING NEW TABLE AS new_collection_rows FOR EACH STATEMENT EXECUTE FUNCTION private.notify_collection_inbox_worker();`);
 const metadata=async()=>(await db.query("SELECT proowner,proacl,proconfig,prosecdef FROM pg_proc WHERE oid='private.notify_collection_inbox_worker()'::regprocedure")).rows;
 const before=await metadata();
 const definition=async()=>(await db.query("SELECT pg_get_functiondef('private.notify_collection_inbox_worker()'::regprocedure) definition")).rows[0].definition;
 const original=await definition();
 await db.exec(await readFile(new URL('../../supabase/migrations/20261013180100_collection_legacy_wakeup_isolation.sql',import.meta.url),'utf8'));
 assert.deepEqual(await metadata(),before);checks++;
 for(const [values,expected] of [
  ["('recebida',3)",0],
  ["('recebida',2)",1],
  ["('recebida',NULL)",1],
  ["('recebida',3),('recebida',2),('recebida',NULL)",1],
  ["('sincronizada',3),('processando',2)",0],
 ]){
  await db.exec('DELETE FROM private.fixture_wakes');await db.exec('INSERT INTO public.coletas_producao VALUES'+values);
  assert.equal((await db.query('SELECT count(*)::int n FROM private.fixture_wakes')).rows[0].n,expected);checks++;
 }
 const optimized=await definition();
 await db.exec(await readFile(new URL('../../supabase/migrations/20261013180100_collection_legacy_wakeup_isolation.sql',import.meta.url),'utf8'));
 assert.equal(await definition(),optimized);checks++;
 await db.exec(optimized.replace('RETURN NULL;','PERFORM 1;RETURN NULL;'));
 await assert.rejects(db.exec(await readFile(new URL('../../supabase/migrations/20261013180100_collection_legacy_wakeup_isolation.sql',import.meta.url),'utf8')),e=>e.message.includes('BASELINE_CHANGED'));checks++;
 await assert.rejects(db.exec(await readFile(new URL('../../supabase/rollbacks/20261013180100_collection_legacy_wakeup_isolation.sql',import.meta.url),'utf8')),e=>e.message.includes('ROLLBACK_DRIFT'));checks++;
 await db.exec(optimized);await db.exec(await readFile(new URL('../../supabase/rollbacks/20261013180100_collection_legacy_wakeup_isolation.sql',import.meta.url),'utf8'));
 assert.equal(await definition(),original);checks++;assert.deepEqual(await metadata(),before);checks++;
 console.log(JSON.stringify({passed:true,checks,legacyAndUnversionedPreserved:true,v3DoesNotWakeLegacy:true,mixedStatementWakesOnce:true,metadataPreserved:true}));
}finally{await db.close();}
