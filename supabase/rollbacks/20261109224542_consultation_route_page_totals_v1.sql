CREATE OR REPLACE FUNCTION public.list_order_consultation_pieces_v2(p_kind text, p_target_id uuid, p_revision text, p_after uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50, p_filters jsonb DEFAULT '{}'::jsonb, p_include_totals boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE version jsonb; data jsonb; n bigint; q numeric; has_more boolean; next uuid;
BEGIN
 version:=public.get_order_consultation_revision_v2(p_kind,p_target_id);
 IF version->>'revision' IS DISTINCT FROM p_revision OR (version->>'found')::boolean IS DISTINCT FROM true THEN RAISE SQLSTATE 'PGRST' USING MESSAGE='{"code":"40001","message":"CONSULTATION_REVISION_CHANGED","details":null,"hint":null}', DETAIL='{"status":409,"headers":{}}'; END IF;
 IF p_limit NOT BETWEEN 1 AND 100 OR p_limit IS NULL THEN RAISE EXCEPTION 'CONSULTATION_PAGE_INVALID' USING errcode='22023'; END IF;
 WITH page_ids AS MATERIALIZED (
  SELECT p.piece_id FROM private.consultation_authorized_features_v2(p_kind,p_target_id,p_after,p_limit+1,p_filters) p
 ), page AS MATERIALIZED (
  SELECT p.piece_id,p.body FROM private.consultation_physical_rows_v2(p_kind,p_target_id,
   coalesce((SELECT array_agg(wanted.piece_id) FROM page_ids wanted),'{}'::uuid[])) p
 ), numbered AS (SELECT *,row_number() OVER(ORDER BY piece_id) pos FROM page)
 SELECT coalesce(jsonb_agg(body ORDER BY piece_id) FILTER(WHERE pos<=p_limit),'[]'),count(*)>p_limit,
 (array_agg(piece_id ORDER BY piece_id) FILTER(WHERE pos<=p_limit))[p_limit] INTO data,has_more,next FROM numbered;
 IF p_include_totals THEN
  SELECT count(*),coalesce(sum(c.quantity),0) INTO n,q FROM private.consultation_authorized_features_v2(p_kind,p_target_id,NULL,NULL,p_filters) c;
 END IF;
 RETURN version||jsonb_build_object('rows',data,'has_more',has_more,'next_after',CASE WHEN has_more THEN next END,'filtered_records',n,'filtered_quantity',q);
END $function$;
