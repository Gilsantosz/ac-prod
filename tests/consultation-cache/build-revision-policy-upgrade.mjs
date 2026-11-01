import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

export const REVISION_POLICY_QUAL=`(SELECT public.can_view_order_consultation())
 AND (SELECT private.ws_requested_sector()) IS NOT NULL
 AND private.sector_can_read((SELECT private.ws_requested_sector()))
 AND (kind='authority' OR CASE WHEN kind IN('general_lot','lot','order')
 THEN private.consultation_target_exists_v2(kind,target_id) ELSE false END)`;
const originalMd5='512358ba92251da4f06c7950f37b40b8';
export function revisionPolicyUpgrade(rollback=false){return `-- Avoid planning all three parent RLS trees for each revision poll.
-- The existing INVOKER helper reads the same public parent and workspace
-- predicate on every call. No authorization result is stored or memoized.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $revision_policy$
DECLARE before_catalog jsonb; expected_catalog jsonb; actual_catalog jsonb;
 before_policy jsonb; after_policy jsonb; prior record; slot integer; old_qual text;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'REVISION_PLAN_OWNER_REQUIRED'; END IF;
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE state NOT IN('completed','failed','conflict','stopped'))
 OR EXISTS(SELECT 1 FROM private.file_job_context_v1) THEN RAISE EXCEPTION 'REVISION_PLAN_DRAIN_REQUIRED'; END IF;
 IF NOT private.consultation_cache_proven_v3() OR NOT private.file_job_context_trusted_v1()
 THEN RAISE EXCEPTION 'REVISION_PLAN_BASELINE_DRIFT'; END IF;
 LOCK TABLE private.consultation_resource_revisions_v2 IN SHARE ROW EXCLUSIVE MODE;
 before_catalog:=private.consultation_cache_semantic_v3(private.consultation_cache_catalog_v3());
 SELECT e INTO STRICT before_policy FROM jsonb_array_elements(before_catalog->'policies') e
 WHERE e->>'name'='consultation_revision_read_v2' AND e->>'table'='private.consultation_resource_revisions_v2';
 SELECT * INTO prior FROM private.file_job_contract_journal_v1 WHERE name='consultation_revision_read_plan_v2' FOR UPDATE;
 ${rollback?`IF prior.name IS NULL OR prior.before_snapshot IS NULL OR prior.after_snapshot IS NULL
 OR md5(prior.before_snapshot->>'qual')<>'${originalMd5}' THEN RAISE EXCEPTION 'REVISION_PLAN_ROLLBACK_JOURNAL_DRIFT'; END IF;
 IF before_policy=prior.before_snapshot THEN RETURN; END IF;
 IF before_policy IS DISTINCT FROM prior.after_snapshot THEN RAISE EXCEPTION 'REVISION_PLAN_ROLLBACK_POLICY_DRIFT'; END IF;
 old_qual:=prior.before_snapshot->>'qual';`:`IF prior.name IS NOT NULL THEN
  IF prior.before_snapshot IS NULL OR prior.after_snapshot IS NULL OR md5(prior.before_snapshot->>'qual')<>'${originalMd5}' THEN RAISE EXCEPTION 'REVISION_PLAN_JOURNAL_DRIFT'; END IF;
  IF before_policy=prior.after_snapshot THEN RETURN; END IF;
  IF before_policy IS DISTINCT FROM prior.before_snapshot THEN RAISE EXCEPTION 'REVISION_PLAN_REAPPLY_DRIFT'; END IF;
 END IF;
 IF md5(before_policy->>'qual')<>'${originalMd5}' THEN RAISE EXCEPTION 'REVISION_PLAN_POLICY_DRIFT'; END IF;`}
 IF md5(pg_get_functiondef('private.consultation_target_exists_v2(text,uuid)'::regprocedure))<>'1f1797b6cd1e7671162cb49aed95cfdc'
 OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='private.consultation_target_exists_v2(text,uuid)'::regprocedure AND NOT prosecdef AND provolatile='s')
 THEN RAISE EXCEPTION 'REVISION_PLAN_INVOKER_HELPER_DRIFT'; END IF;
 ${rollback?`EXECUTE format('ALTER POLICY consultation_revision_read_v2 ON private.consultation_resource_revisions_v2 USING (%s)',old_qual);`:`ALTER POLICY consultation_revision_read_v2 ON private.consultation_resource_revisions_v2 USING(${REVISION_POLICY_QUAL});`}
 actual_catalog:=private.consultation_cache_semantic_v3(private.consultation_cache_catalog_v3());
 SELECT e INTO STRICT after_policy FROM jsonb_array_elements(actual_catalog->'policies') e
 WHERE e->>'name'='consultation_revision_read_v2' AND e->>'table'='private.consultation_resource_revisions_v2';
 IF after_policy-'qual' IS DISTINCT FROM before_policy-'qual' THEN RAISE EXCEPTION 'REVISION_PLAN_POLICY_METADATA_DRIFT'; END IF;
 ${rollback?`IF after_policy IS DISTINCT FROM prior.before_snapshot THEN RAISE EXCEPTION 'REVISION_PLAN_ROLLBACK_POSTFLIGHT_DRIFT'; END IF;`:`IF prior.after_snapshot IS NOT NULL AND after_policy IS DISTINCT FROM prior.after_snapshot THEN RAISE EXCEPTION 'REVISION_PLAN_REAPPLY_POSTFLIGHT_DRIFT'; END IF;`}
 SELECT jsonb_set(before_catalog,'{policies}',jsonb_agg(CASE WHEN e->>'name'='consultation_revision_read_v2' AND e->>'table'='private.consultation_resource_revisions_v2'
 THEN jsonb_set(e,'{qual}',after_policy->'qual') ELSE e END ORDER BY ordinality)) INTO expected_catalog
 FROM jsonb_array_elements(before_catalog->'policies') WITH ORDINALITY entries(e,ordinality);
 IF actual_catalog IS DISTINCT FROM expected_catalog THEN RAISE EXCEPTION 'REVISION_PLAN_UNEXPECTED_CATALOG_CHANGE'; END IF;
 UPDATE private.consultation_cache_contract_v3 SET expected=private.consultation_cache_catalog_v3() WHERE singleton;
 IF NOT private.consultation_cache_proven_v3() OR NOT private.file_job_context_trusted_v1()
 THEN RAISE EXCEPTION 'REVISION_PLAN_POSTFLIGHT_DRIFT'; END IF;
 ${rollback?'':`IF prior.name IS NULL THEN INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot,after_snapshot)
 VALUES('consultation_revision_read_plan_v2',before_policy,after_policy); ELSE UPDATE private.file_job_contract_journal_v1 SET after_snapshot=after_policy WHERE name='consultation_revision_read_plan_v2'; END IF;`}
 PERFORM private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');
 DELETE FROM private.consultation_cache_entries_v3 WHERE kind IN('general_lot','lot','order');
END $revision_policy$;
NOTIFY pgrst,'reload schema';
COMMIT;
`;}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 for(const [path,rollback]of [['../../supabase/migrations/20261101230000_consultation_cache_revision_read_plan_v2.sql',false],['../../supabase/rollbacks/20261101230000_consultation_cache_revision_read_plan_v2.sql',true]]){
  const url=new URL(path,import.meta.url),sql=revisionPolicyUpgrade(rollback);
  if(process.argv[2]==='--check')assert.equal(await readFile(url,'utf8'),sql);else{assert.equal(process.argv.length,2);await writeFile(url,sql);}
 }
}
