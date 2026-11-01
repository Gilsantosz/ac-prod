import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {buildDashboardBatchReadSql} from './dashboard-batch-read-source.mjs';

// Reproducible, connection-free generation from the shipped calculation.
const root=fileURLToPath(new URL('../../',import.meta.url));
const read=path=>readFile(resolve(root,path),'utf8');
const md5=body=>createHash('md5').update(body).digest('hex');
const migrationVersion='20261101023749';
const filename=`${migrationVersion}_admin_completion_batch_reads_v2.sql`;
const old=await read('supabase/migrations/20261021032712_admin_completion_dashboard_metrics.sql');
const source=old.slice(old.indexOf('CREATE OR REPLACE FUNCTION private.dashboard_external_completion_metrics_v1('),old.indexOf('$function$;',old.indexOf('CREATE OR REPLACE FUNCTION private.dashboard_external_completion_metrics_v1('))+12);
const empty=JSON.parse(await read('tests/fixtures/dashboard-audit-empty.json'));
const generated=buildDashboardBatchReadSql(source,empty);
const legacy=JSON.parse(await read('tests/admin-completion-metrics/batch-legacy-contract.json'));
const parseSignature=signature=>{
 const [,name,types]=signature.match(/^(.+)\((.*)\)$/);
 const dot=name.lastIndexOf('.');
 return {schema:dot<0?'public':name.slice(0,dot),name:name.slice(dot+1),arguments:types.split(',').filter(Boolean).join(', ')};
};
const expected=legacy.map(item=>({...item,...parseSignature(item.signature)}));
for(const match of generated.sql.matchAll(/CREATE(?: OR REPLACE)? FUNCTION\s+([\w.]+)\(([^)]*)\)\s*RETURNS jsonb[\s\S]*?AS (\$[a-z_]+\$)([\s\S]*?)\3;/gi)){
 const [,name,args,,body]=match;
 const signature=name+'('+args.split(',').map(arg=>arg.trim().split(/\s+/).at(-1)).join(',')+')';
 const isPrivate=name.startsWith('private.');
 expected.push({signature,...parseSignature(signature),body_md5:md5(body),language:isPrivate?'plpgsql':'sql',prosecdef:isPrivate,provolatile:'s',proisstrict:false,proretset:false,proparallel:'u',proconfig:isPrivate?['search_path=pg_catalog','statement_timeout=20s','plan_cache_mode=force_generic_plan']:['search_path=pg_catalog'],owner:'postgres',acl:'{postgres=X/postgres,authenticated=X/postgres}',returns:'jsonb'});
}
assert.equal(expected.length,9,'all five legacy and four additive functions must be sealed');
const metadataSql=`WITH expected AS (
 SELECT * FROM jsonb_to_recordset($release_metadata$${JSON.stringify(expected)}$release_metadata$::jsonb)
 AS x(schema text,name text,arguments text,body_md5 text,language text,prosecdef boolean,provolatile text,proisstrict boolean,proretset boolean,proparallel text,proconfig text[],owner text,acl text,returns text)
), functions_ready AS (
 SELECT NOT EXISTS(SELECT 1 FROM expected e WHERE NOT EXISTS(
 SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
 WHERE n.nspname=e.schema AND p.proname=e.name AND oidvectortypes(p.proargtypes)=e.arguments
 AND md5(p.prosrc)=e.body_md5 AND l.lanname=e.language AND p.prosecdef=e.prosecdef AND p.provolatile::text=e.provolatile
 AND p.proisstrict=e.proisstrict AND p.proretset=e.proretset AND p.proparallel::text=e.proparallel
 AND p.prokind='f' AND NOT p.proleakproof AND p.prorettype::regtype::text=e.returns
 AND p.proconfig=e.proconfig AND pg_get_userbyid(p.proowner)=e.owner AND p.proacl::text=e.acl)) ready
), cache_ready AS (
 SELECT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='private' AND c.relname='external_completion_decision_projections' AND c.relrowsecurity AND NOT c.relforcerowsecurity
 AND pg_get_userbyid(c.relowner)='postgres'
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner)
 AND NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid)
 AND NOT EXISTS(SELECT 1 FROM pg_attribute col CROSS JOIN LATERAL aclexplode(col.attacl) a WHERE col.attrelid=c.oid AND a.grantee<>c.relowner)) ready
), trigger_ready AS (
 SELECT EXISTS(SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
 WHERE n.nspname='private' AND c.relname='external_packaging_decisions' AND t.tgname='external_completion_decision_projection_refresh'
 AND t.tgenabled='O' AND t.tgtype=21 AND cardinality(t.tgattr::smallint[])=0 AND t.tgqual IS NULL AND t.tgnargs=0
 AND pn.nspname='private' AND p.proname='refresh_external_completion_decision_projection_v1' AND p.pronargs=0) ready
), index_ready AS (
 SELECT EXISTS(SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='private' AND c.relname='external_packaging_history_piece' AND i.indisvalid AND i.indisready
 AND md5(pg_get_indexdef(c.oid))='dc49a478de870ac6a946317933296038') ready
), marker AS (
 SELECT p.* FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname='get_dashboard_external_completion_release_v2' AND p.pronargs=0
)
SELECT jsonb_build_object('ready',f.ready AND c.ready AND t.ready AND i.ready AND
 pg_get_userbyid(m.proowner)='postgres' AND NOT m.prosecdef AND m.provolatile='s' AND NOT m.proretset AND NOT m.proisstrict
 AND m.prokind='f' AND m.proparallel='u' AND NOT m.proleakproof AND m.prorettype='jsonb'::regtype
 AND m.prolang=(SELECT oid FROM pg_language WHERE lanname='sql') AND m.proconfig=ARRAY['search_path=pg_catalog']::text[]
 AND m.proacl::text='{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres}',
 'release_version','20261101_dashboard_external_completion_batch_v2','migration_version','${migrationVersion}',
 'contract','${generated.contract}','marker_body_md5',md5(m.prosrc)) FROM functions_ready f,cache_ready c,trigger_ready t,index_ready i,marker m`;
