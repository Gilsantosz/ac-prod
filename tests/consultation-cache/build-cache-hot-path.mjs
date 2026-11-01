import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

const hash=(value,algorithm='sha256')=>createHash(algorithm).update(value).digest('hex');
export const HISTORICAL_CANDIDATE_SHA256='b238557a78a7a0089610943558e1a7329b06562f8d765361bc37f3f1513eddb8';
// The Supabase REST role loads pg-safeupdate. Global derived-cache eviction
// must name the allowed resource kinds even when an authority revision changes.
// This preserves complete eviction under the table's existing CHECK constraint.
export const CACHE_CLEAR_SQL="DELETE FROM private.consultation_cache_entries_v3 WHERE kind IN('general_lot','lot','order');";
const catalogPattern=/CREATE FUNCTION private\.consultation_cache_catalog_v3\([\s\S]*?\$f\$;/g;
const one=(source,pattern,label)=>{const values=source.match(pattern)||[];assert.equal(values.length,1,'Expected exactly one '+label);return values[0];};
const historicalSource=await readFile(new URL('./consultation-cache-workspace-candidate.sql',import.meta.url),'utf8');
assert.equal(hash(historicalSource),HISTORICAL_CANDIDATE_SHA256,'Historical prototype changed');
// Only the wrapper changes. SPI may reuse its plan, while the complete SELECT
// still reads every catalog, RLS, role and membership attribute on every call.
export const HOT_PATH_CATALOG_SELECT=one(historicalSource,catalogPattern,'historical cache catalog function').match(/AS \$f\$([\s\S]*?)\$f\$/)[1].trim().replace(/;$/,'');
export const HOT_PATH_CATALOG_BODY=`\nBEGIN\n RETURN (${HOT_PATH_CATALOG_SELECT});\nEND `;
export const HOT_PATH_CATALOG_SQL=`CREATE FUNCTION private.consultation_cache_catalog_v3() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$${HOT_PATH_CATALOG_BODY}$f$;`;
export const HOT_PATH_CATALOG_BODY_MD5=hash(HOT_PATH_CATALOG_BODY,'md5');

// Keep the full scope/catalog proof in the uncorrelated RLS initplan. The
// correlated stamp read stays INVOKER and uses the revision table's own RLS.
export const HOT_PATH_POLICY_SQL=`CREATE POLICY consultation_cache_read_v3 ON private.consultation_cache_entries_v3 FOR SELECT TO authenticated USING(
 CASE WHEN private.consultation_cache_target_v3(consultation_cache_entries_v3.kind,consultation_cache_entries_v3.target_id)
  AND consultation_cache_entries_v3.scope=(SELECT private.consultation_cache_scope_v3())
 THEN consultation_cache_entries_v3.resource_prefix IS NOT NULL
  AND consultation_cache_entries_v3.resource_prefix=(
   coalesce((SELECT r.revision::text FROM private.consultation_resource_revisions_v2 r
    WHERE r.kind=consultation_cache_entries_v3.kind AND r.target_id=consultation_cache_entries_v3.target_id),
    CASE WHEN private.consultation_target_exists_v2(consultation_cache_entries_v3.kind,consultation_cache_entries_v3.target_id) THEN '0'::text END)
   ||'.'||(consultation_cache_entries_v3.scope->>'authority')||'.'||(consultation_cache_entries_v3.scope->>'generation'))
 ELSE false END);`;

export const HOT_PATH_READ_BODY=`
DECLARE result jsonb;before_scope jsonb;current_scope jsonb;actual_prefix text;actual_payload jsonb;normalized jsonb;
 target_lock_key bigint;barrier_acquired boolean:=false;barrier_message text;barrier_detail text;
BEGIN
 normalized:=private.consultation_cache_args_v3(operation,request);
 IF NOT private.consultation_cache_target_v3(kind,target_id) THEN RETURN private.consultation_cache_canonical_v3(operation,kind,target_id,normalized,expected_revision);END IF;
 -- Public RPC admission must remain fail-closed even if the cache's own RLS
 -- policy or table RLS is altered. Do not rely solely on a policy for this proof.
 before_scope:=private.consultation_cache_scope_v3();
 IF before_scope IS NULL THEN RETURN private.consultation_cache_canonical_v3(operation,kind,target_id,normalized,expected_revision);END IF;
 result:=private.consultation_cache_lookup_v3(operation,kind,target_id,normalized);
 IF result IS NULL THEN
  IF operation IN('pieces','missing') AND (private.consultation_cache_revision_v3(kind,target_id)->>'revision') IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'CONSULTATION_REVISION_CHANGED' USING errcode='40001';END IF;
  IF before_scope IS NULL OR pg_column_size(normalized)>1536 THEN RETURN private.consultation_cache_canonical_v3(operation,kind,target_id,normalized,expected_revision);END IF;
  target_lock_key:=hashtextextended('consultation-cache-v3/'||kind||'/'||target_id,0);
  IF NOT pg_try_advisory_xact_lock(target_lock_key) THEN
   -- Wait for the existing publisher, then roll back only this lock acquisition.
   -- The fresh protected hit lookup must not serialize all waiting readers.
   barrier_acquired:=false;
   BEGIN
    PERFORM pg_advisory_xact_lock(target_lock_key);
    barrier_acquired:=true;
    RAISE EXCEPTION USING ERRCODE='ZC001',MESSAGE='CONSULTATION_CACHE_WAIT_BARRIER_RELEASE',DETAIL='consultation-cache-v3/subtransaction-wait/v1';
   EXCEPTION WHEN SQLSTATE 'ZC001' THEN
    GET STACKED DIAGNOSTICS barrier_message=MESSAGE_TEXT,barrier_detail=PG_EXCEPTION_DETAIL;
    IF NOT barrier_acquired OR barrier_message IS DISTINCT FROM 'CONSULTATION_CACHE_WAIT_BARRIER_RELEASE' OR barrier_detail IS DISTINCT FROM 'consultation-cache-v3/subtransaction-wait/v1' THEN RAISE;END IF;
   END;
   result:=private.consultation_cache_lookup_v3(operation,kind,target_id,normalized);
   IF result IS NULL THEN
    -- A different request, failed publisher or invalidated entry is still a miss.
    -- Reacquire the outer transaction mutex before admission/pruning/filling.
    PERFORM pg_advisory_xact_lock(target_lock_key);
    result:=private.consultation_cache_lookup_v3(operation,kind,target_id,normalized);
   END IF;
  ELSE
   result:=private.consultation_cache_lookup_v3(operation,kind,target_id,normalized);
  END IF;
  IF result IS NULL THEN
   current_scope:=private.consultation_cache_scope_v3();
   IF current_scope IS DISTINCT FROM before_scope OR NOT private.consultation_cache_admit_v3(kind,target_id,0)
   THEN RETURN private.consultation_cache_canonical_v3(operation,kind,target_id,normalized,expected_revision);END IF;
   PERFORM private.consultation_cache_prune_v3(kind,target_id);
   BEGIN
    INSERT INTO private.consultation_cache_entries_v3(operation,kind,target_id,request) VALUES(operation,kind,target_id,normalized) ON CONFLICT DO NOTHING;
   EXCEPTION WHEN SQLSTATE 'P0004' THEN RETURN private.consultation_cache_canonical_v3(operation,kind,target_id,normalized,expected_revision);
   END;
   -- A second command gets a fresh snapshot after publication. A stale fill
   -- that raced a committed business mutation is invisible under its stamp.
   result:=private.consultation_cache_lookup_v3(operation,kind,target_id,normalized);
   IF result IS NULL THEN RETURN private.consultation_cache_canonical_v3(operation,kind,target_id,normalized,expected_revision);END IF;
  END IF;
 END IF;
 IF operation IN('pieces','missing') AND result->>'revision' IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION 'CONSULTATION_REVISION_CHANGED' USING errcode='40001';END IF;
 RETURN result;
END `;

export const HOT_PATH_READ_SQL=`CREATE FUNCTION private.consultation_cache_read_v3(operation text,kind text,target_id uuid,request jsonb,expected_revision text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $f$${HOT_PATH_READ_BODY}$f$;`;
export const HOT_PATH_REVISION_BODY=`
BEGIN
 RETURN public.get_order_consultation_revision_v2(kind,target_id);
END `;
export const HOT_PATH_REVISION_SQL=`CREATE FUNCTION private.consultation_cache_revision_v3(kind text,target_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$${HOT_PATH_REVISION_BODY}$f$;`;
export const HOT_PATH_SHA256=hash(HOT_PATH_POLICY_SQL+'\n'+HOT_PATH_READ_SQL+'\n'+HOT_PATH_REVISION_SQL+'\n'+HOT_PATH_CATALOG_SQL);
export const HOT_PATH_READ_BODY_MD5=hash(HOT_PATH_READ_BODY,'md5');
export const HOT_PATH_REVISION_BODY_MD5=hash(HOT_PATH_REVISION_BODY,'md5');
// Canonical pg_get_expr output from PostgreSQL17 under search_path=pg_catalog.
export const HOT_PATH_POLICY_COMPILED_MD5='6d033b1d4461eeb7ceaa15add2362f9c';

const policyPattern=/CREATE POLICY consultation_cache_read_v3 ON private\.consultation_cache_entries_v3[\s\S]*?;/g;
const readPattern=/CREATE FUNCTION private\.consultation_cache_read_v3\([\s\S]*?\$f\$;/g;
const revisionPattern=/CREATE FUNCTION private\.consultation_cache_revision_v3\([\s\S]*?\$f\$;/g;
export function assertHotPathSql(source){
 assert.equal(one(source,policyPattern,'cache SELECT policy'),HOT_PATH_POLICY_SQL,'Candidate policy differs from shared hot path');
 assert.equal(one(source,readPattern,'cache read function'),HOT_PATH_READ_SQL,'Candidate read RPC differs from shared hot path');
 assert.equal(one(source,revisionPattern,'cache revision function'),HOT_PATH_REVISION_SQL,'Candidate revision RPC differs from shared hot path');
 assert.equal(one(source,catalogPattern,'cache catalog function'),HOT_PATH_CATALOG_SQL,'Candidate catalog differs from shared hot path');
 return HOT_PATH_SHA256;
}
export async function cacheHotPathCandidate(){
 const source=await readFile(new URL('./consultation-cache-workspace-candidate.sql',import.meta.url),'utf8');
 assert.equal(hash(source),HISTORICAL_CANDIDATE_SHA256,'Historical prototype changed');
 const oldPolicy=one(source,policyPattern,'historical cache SELECT policy');
 const oldRead=one(source,readPattern,'historical cache read function');
 const oldRevision=one(source,revisionPattern,'historical cache revision function');
 const oldCatalog=one(source,catalogPattern,'historical cache catalog function');
 assert.equal(source.split('DELETE FROM private.consultation_cache_entries_v3;').length,4,'Expected exactly three global cache eviction statements');
 const sql=source.replace(oldPolicy,HOT_PATH_POLICY_SQL).replace(oldRead,HOT_PATH_READ_SQL).replace(oldRevision,HOT_PATH_REVISION_SQL).replace(oldCatalog,HOT_PATH_CATALOG_SQL)
  .replaceAll('DELETE FROM private.consultation_cache_entries_v3;',CACHE_CLEAR_SQL);
 assertHotPathSql(sql);
 return{sql,hot_path_sha256:HOT_PATH_SHA256,candidate_sha256:hash(sql)};
}

// Native suites verify installed bodies and the canonical compiled policy, not
// just the source selected by a fixture. The local GUC is only a deparse context;
// it stores no proof, actor, scope, authorization decision or cached result.
export async function assertInstalledHotPath(db){
 const {rows}=await db.query(`WITH deparse_context AS MATERIALIZED(SELECT pg_catalog.set_config('search_path','pg_catalog',true) setting)
 SELECT pg_catalog.md5(p.prosrc) AS read_body_md5,pg_catalog.md5(rev.prosrc) AS revision_body_md5,pg_catalog.md5(cat.prosrc) AS catalog_body_md5,pg_catalog.md5(pg_catalog.pg_get_expr(pol.polqual,pol.polrelid)) AS policy_compiled_md5,
  p.prosecdef=false AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=pg_catalog']::text[] AS read_attributes_ok,
  rev.prosecdef=false AND rev.provolatile='s' AND rev.proconfig=ARRAY['search_path=pg_catalog']::text[] AS revision_attributes_ok,
  cat.prosecdef=true AND cat.provolatile='s' AND cat.proconfig=ARRAY['search_path=pg_catalog']::text[] AND catalog_language.lanname='plpgsql' AND pg_catalog.pg_get_userbyid(cat.proowner)='postgres' AND NOT cat.proisstrict AND NOT cat.proleakproof AND cat.proparallel='u' AS catalog_attributes_ok,
  pol.polcmd='r' AND pol.polpermissive AND pol.polwithcheck IS NULL AND pol.polroles=ARRAY[(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='authenticated')] AS policy_attributes_ok
 FROM deparse_context,pg_catalog.pg_proc p,pg_catalog.pg_proc rev,pg_catalog.pg_proc cat,pg_catalog.pg_language catalog_language,pg_catalog.pg_policy pol
 WHERE p.oid=pg_catalog.to_regprocedure('private.consultation_cache_read_v3(text,text,uuid,jsonb,text)')
 AND rev.oid=pg_catalog.to_regprocedure('private.consultation_cache_revision_v3(text,uuid)')
 AND cat.oid=pg_catalog.to_regprocedure('private.consultation_cache_catalog_v3()') AND catalog_language.oid=cat.prolang
 AND pol.polrelid=pg_catalog.to_regclass('private.consultation_cache_entries_v3') AND pol.polname='consultation_cache_read_v3'`);
 assert.equal(rows.length,1,'Shared hot path is not installed exactly once');
 const row=rows[0];assert.equal(row.read_body_md5,HOT_PATH_READ_BODY_MD5,'Installed cache read body differs from shared candidate');
 assert.equal(row.revision_body_md5,HOT_PATH_REVISION_BODY_MD5,'Installed cache revision body differs from shared candidate');
 assert.equal(row.catalog_body_md5,HOT_PATH_CATALOG_BODY_MD5,'Installed cache catalog body differs from shared candidate');
 assert.equal(row.policy_compiled_md5,HOT_PATH_POLICY_COMPILED_MD5,'Installed cache SELECT policy differs from shared candidate');
 assert.equal(row.read_attributes_ok,true,'Cache read must retain INVOKER, VOLATILE and fixed search_path');
 assert.equal(row.revision_attributes_ok,true,'Cache revision must retain INVOKER, STABLE and fixed search_path');
 assert.equal(row.catalog_attributes_ok,true,'Cache catalog must retain postgres owner, PL/pgSQL, STABLE, DEFINER and fixed search_path');
 assert.equal(row.policy_attributes_ok,true,'Cache SELECT policy scope/command changed');
 return{hot_path_sha256:HOT_PATH_SHA256,read_body_md5:row.read_body_md5,revision_body_md5:row.revision_body_md5,catalog_body_md5:row.catalog_body_md5,policy_compiled_md5:row.policy_compiled_md5};
}
