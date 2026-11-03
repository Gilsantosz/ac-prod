-- Look up only physical pieces referenced by the official missing report for replacement totals.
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
  AND md5(pg_get_functiondef(p.oid)) = '17fb783cbbf759cd806a46bb82edca01'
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
  -- Use the active CSV's physical links as the input for replacement counts.
  RETURN QUERY
  WITH wanted AS MATERIALIZED (
   SELECT DISTINCT linked.piece_id
   FROM private.external_packaging_decisions d
   CROSS JOIN LATERAL (VALUES (d.piece_id), (d.root_piece_id)) AS linked(piece_id)
   WHERE d.import_id=v_import_id AND d.action='missing' AND linked.piece_id IS NOT NULL
  )
  SELECT true,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity
  FROM wanted w
  JOIN public.production_pieces p ON p.id=w.piece_id
  JOIN private.consultation_piece_features_v2 c ON c.piece_id=p.id
  WHERE (p.pcp_import_batch_id=p_batch_id OR (p.pcp_import_batch_id IS NULL AND EXISTS (
    SELECT 1 FROM public.production_lots l WHERE l.id=p.lot_id AND l.pcp_import_batch_id=p_batch_id
   )))
   AND p.is_active IS TRUE
   AND private.consultation_fold_v2(btrim(p.status)) NOT IN ('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
   AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR
    private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
   AND private.consultation_matches_v2(c.filter_body,c.categories,c.state,c.needs_review,
    coalesce(p_filters,'{"population":"replacement"}'::jsonb));
 END IF;
END $function$
$ddl$;

 IF NOT EXISTS (
  SELECT 1 FROM pg_proc p
  WHERE p.oid = target
   AND md5(pg_get_functiondef(p.oid)) = '0a3ae42940966f1e8df10825f6cd2ce8'
   AND (to_jsonb(p) - 'prosrc') = baseline
 ) THEN
  RAISE EXCEPTION 'CONSULTATION_MISSING_REPLACEMENT_LOOKUP_METADATA_MISMATCH' USING ERRCODE = '55000';
 END IF;
END $guard$;
COMMIT;
