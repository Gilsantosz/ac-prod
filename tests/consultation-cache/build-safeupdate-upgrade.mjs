import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {guardedCandidate} from './build-guarded-candidate.mjs';
import {CACHE_CLEAR_SQL} from './build-cache-hot-path.mjs';
const md5=s=>createHash('md5').update(s).digest('hex');
const literal=s=>"'"+s.replaceAll("'","''")+"'";
export async function safeupdateUpgrade(){
 const next=await guardedCandidate(),prior=next.replaceAll(CACHE_CLEAR_SQL,'DELETE FROM private.consultation_cache_entries_v3;');
 const names=['consultation_cache_invalidate_v3','consultation_cache_activate_v3'];
 const functions=names.map(name=>{
  const expression=new RegExp('CREATE FUNCTION private\\.'+name+'\\(\\)[\\s\\S]*?\\$f\\$;','g');
  const old=prior.match(expression),updated=next.match(expression);assert.equal(old?.length,1);assert.equal(updated?.length,1);
  return {name:'private.'+name+'()',before:md5(old[0].match(/AS \$f\$([\s\S]*?)\$f\$/)[1]),after:md5(updated[0].match(/AS \$f\$([\s\S]*?)\$f\$/)[1]),sql:updated[0].replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION')};
 });
 return `-- Atomic upgrade of only the two approved cache eviction functions.
-- No protection, authorization, business table, grant or runtime limit changes.
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $safeupdate_upgrade$
DECLARE before_catalog jsonb; expected_catalog jsonb; actual_catalog jsonb; changed jsonb; row record; slot integer;
BEGIN
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE state NOT IN('completed','failed','conflict','stopped'))
 OR EXISTS(SELECT 1 FROM private.file_job_context_v1) THEN RAISE EXCEPTION 'CACHE_SAFEUPDATE_DRAIN_REQUIRED'; END IF;
 IF NOT private.consultation_cache_proven_v3() THEN RAISE EXCEPTION 'CACHE_SAFEUPDATE_BASELINE_DRIFT'; END IF;
 before_catalog:=private.consultation_cache_semantic_v3(private.consultation_cache_catalog_v3());
 changed:=${literal(JSON.stringify(functions.map(({name,before,after})=>({name,before,after}))))}::jsonb;
 FOR row IN SELECT * FROM jsonb_to_recordset(changed) x(name text,before text,after text) LOOP
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure(row.name)) IS DISTINCT FROM row.before THEN RAISE EXCEPTION 'CACHE_SAFEUPDATE_SOURCE_DRIFT: %',row.name; END IF;
 END LOOP;
 ${functions.map(f=>'EXECUTE $new_function$'+f.sql+'$new_function$;').join('\n ')}
 SELECT jsonb_set(before_catalog,'{functions}',jsonb_agg(CASE WHEN c.value IS NOT NULL THEN jsonb_set(f.value,'{source}',c.value->'after') ELSE f.value END ORDER BY f.ordinality))
 INTO expected_catalog FROM jsonb_array_elements(before_catalog->'functions') WITH ORDINALITY f(value,ordinality)
 LEFT JOIN LATERAL(SELECT value FROM jsonb_array_elements(changed) WHERE value->>'name'=f.value->>'signature') c ON true;
 actual_catalog:=private.consultation_cache_semantic_v3(private.consultation_cache_catalog_v3());
 IF actual_catalog IS DISTINCT FROM expected_catalog THEN RAISE EXCEPTION 'CACHE_SAFEUPDATE_UNEXPECTED_CATALOG_CHANGE'; END IF;
 UPDATE private.consultation_cache_contract_v3 SET expected=private.consultation_cache_catalog_v3() WHERE singleton;
 IF NOT private.consultation_cache_proven_v3() THEN RAISE EXCEPTION 'CACHE_SAFEUPDATE_POSTFLIGHT_FAILED'; END IF;
 -- Make previously cached authority data inaccessible in this transaction.
 PERFORM private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');
 ${CACHE_CLEAR_SQL}
END $safeupdate_upgrade$;
NOTIFY pgrst,'reload schema';
`;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const sql=await safeupdateUpgrade(),path=new URL('./generated/safeupdate-upgrade.sql',import.meta.url);
 if(process.argv[2]==='--check')assert.equal(await readFile(path,'utf8'),sql);else{assert.equal(process.argv.length,2);await writeFile(path,sql);}
 console.log(JSON.stringify({safeupdate_upgrade_sha256:createHash('sha256').update(sql).digest('hex')}));
}
