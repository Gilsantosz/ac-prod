import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const engine=process.env.PGLITE_MODULE||new URL('../../node_modules/@electric-sql/pglite/dist/index.js',import.meta.url).href;
const {PGlite}=await import(engine),db=new PGlite(),root=new URL('../../',import.meta.url);
const sql=p=>readFile(new URL(p,root),'utf8');
let checks=0;
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',admin='00000000-0000-0000-0000-000000000001',operator='00000000-0000-0000-0000-000000000002';
const oldPiece='40000000-0000-0000-0000-000000000001',otherPiece='40000000-0000-0000-0000-000000000002';
const expect=(a,b)=>{assert.deepEqual(a,b);checks++;};
async function scope(user,sector,role='authenticated'){
 await db.exec('RESET ROLE');
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.headers',$3,false)",[user||'',role,sector?JSON.stringify({'x-client-info':`acprod-workspace/1/${sector}`}):'{}']);
 await db.exec(`SET ROLE ${role}`);
}
const metadata=async()=>(await db.query("SELECT proowner,proacl,prosecdef,proconfig FROM pg_proc WHERE oid='private.process_collection_batch_v3(text,jsonb)'::regprocedure")).rows;
try{
 await db.exec(await sql('tests/sectors/workspace-fixture.sql'));
 await db.exec(`ALTER TABLE public.production_pieces ADD COLUMN piece_uid text,ADD COLUMN traceability_code text;
 CREATE TABLE public.production_collection_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),lot_id uuid,cell_name text);
 CREATE TABLE public.production_tags(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),piece_id uuid REFERENCES production_pieces(id),tag_value text,active boolean);
 ALTER TABLE production_tags ENABLE ROW LEVEL SECURITY; CREATE POLICY fixture_original_policy ON production_tags FOR ALL TO authenticated USING(true) WITH CHECK(true);
 GRANT ALL ON production_tags,production_collection_events TO authenticated,service_role;
 UPDATE production_pieces SET piece_uid='UID_'||piece_code,traceability_code='SHARED';
 INSERT INTO production_tags(piece_id,tag_value,active) VALUES('${oldPiece}','TAG_OWN',true),('${oldPiece}','TAG_INACTIVE',false),('${otherPiece}','TAG_OTHER',true);`);
 for(const path of ['20261001135844_sector_profile_grants_editor_v1.sql','20261001171651_sector_workspace_isolation_v1.sql','20261001173446_sector_legacy_import_assignment_v1.sql','20261002130410_sector_workspace_review_guards.sql','20261012013020_workspace_read_scope_performance.sql'])await db.exec(await sql(`supabase/migrations/${path}`));
 const baseline=await sql('tests/quality/collection-processor-lookup-baseline.sql');
 await db.exec(baseline);
 await db.exec("REVOKE ALL ON FUNCTION private.process_collection_batch_v3(text,jsonb) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION private.process_collection_batch_v3(text,jsonb) TO service_role;");
 await db.exec(await sql('tests/quality/collection-ingress-context-baseline.sql'));
 await db.exec('REVOKE ALL ON FUNCTION public.ingest_collection_batch_v3(uuid,uuid,jsonb) FROM PUBLIC,anon,service_role;GRANT EXECUTE ON FUNCTION public.ingest_collection_batch_v3(uuid,uuid,jsonb) TO authenticated');

 await db.exec(await sql('supabase/migrations/20261013044550_collection_processor_indexed_scope.sql'));
 await db.exec(await sql('supabase/migrations/20261013145537_collection_point_context_resolution.sql'));
 const beforeMetadata=await metadata();
 const definition=async()=>(await db.query("SELECT pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure) definition")).rows[0].definition;
 const before=await definition();
 const migration=await sql('supabase/migrations/20261013181500_collection_materialized_decision_input.sql');
 const rollback=await sql('supabase/rollbacks/20261013181500_collection_materialized_decision_input.sql');
 await db.exec(migration); const after=await definition();expect(await metadata(),beforeMetadata);
 const oldStart=before.indexOf('  CREATE TEMP TABLE pg_temp.collection_v3_decision_input');
 const newStart=after.indexOf('  FOR v_item IN\n    WITH decision_input AS MATERIALIZED (');
 expect(before.slice(0,oldStart),after.slice(0,newStart));
 const oldQueryStart=before.indexOf('  WITH messages AS MATERIALIZED (',oldStart);
 const oldQueryEnd=before.indexOf(';\n\n  FOR v_item IN',oldQueryStart);
 const newQueryStart=after.indexOf('  WITH messages AS MATERIALIZED (',newStart);
 const newQueryEnd=after.indexOf('\n    )\n    SELECT *',newQueryStart);
 expect(before.slice(oldQueryStart,oldQueryEnd),after.slice(newQueryStart,newQueryEnd));
 expect(before.slice(before.indexOf('    ORDER BY piece_id NULLS LAST,',oldQueryEnd)),after.slice(after.indexOf('    ORDER BY piece_id NULLS LAST,',newQueryEnd)));
 expect(after.includes('CREATE TEMP TABLE pg_temp.collection_v3_decision_input'),false);
 await db.exec(`CREATE TABLE public.fixture_capture(n integer PRIMARY KEY,value integer);INSERT INTO fixture_capture SELECT i,i FROM generate_series(1,5)i;
 CREATE TABLE public.fixture_resolutions(n integer);
 CREATE FUNCTION public.fixture_resolve(n integer) RETURNS integer LANGUAGE plpgsql VOLATILE AS $$BEGIN INSERT INTO fixture_resolutions VALUES(n);RETURN (SELECT value FROM fixture_capture WHERE fixture_capture.n=$1);END;$$;
 CREATE FUNCTION public.fixture_ordered_materialized() RETURNS jsonb LANGUAGE plpgsql AS $$DECLARE item record;answer jsonb:='[]';BEGIN
 FOR item IN WITH decision_input AS MATERIALIZED(SELECT n,fixture_resolve(n) AS value FROM fixture_capture) SELECT * FROM decision_input ORDER BY n LOOP
 IF(SELECT count(*) FROM fixture_resolutions)<>5 THEN RAISE EXCEPTION 'INPUT_NOT_FULLY_RESOLVED_BEFORE_WRITE';END IF;
 UPDATE fixture_capture SET value=999 WHERE n>item.n;
 answer:=answer||jsonb_build_array(to_jsonb(item));END LOOP;RETURN answer;END;$$;`);
 expect((await db.query('SELECT fixture_ordered_materialized() result')).rows[0].result,[1,2,3,4,5].map(n=>({n,value:n})));
 await db.exec('BEGIN;DELETE FROM fixture_resolutions;UPDATE fixture_capture SET value=n;SELECT fixture_ordered_materialized();DELETE FROM fixture_resolutions;UPDATE fixture_capture SET value=n;SELECT fixture_ordered_materialized();ROLLBACK');checks++;
 await db.exec(migration);expect(await definition(),after);
 await db.exec(after.replace('DECLARE','DECLARE\n unexpected_probe integer;'));
 await assert.rejects(db.exec(migration),e=>e.message.includes('BASELINE_CHANGED'));checks++;
 await assert.rejects(db.exec(rollback),e=>e.message.includes('ROLLBACK_DRIFT'));checks++;
 await db.exec(after);await db.exec(rollback);expect(await definition(),before);expect(await metadata(),beforeMetadata);
 console.log(JSON.stringify({passed:true,checks,allLookupsAndAuthorizationUnchanged:true,allInputsResolvedBeforeFirstWrite:true,orderedDecisionBodyUnchanged:true,noPerRequestDecisionTable:true,exactRollback:true}));
}finally{await db.close();}