const markerBody='\n'+metadataSql+'\n';
const markerSignature='public.get_dashboard_external_completion_release_v2()';
const markerSql=`CREATE FUNCTION ${markerSignature} RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $release$${markerBody}$release$;
ALTER FUNCTION ${markerSignature} OWNER TO postgres;
REVOKE ALL ON FUNCTION ${markerSignature} FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION ${markerSignature} TO anon,authenticated;
`;
const newSignatures=[...generated.signatures,markerSignature];
const baselineGuard=old.slice(0,old.indexOf('CREATE OR REPLACE FUNCTION private.dashboard_external_completion_metrics_v1('))
 .replaceAll('ce0f29d113797d32397756e9349cf6ab','922d2731ecb1823d871bf0a59d3bb6cf')
 .replaceAll('ADMIN_COMPLETION_METRICS_','DASHBOARD_BATCH_V2_');
const extraGuard=`DO $additive_guard$
BEGIN
 IF EXISTS(SELECT 1 FROM unnest(ARRAY[${newSignatures.map(s=>"'"+s+"'").join(',')}]) signature WHERE to_regprocedure(signature) IS NOT NULL)
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_ALREADY_EXISTS';END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_index i WHERE i.indexrelid=to_regclass('private.external_packaging_history_piece') AND i.indisvalid AND i.indisready
  AND md5(pg_get_indexdef(i.indexrelid))='dc49a478de870ac6a946317933296038')
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_HISTORY_INDEX_CHANGED';END IF;
 IF EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('private.external_completion_decision_projections') AND relforcerowsecurity)
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_PRIVACY_CHANGED';END IF;
END $additive_guard$;
`;
const afterGuard=`DO $release_guard$
DECLARE marker jsonb;
BEGIN
 marker:=public.get_dashboard_external_completion_release_v2();
 IF marker->'ready' IS DISTINCT FROM 'true'::jsonb OR marker->>'marker_body_md5'<>'${md5(markerBody)}'
 THEN RAISE EXCEPTION 'DASHBOARD_BATCH_V2_RELEASE_CONTRACT_CHANGED';END IF;
END $release_guard$;
`;
const migration=baselineGuard+extraGuard+'-- Additive read APIs only. Existing v1 calculation, facts, flags and RLS remain untouched.\n'+generated.sql+markerSql+afterGuard+"NOTIFY pgrst,'reload schema';\nCOMMIT;\n";
const rollback=`BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
${afterGuard}${[markerSignature,...generated.signatures.filter(s=>s.startsWith('public.')),...generated.signatures.filter(s=>s.startsWith('private.'))].map(s=>`DROP FUNCTION ${s};`).join('\n')}
NOTIFY pgrst,'reload schema';
COMMIT;
`;
const contract={migration:filename,migrationVersion,releaseVersion:'20261101_dashboard_external_completion_batch_v2',contract:generated.contract,markerBody:md5(markerBody),ordering:'unicode-codepoint/1',functions:expected,indexBody:'dc49a478de870ac6a946317933296038'};
for(const [path,content] of [[`supabase/migrations/${filename}`,migration],[`supabase/rollbacks/${filename}`,rollback],['tests/admin-completion-metrics/batch-contract.json',JSON.stringify(contract,null,2)+'\n']]){
 if(process.argv.includes('--check'))assert.equal(await read(path),content,`${path} must match its reviewed generator`);
 else await writeFile(resolve(root,path),content);
}
console.log(`DASHBOARD_BATCH_V2_GENERATION_OK migration=${filename} functions=${expected.length+1}`);
