-- Filter newer open replacement requests once and match the three canonical reference forms separately.
-- No business rows, permissions, matching rules or exception semantics are changed.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
DO $migration$
DECLARE
 target_oid oid := pg_catalog.to_regprocedure('private.external_packaging_validate_request_age_v1(uuid)');
 previous_metadata jsonb;
 resulting_metadata jsonb;
BEGIN
 IF target_oid IS NULL OR pg_catalog.md5(pg_catalog.pg_get_functiondef(target_oid)) IS DISTINCT FROM '0041e717089afb5912bf85c5644dabe4' THEN
  RAISE EXCEPTION 'EXTERNAL_PACKAGING_AGE_GUARD_SOURCE_DRIFT';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p WHERE p.oid=target_oid
  AND pg_catalog.pg_get_userbyid(p.proowner)='postgres' AND p.proacl::text='{postgres=X/postgres}'
  AND NOT p.prosecdef AND p.provolatile='s' AND p.proconfig=ARRAY['search_path=pg_catalog']::text[]) THEN
  RAISE EXCEPTION 'EXTERNAL_PACKAGING_AGE_GUARD_METADATA_DRIFT';
 END IF;
 SELECT pg_catalog.to_jsonb(p)-'prosrc' INTO previous_metadata FROM pg_catalog.pg_proc p WHERE p.oid=target_oid;
 EXECUTE $replacement$CREATE OR REPLACE FUNCTION private.external_packaging_validate_request_age_v1(p_import_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$ BEGIN
 IF EXISTS(
  WITH source_import AS MATERIALIZED (
   SELECT id,created_at FROM private.external_packaging_imports WHERE id=p_import_id
  ), recent_replacements AS MATERIALIZED (
   SELECT r.original_piece_id,r.replacement_piece_id FROM public.replacement_orders r
   CROSS JOIN source_import i
   WHERE r.status NOT IN('completed','cancelled','Finalizada','Cancelada') AND r.created_at>i.created_at
  ), pending_decisions AS MATERIALIZED (
   SELECT d.piece_id,d.match_context FROM private.external_packaging_decisions d
   JOIN source_import i ON i.id=d.import_id WHERE d.action='complete' AND NOT d.processed
  )
  SELECT 1 FROM pending_decisions d JOIN recent_replacements r ON r.original_piece_id=d.piece_id
  UNION ALL
  SELECT 1 FROM pending_decisions d JOIN recent_replacements r ON r.replacement_piece_id=d.piece_id
  UNION ALL
  SELECT 1 FROM pending_decisions d
  CROSS JOIN LATERAL jsonb_array_elements_text(d.match_context->'replacement_completion'->'piece_ids') referenced(value)
  JOIN recent_replacements r ON r.original_piece_id=referenced.value::uuid
 ) THEN
  RAISE EXCEPTION 'Há reposições solicitadas após este arquivo. Carregue um novo relatório de faltantes antes de concluir essas reposições.' USING errcode='40001';
 END IF;
END $function$
$replacement$;
 SELECT pg_catalog.to_jsonb(p)-'prosrc' INTO resulting_metadata FROM pg_catalog.pg_proc p WHERE p.oid=target_oid;
 IF resulting_metadata IS DISTINCT FROM previous_metadata THEN
  RAISE EXCEPTION 'EXTERNAL_PACKAGING_AGE_GUARD_METADATA_CHANGED';
 END IF;
 IF pg_catalog.md5(pg_catalog.pg_get_functiondef(target_oid)) IS DISTINCT FROM '0f3ebc29f1616773e40c4137d095a03d' THEN
  RAISE EXCEPTION 'EXTERNAL_PACKAGING_AGE_GUARD_RESULT_DRIFT';
 END IF;
END $migration$;
COMMIT;
