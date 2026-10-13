import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {PGlite}=await import(process.env.PGLITE_MODULE||new URL('../../node_modules/@electric-sql/pglite/dist/index.js',import.meta.url).href),db=new PGlite(),root=new URL('../../',import.meta.url);
const sql=p=>readFile(new URL(p,root),'utf8');let checks=0;
const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
try{
 await db.exec(await sql('tests/sectors/workspace-fixture.sql'));
 await db.exec(`CREATE TABLE public.coletas_producao(id uuid PRIMARY KEY);CREATE TABLE private.collection_immediate_context_v3(backend_pid integer,transaction_id xid8,auth_user_id uuid,receipt_id uuid);ALTER TABLE private.collection_immediate_context_v3 ENABLE ROW LEVEL SECURITY;CREATE FUNCTION private.collection_immediate_context_active_v3() RETURNS boolean LANGUAGE sql AS $$SELECT false$$;REVOKE ALL ON FUNCTION private.collection_immediate_context_active_v3() FROM PUBLIC,anon,authenticated,service_role;
 CREATE TABLE private.collection_pipeline_flags(flag_name text PRIMARY KEY,enabled boolean,rollout_scope jsonb);INSERT INTO private.collection_pipeline_flags VALUES('collection_pipeline_v3_ingress',true,'{"all":true,"immediate_rpc":"ingest_collection_batch_immediate_v3","immediate_max_events":5}');
 CREATE FUNCTION public.get_public_collection_runtime_health() RETURNS jsonb LANGUAGE sql AS $$SELECT '{"ready":true}'::jsonb$$;
 CREATE TABLE private.collection_immediate_release_snapshot_v1(singleton boolean PRIMARY KEY,expected_audit_function_hash text);INSERT INTO private.collection_immediate_release_snapshot_v1 VALUES(true,'848b098af192e15b54d5d22fc2673b19');`);
 await db.exec(await sql('tests/quality/collection-immediate-baseline.sql'));
 await db.exec("REVOKE ALL ON FUNCTION public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb) TO authenticated;");
 await db.exec(await sql('tests/quality/collection-immediate-audit-baseline.sql'));
 await db.exec("REVOKE ALL ON FUNCTION private.audit_collection_immediate_release_v1() FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION private.audit_collection_immediate_release_v1() TO service_role;");
 await db.exec(`CREATE FUNCTION private.refresh_collection_immediate_release_snapshot_v1() RETURNS jsonb LANGUAGE plpgsql AS $$DECLARE p jsonb;BEGIN p:=private.audit_collection_immediate_release_v1();RETURN jsonb_set(p,'{ready}',to_jsonb(coalesce((p->>'ready')::boolean,false) AND md5(pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure))=(SELECT expected_audit_function_hash FROM private.collection_immediate_release_snapshot_v1 WHERE singleton IS TRUE)),true);END;$$;`);
 const metadata=async()=>(await db.query("SELECT oid,proowner,proacl,proconfig,prosecdef FROM pg_proc WHERE oid IN('public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)'::regprocedure,'private.audit_collection_immediate_release_v1()'::regprocedure) ORDER BY oid")).rows;
 const before=await metadata();eq((await db.query("SELECT private.refresh_collection_immediate_release_snapshot_v1()->>'ready' ready")).rows,[{ready:'true'}]);
 await db.exec(await sql('supabase/migrations/20261013053824_collection_immediate_bounded_response.sql'));eq(await metadata(),before);
 const flags=(await db.query('SELECT private.refresh_collection_immediate_release_snapshot_v1() p')).rows[0].p;eq(flags.ready,true);eq(Object.values(flags.schema_flags).every(v=>v===true),true);eq(Object.keys(flags.schema_flags).length,9);
 await db.exec(await sql('supabase/migrations/20261013053824_collection_immediate_bounded_response.sql'));eq(await metadata(),before);
 eq((await db.query("SELECT has_function_privilege('anon','public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)','EXECUTE') allowed,has_function_privilege('service_role','public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)','EXECUTE') service_allowed")).rows,[{allowed:false,service_allowed:false}]);
 await db.exec(await sql('supabase/rollbacks/20261013053824_collection_immediate_bounded_response.sql'));eq(await metadata(),before);eq((await db.query("SELECT private.refresh_collection_immediate_release_snapshot_v1()->>'ready' ready")).rows,[{ready:'true'}]);
 await db.exec(await sql('supabase/migrations/20261013053824_collection_immediate_bounded_response.sql'));
 await db.exec("UPDATE private.collection_immediate_release_snapshot_v1 SET expected_audit_function_hash='unknown' WHERE singleton IS TRUE");eq((await db.query("SELECT private.refresh_collection_immediate_release_snapshot_v1()->>'ready' ready")).rows,[{ready:'false'}]);
 await db.exec(await sql('tests/quality/collection-immediate-baseline.sql'));eq((await db.query("SELECT private.refresh_collection_immediate_release_snapshot_v1()->>'ready' ready")).rows,[{ready:'false'}]);
 console.log(JSON.stringify({status:'passed',checks,real_immediate_audit:true,all_nine_controls_preserved:true,unapproved_signature_denied:true}));
}finally{await db.close();}
