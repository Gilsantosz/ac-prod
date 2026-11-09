CREATE OR REPLACE FUNCTION public.list_order_consultation_pieces_v2(p_kind text, p_target_id uuid, p_revision text, p_after uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50, p_filters jsonb DEFAULT '{}'::jsonb, p_include_totals boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE version jsonb; data jsonb; n bigint; q numeric; has_more boolean; next uuid; page_ids uuid[];
BEGIN
 version:=public.get_order_consultation_revision_v2(p_kind,p_target_id);
 IF version->>'revision' IS DISTINCT FROM p_revision OR (version->>'found')::boolean IS DISTINCT FROM true THEN RAISE SQLSTATE 'PGRST' USING MESSAGE='{"code":"40001","message":"CONSULTATION_REVISION_CHANGED","details":null,"hint":null}', DETAIL='{"status":409,"headers":{}}'; END IF;
 IF p_limit NOT BETWEEN 1 AND 100 OR p_limit IS NULL THEN RAISE EXCEPTION 'CONSULTATION_PAGE_INVALID' USING errcode='22023'; END IF;
 IF p_include_totals AND p_filters->>'routeMode' IN ('required','extended') THEN
  -- The page and totals share the same authorized population, including RLS.
  WITH candidates AS MATERIALIZED (
    SELECT p.piece_id,p.quantity
    FROM private.consultation_authorized_features_v2(p_kind,p_target_id,NULL,NULL,p_filters) p
  ), selected AS (
    SELECT c.piece_id FROM candidates c WHERE p_after IS NULL OR c.piece_id>p_after
    ORDER BY c.piece_id LIMIT p_limit+1
  )
  SELECT coalesce((SELECT array_agg(piece_id ORDER BY piece_id) FROM selected),'{}'::uuid[]),
         count(*),coalesce(sum(quantity),0)
  INTO page_ids,n,q FROM candidates;
 ELSE
  SELECT coalesce(array_agg(p.piece_id ORDER BY p.piece_id),'{}'::uuid[])
  INTO page_ids FROM private.consultation_authorized_features_v2(p_kind,p_target_id,p_after,p_limit+1,p_filters) p;
  IF p_include_totals THEN
   SELECT count(*),coalesce(sum(c.quantity),0) INTO n,q FROM private.consultation_authorized_features_v2(p_kind,p_target_id,NULL,NULL,p_filters) c;
  END IF;
 END IF;
 WITH page AS (
  SELECT p.piece_id,p.body FROM private.consultation_physical_rows_v2(p_kind,p_target_id,page_ids) p
 ), numbered AS (SELECT *,row_number() OVER(ORDER BY piece_id) pos FROM page)
 SELECT coalesce(jsonb_agg(body ORDER BY piece_id) FILTER(WHERE pos<=p_limit),'[]'),count(*)>p_limit,
 (array_agg(piece_id ORDER BY piece_id) FILTER(WHERE pos<=p_limit))[p_limit] INTO data,has_more,next FROM numbered;
 RETURN version||jsonb_build_object('rows',data,'has_more',has_more,'next_after',CASE WHEN has_more THEN next END,'filtered_records',n,'filtered_quantity',q);
END $function$;
