-- Restore the prior planner definition; its unfiltered temp UPDATE is incompatible with pg-safeupdate.
-- Keep safeupdate enabled. Every captured row belongs to this authorized batch.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
DO $migration$
DECLARE
 target_oid oid := pg_catalog.to_regprocedure('private.external_packaging_plan(uuid,bytea,jsonb)');
 current_definition text;
 previous_metadata jsonb;
 resulting_metadata jsonb;
BEGIN
 IF target_oid IS NULL OR pg_catalog.md5(pg_catalog.pg_get_functiondef(target_oid)) IS DISTINCT FROM '0401322fee4686e13284fa6f033c1c5e' THEN
  RAISE EXCEPTION 'EXTERNAL_PACKAGING_SAFEUPDATE_SOURCE_DRIFT';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p WHERE p.oid=target_oid
  AND pg_catalog.pg_get_userbyid(p.proowner)='postgres' AND p.proacl::text='{postgres=X/postgres}'
  AND p.prosecdef AND p.provolatile='v' AND p.proconfig=ARRAY['search_path=pg_catalog']::text[]) THEN
  RAISE EXCEPTION 'EXTERNAL_PACKAGING_SAFEUPDATE_METADATA_DRIFT';
 END IF;
 SELECT pg_catalog.pg_get_functiondef(target_oid),pg_catalog.to_jsonb(p)-'prosrc'
 INTO current_definition,previous_metadata FROM pg_catalog.pg_proc p WHERE p.oid=target_oid;
 current_definition:=pg_catalog.replace(current_definition,$before$  packaging_index=coalesce((select max(ord)::integer from unnest(p.route_steps) with ordinality s(step,ord) where (select route_code.code from pg_temp.external_packaging_route_codes route_code where route_code.input=coalesce(step,''))='packaging'),0)
 where p.before_state->>'pcp_import_batch_id'=p_batch_id::text;$before$,$after$  packaging_index=coalesce((select max(ord)::integer from unnest(p.route_steps) with ordinality s(step,ord) where (select route_code.code from pg_temp.external_packaging_route_codes route_code where route_code.input=coalesce(step,''))='packaging'),0);$after$);
 EXECUTE current_definition;
 SELECT pg_catalog.to_jsonb(p)-'prosrc' INTO resulting_metadata FROM pg_catalog.pg_proc p WHERE p.oid=target_oid;
 IF resulting_metadata IS DISTINCT FROM previous_metadata THEN
  RAISE EXCEPTION 'EXTERNAL_PACKAGING_SAFEUPDATE_METADATA_CHANGED';
 END IF;
 IF pg_catalog.md5(pg_catalog.pg_get_functiondef(target_oid)) IS DISTINCT FROM 'bfae5abe581cc6ff5d94b0e9f15c5bd0' THEN
  RAISE EXCEPTION 'EXTERNAL_PACKAGING_SAFEUPDATE_RESULT_DRIFT';
 END IF;
END $migration$;
COMMIT;
