-- Restore the exact previous replacement totals query.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

DO $guard$
DECLARE
 target regprocedure := to_regprocedure('private.consultation_missing_features_v2(uuid,jsonb)');
 baseline jsonb;
BEGIN
 SELECT to_jsonb(p) - 'prosrc' INTO baseline
 FROM pg_proc p
 WHERE p.oid = target
  AND md5(pg_get_functiondef(p.oid)) = '0a3ae42940966f1e8df10825f6cd2ce8'
  AND pg_get_userbyid(p.proowner) = 'postgres'
  AND p.proacl::text = '{postgres=X/postgres,authenticated=X/postgres}';

 IF baseline IS NULL THEN
  RAISE EXCEPTION 'CONSULTATION_MISSING_REPLACEMENT_LOOKUP_BASELINE_MISMATCH' USING ERRCODE = '55000';
 END IF;

 EXECUTE $ddl$
CREATE OR REPLACE FUNCTION private.consultation_missing_features_v2(p_batch_id uuid, p_filters jsonb DEFAULT NULL::jsonb)
 RETURNS TABLE(replacement boolean, categories text[], quantity numeric, state text, needs_review boolean, invalid_quantity boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE info jsonb; selected uuid; v_import_id uuid; cfg private.consultation_paging_config_v2; fp text; prepared integer;
BEGIN
 selected:=private.external_packaging_authorize(p_batch_id,false);
 info:=private.consultation_official_info_v2(p_batch_id);v_import_id:=(info->>'id')::uuid;
 IF v_import_id IS NULL THEN RETURN; END IF;
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id;
 SELECT i.fingerprint INTO fp FROM private.external_packaging_imports i WHERE i.id=v_import_id;
 SELECT h.prepared INTO prepared FROM private.consultation_source_heads_v2 h WHERE h.import_id=v_import_id AND h.generation=cfg.generation AND h.fingerprint=fp AND h.prepared=h.expected;
 IF prepared IS DISTINCT FROM (info->>'source_item_count')::integer THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_PROJECTION_NOT_READY' USING errcode='55000'; END IF;
 IF p_filters IS NULL OR coalesce(p_filters->>'population','original')='original' THEN
  RETURN QUERY SELECT false,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity FROM private.consultation_source_features_v2 c
  WHERE c.import_id=v_import_id AND c.generation=cfg.generation AND c.fingerprint=fp
   AND (p_filters IS NULL OR private.consultation_matches_v2(c.body,c.categories,c.state,c.needs_review,p_filters));
 END IF;
 IF p_filters IS NULL OR coalesce(p_filters->>'population','original')='replacement' THEN
 RETURN QUERY SELECT true,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity
 FROM private.consultation_authorized_features_v2('general_lot',p_batch_id,NULL,NULL,coalesce(p_filters,'{"population":"replacement"}')) c
 WHERE EXISTS(SELECT 1 FROM private.external_packaging_decisions d WHERE d.import_id=v_import_id AND d.action='missing'
 AND (d.piece_id=c.piece_id OR d.root_piece_id=c.piece_id));
 END IF;
END $function$
$ddl$;

 IF NOT EXISTS (
  SELECT 1 FROM pg_proc p
  WHERE p.oid = target
   AND md5(pg_get_functiondef(p.oid)) = '17fb783cbbf759cd806a46bb82edca01'
   AND (to_jsonb(p) - 'prosrc') = baseline
 ) THEN
  RAISE EXCEPTION 'CONSULTATION_MISSING_REPLACEMENT_LOOKUP_METADATA_MISMATCH' USING ERRCODE = '55000';
 END IF;
END $guard$;
COMMIT;
