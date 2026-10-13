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
 const beforeMetadata=await metadata();
 await db.exec(await sql('supabase/migrations/20261013044550_collection_processor_indexed_scope.sql'));
 await db.exec(await sql('supabase/migrations/20261013145537_collection_point_context_resolution.sql'));
 expect(await metadata(),beforeMetadata);
 const patched=(await db.query("SELECT pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure) AS definition")).rows[0].definition;
 function candidates(body){const begin=body.indexOf('      SELECT direct_piece.id'),end=body.indexOf('\n    ) candidate',begin);assert.ok(begin>0&&end>begin);return body.slice(begin,end).replaceAll('receipt.tag_lida','p_identifier');}
 for(const [name,body]of[['before',baseline],['after',patched]])await db.exec(`CREATE FUNCTION public.fixture_identifier_${name}(p_identifier text) RETURNS uuid[] LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,private AS $lookup$ SELECT coalesce(array_agg(id ORDER BY id),'{}'::uuid[]) FROM (${candidates(body)}) matches $lookup$;GRANT EXECUTE ON FUNCTION public.fixture_identifier_${name}(text) TO authenticated,service_role,anon;`);
 for(const [name,join]of[['before','LEFT JOIN sector_workspace.production_pieces p ON p.id=i.piece_id'],['after','LEFT JOIN LATERAL(SELECT s.* FROM sector_workspace.production_pieces s WHERE s.id=i.piece_id OFFSET 0)p ON true']])await db.exec(`CREATE FUNCTION public.fixture_piece_join_${name}() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,private AS $join$ SELECT jsonb_agg(jsonb_build_object('ordinal',i.ordinal,'id',p.id,'lot',p.lot_id) ORDER BY i.ordinal) FROM(SELECT * FROM unnest(ARRAY['${oldPiece}'::uuid,'${otherPiece}'::uuid,NULL::uuid,'${oldPiece}'::uuid]) WITH ORDINALITY AS input(piece_id,ordinal))i ${join} $join$;GRANT EXECUTE ON FUNCTION public.fixture_piece_join_${name}() TO authenticated,service_role,anon;`);
 async function outcome(fn,identifier){try{return(await db.query(`SELECT fixture_identifier_${fn}($1) AS ids`,[identifier])).rows[0].ids;}catch(e){return{denied:e.code};}}
 const scenarios=[[admin,A],[admin,B],[admin,null],[operator,A],[operator,B],[operator,null],['00000000-0000-0000-0000-000000000004',B],[null,null,'anon'],[null,null,'service_role'],[null,A,'service_role'],[operator,'not-a-uuid']];
 async function joinOutcome(fn){try{return(await db.query(`SELECT fixture_piece_join_${fn}() AS result`)).rows[0].result;}catch(e){return{denied:e.code};}}
 for(const scenario of scenarios){await scope(...scenario);for(const identifier of ['SHARED','uid_00000001','TAG_OWN','TAG_INACTIVE','TAG_OTHER','ABSENT',"' OR true --"])expect(await outcome('after',identifier),await outcome('before',identifier));expect(await joinOutcome('after'),await joinOutcome('before'));}
 await scope(operator,A);expect(await outcome('after','SHARED'),[oldPiece]);expect(await outcome('after','TAG_OTHER'),[]);expect(await outcome('after','TAG_INACTIVE'),[]);
 await scope(admin,null);expect(await outcome('after','SHARED'),[oldPiece,otherPiece]);
 await db.exec('RESET ROLE');await db.exec(`UPDATE profiles SET active=false WHERE id='${operator}'`);await scope(operator,null);expect(await outcome('after','SHARED'),[]);
 await db.exec('RESET ROLE');expect((await db.query("SELECT has_function_privilege('authenticated','private.process_collection_batch_v3(text,jsonb)','EXECUTE') allowed")).rows,[{allowed:false}]);
 await db.exec(await sql('supabase/migrations/20261013145537_collection_point_context_resolution.sql'));expect(await metadata(),beforeMetadata);
 await db.exec(patched.replace('DECLARE','DECLARE\n  unexpected_probe integer;'));
 await assert.rejects(db.exec(await sql('supabase/migrations/20261013145537_collection_point_context_resolution.sql')),e=>e.message.includes('BASELINE_CHANGED'));checks++;
 await db.exec(patched);
 await db.exec(await sql('supabase/rollbacks/20261013145537_collection_point_context_resolution.sql'));
 await db.exec(await sql('supabase/rollbacks/20261013044550_collection_processor_indexed_scope.sql'));
 expect((await db.query("SELECT md5(pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure)) hash")).rows,[{hash:'d80ba3ea840331e96ae84a7954b9bd87'}]);
 expect(await metadata(),beforeMetadata);
 console.log(JSON.stringify({status:'passed',checks,real_sector_guards:true,lookup_before_after_equivalent:true,processor_acl_preserved:true}));
}finally{await db.close();}
