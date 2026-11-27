-- Restaura get_order_consultation_view_v2 exatamente como estava (md5 18b41fa935710af556506538cfae24a5).
BEGIN;
SET LOCAL search_path = pg_catalog;
CREATE OR REPLACE FUNCTION public.get_order_consultation_view_v2(p_kind text, p_target_id uuid, p_filters jsonb DEFAULT '{}'::jsonb, p_missing boolean DEFAULT false, p_after text DEFAULT NULL::text, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE snapshot jsonb; page jsonb;
BEGIN
 IF p_missing IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
  OR p_filters IS NULL OR jsonb_typeof(p_filters)<>'object'
  OR (p_missing AND p_kind<>'general_lot')
 THEN RAISE EXCEPTION 'CONSULTATION_PAGE_INVALID' USING errcode='22023'; END IF;
 snapshot:=public.get_order_consultation_summary_v2(p_kind,p_target_id);
 IF (snapshot->>'found')::boolean IS DISTINCT FROM true THEN
  RETURN snapshot||jsonb_build_object('initial_missing',false,'initial_page',NULL);
 END IF;
 IF p_missing AND (snapshot->'official_import' IS NULL OR snapshot->'official_import'='null'::jsonb
   OR coalesce((snapshot->>'missing_access_denied')::boolean,false)) THEN
  RETURN snapshot||jsonb_build_object('initial_missing',false,'initial_page',NULL);
 END IF;
 IF p_missing THEN
  page:=public.list_order_consultation_missing_v2(p_target_id,snapshot->>'revision',p_after,p_limit,p_filters,true);
 ELSE
  page:=public.list_order_consultation_pieces_v2(p_kind,p_target_id,snapshot->>'revision',p_after::uuid,p_limit,p_filters,true);
 END IF;
 RETURN snapshot||jsonb_build_object('initial_missing',p_missing,'initial_page',page);
END $function$;
DO $proof$
BEGIN
 IF md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.get_order_consultation_view_v2(text,uuid,jsonb,boolean,text,integer)'::regprocedure)) <> '18b41fa935710af556506538cfae24a5' THEN
  RAISE EXCEPTION 'CONSULTATION_VIEW_CANONICAL_ROLLBACK_DRIFT';
 END IF;
END $proof$;
NOTIFY pgrst, 'reload schema';
COMMIT;
