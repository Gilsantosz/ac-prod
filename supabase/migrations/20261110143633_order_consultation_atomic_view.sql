-- A filtered page and its summary must observe the same PostgreSQL snapshot.
-- Sequential HTTP reads can otherwise chase every collection revision forever.
-- SECURITY INVOKER preserves the existing page, sector and row policies.
CREATE OR REPLACE FUNCTION public.get_order_consultation_view_v2(
 p_kind text, p_target_id uuid, p_filters jsonb DEFAULT '{}'::jsonb,
 p_missing boolean DEFAULT false, p_after text DEFAULT NULL, p_limit integer DEFAULT 50
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO pg_catalog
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
REVOKE ALL ON FUNCTION public.get_order_consultation_view_v2(text,uuid,jsonb,boolean,text,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.get_order_consultation_view_v2(text,uuid,jsonb,boolean,text,integer) TO authenticated;

