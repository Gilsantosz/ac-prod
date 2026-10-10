BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

-- A single bounded JSON result avoids repeated exact counts plus OFFSET scans
-- through the existing per-row sector policy. No RLS policy is bypassed.
CREATE FUNCTION public.get_mes_diagnostic_pieces_v1()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, public
SET statement_timeout = '25s'
AS $fn$
DECLARE result jsonb; row_count integer;
BEGIN
  IF auth.uid() IS NULL OR private.ws_requested_sector() IS NULL
     OR NOT (public.has_permission('view_mes_alerts') OR public.has_permission('resolve_mes_alerts')) THEN
    RAISE EXCEPTION 'WORKSPACE_ALERT_DIAGNOSTIC_DENIED' USING ERRCODE = '42501';
  END IF;
  PERFORM private.assert_sector_global_read();
  SELECT coalesce(jsonb_agg(to_jsonb(pieces)), '[]'::jsonb) INTO result
  FROM (
    SELECT p.id, p.piece_uid, p.piece_name, p.current_stage, p.status,
      p.is_active, p.updated_at, p.lot_id, p.production_order_id,
      p.pcp_import_batch_id, p.manual_joinery, p.manual_joinery_reason
    FROM public.production_pieces p
    WHERE p.status NOT IN ('completed', 'cancelled', 'shipped', 'replaced')
      AND p.is_active IS DISTINCT FROM false
    ORDER BY p.id LIMIT 20001
  ) pieces;
  row_count := jsonb_array_length(result);
  RETURN jsonb_build_object('complete', row_count <= 20000, 'count', row_count, 'pieces', result);
END;
$fn$;
REVOKE ALL ON FUNCTION public.get_mes_diagnostic_pieces_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_mes_diagnostic_pieces_v1() TO authenticated;
COMMIT;
