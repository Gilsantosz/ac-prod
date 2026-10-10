BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

-- One latest reading per requested piece, without downloading its full history.
-- This is an invoker function: the existing sector view and table RLS still apply.
CREATE FUNCTION public.get_mes_diagnostic_readings_v1(p_piece_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, public
AS $fn$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR private.ws_requested_sector() IS NULL
     OR NOT (public.has_permission('view_mes_alerts') OR public.has_permission('resolve_mes_alerts')) THEN
    RAISE EXCEPTION 'WORKSPACE_ALERT_DIAGNOSTIC_DENIED' USING ERRCODE = '42501';
  END IF;
  PERFORM private.assert_sector_global_read();
  IF p_piece_ids IS NULL OR cardinality(p_piece_ids) > 1000
     OR array_position(p_piece_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'ALERT_READING_INPUT_INVALID' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(latest)), '[]'::jsonb) INTO result
  FROM (
    SELECT DISTINCT ON (r.piece_id) r.id, r.piece_id, r.operator, r.machine_name, r.created_at
    FROM sector_workspace.production_stage_readings r
    WHERE r.piece_id = ANY(p_piece_ids)
    ORDER BY r.piece_id, r.created_at DESC, r.id DESC
  ) latest;
  RETURN jsonb_build_object('complete', true, 'requestedCount', cardinality(p_piece_ids), 'readings', result);
END;
$fn$;
REVOKE ALL ON FUNCTION public.get_mes_diagnostic_readings_v1(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_mes_diagnostic_readings_v1(uuid[]) TO authenticated;
COMMIT;
