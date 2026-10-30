BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';

DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.get_replacement_station_queue_v2(text,text)'::regprocedure))
       IS DISTINCT FROM '57372469e411f2939c019f3f76fc3e90'
     OR md5(pg_get_functiondef('public.get_replacement_station_queue_v3(text,text)'::regprocedure))
       NOT IN ('87f20bb92371fbf2eaeb1e754da314fd', '1540f6f4ea9d9f44a79a7235225db405')
     OR (SELECT proacl::text FROM pg_proc WHERE oid = 'public.get_replacement_station_queue_v3(text,text)'::regprocedure)
       IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}' THEN
    RAISE EXCEPTION 'REPLACEMENT_STATION_QUEUE_SOURCE_DRIFT';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.get_replacement_station_queue_v4(
  p_session_token text,
  p_device_id text,
  p_pending_limit integer DEFAULT 50,
  p_pending_offset integer DEFAULT 0,
  p_search text DEFAULT NULL,
  p_search_mode text DEFAULT 'all'
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, pg_temp
AS $function$
DECLARE
  v_access jsonb;
  v_result jsonb;
  v_pending jsonb;
  v_total integer;
  v_filtered integer;
  v_cell_code text;
  v_search text := btrim(coalesce(p_search, ''));
  v_mode text := coalesce(p_search_mode, 'all');
  v_search_folded text;
BEGIN
  -- Preserve v3's replacement permission, active assignments and workstation
  -- checks; v2 additionally validates account, device, expiry and revocation.
  v_access := private.validate_replacement_operator_session_v2(p_session_token, p_device_id, true);
  IF coalesce((v_access->>'success')::boolean, false) IS NOT TRUE THEN RETURN v_access; END IF;
  v_result := public.get_replacement_station_queue_v2(p_session_token, p_device_id);
  IF coalesce((v_result->>'success')::boolean, false) IS NOT TRUE THEN RETURN v_result; END IF;

  IF p_pending_limit IS NULL OR p_pending_limit NOT BETWEEN 1 AND 200
     OR p_pending_offset IS NULL OR p_pending_offset NOT BETWEEN 0 AND 1000000
     OR char_length(v_search) > 80
     OR v_mode NOT IN ('all', 'name', 'lot', 'order', 'barcode', 'machining') THEN
    RAISE EXCEPTION 'Filtros de pesquisa da fila inválidos.' USING ERRCODE = '22023';
  END IF;
  v_cell_code := public.normalize_replacement_step_code(v_result->'session'->>'cell_name');
  v_search_folded := translate(upper(v_search),
    'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'AAAAAEEEEIIIIOOOOOUUUUC');

  WITH scoped_orders AS MATERIALIZED (
    SELECT r.id, r.replacement_code, r.status, r.priority, r.created_at,
      r.general_lot_code, r.lot_code, r.order_number, r.customer_name, r.original_piece_id
    FROM sector_workspace.replacement_orders r
    WHERE r.status IN ('requested', 'under_review', 'approved')
  ), scoped_pieces AS MATERIALIZED (
    SELECT r.*, p.id original_id, p.piece_code, p.piece_name,
      p.traceability_code, p.piece_uid, p.route_steps, p.machining_side_a, p.machining_side_b
    FROM scoped_orders r
    -- The boundary stays authoritative. A point lookup avoids evaluating the
    -- ownership resolver for every piece in the plant before joining orders.
    JOIN LATERAL (
      SELECT piece.id, piece.piece_code, piece.piece_name, piece.traceability_code,
        piece.piece_uid, piece.route_steps, piece.machining_side_a, piece.machining_side_b
      FROM sector_workspace.production_pieces piece
      WHERE piece.id = r.original_piece_id
      LIMIT 1
    ) p ON true
  ), route_dictionary AS MATERIALIZED (
    SELECT step, public.normalize_replacement_step_code(step) code
    FROM (SELECT DISTINCT unnest(route_steps) step FROM scoped_pieces) steps
  ), eligible AS MATERIALIZED (
    SELECT piece.* FROM scoped_pieces piece
    WHERE EXISTS (
      SELECT 1 FROM unnest(piece.route_steps) route(step)
      JOIN route_dictionary dictionary ON dictionary.step = route.step
      WHERE dictionary.code = v_cell_code
    )
  ), matched AS MATERIALIZED (
    SELECT piece.* FROM eligible piece
    WHERE v_search = '' OR CASE v_mode
      WHEN 'barcode' THEN upper(btrim(coalesce(piece.traceability_code, ''))) = upper(v_search)
        OR upper(btrim(coalesce(piece.piece_uid, ''))) = upper(v_search)
      WHEN 'machining' THEN upper(btrim(coalesce(piece.machining_side_a, ''))) = upper(v_search)
        OR upper(btrim(coalesce(piece.machining_side_b, ''))) = upper(v_search)
      WHEN 'lot' THEN strpos(upper(coalesce(piece.general_lot_code, '')), upper(v_search)) > 0
        OR strpos(upper(coalesce(piece.lot_code, '')), upper(v_search)) > 0
      WHEN 'order' THEN strpos(upper(coalesce(piece.order_number, '')), upper(v_search)) > 0
      WHEN 'name' THEN strpos(translate(upper(coalesce(piece.piece_name, '')),
        'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'AAAAAEEEEIIIIOOOOOUUUUC'), v_search_folded) > 0
      ELSE EXISTS (
        SELECT 1 FROM unnest(ARRAY[piece.replacement_code, piece.general_lot_code,
          piece.lot_code, piece.order_number, piece.customer_name, piece.piece_name,
          piece.traceability_code, piece.piece_uid, piece.machining_side_a, piece.machining_side_b]) field(value)
        WHERE strpos(translate(upper(coalesce(field.value, '')),
          'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'AAAAAEEEEIIIIOOOOOUUUUC'), v_search_folded) > 0
      )
    END
  ), limited AS (
    SELECT * FROM matched
    ORDER BY created_at, id
    LIMIT p_pending_limit OFFSET p_pending_offset
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'replacement_order_id', id, 'replacement_code', replacement_code, 'status', status,
    'priority', priority, 'general_lot_code', general_lot_code, 'client_lot_code', lot_code,
    'order_number', order_number, 'customer_name', customer_name, 'barcode', coalesce(traceability_code, piece_uid),
    'original_piece', jsonb_build_object('id', original_id, 'code', piece_code, 'name', piece_name,
      'traceability_code', traceability_code, 'piece_uid', piece_uid,
      'machining_side_a', machining_side_a, 'machining_side_b', machining_side_b),
    'route', route_steps
  ) ORDER BY created_at, id), '[]'::jsonb),
    (SELECT count(*)::integer FROM eligible), (SELECT count(*)::integer FROM matched)
  INTO v_pending, v_total, v_filtered FROM limited;

  RETURN v_result || jsonb_build_object(
    'awaiting_release', v_pending,
    'summary', coalesce(v_result->'summary', '{}'::jsonb) || jsonb_build_object('awaiting_release', v_total),
    'awaiting_release_page', jsonb_build_object(
      'offset', p_pending_offset, 'limit', p_pending_limit, 'total', v_filtered,
      'has_more', p_pending_offset + jsonb_array_length(v_pending) < v_filtered,
      'search', v_search, 'search_mode', v_mode
    )
  );
END
$function$;

REVOKE ALL ON FUNCTION public.get_replacement_station_queue_v4(text,text,integer,integer,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_replacement_station_queue_v4(text,text,integer,integer,text,text) TO postgres, service_role, authenticated;
COMMENT ON FUNCTION public.get_replacement_station_queue_v4(text,text,integer,integer,text,text) IS
  'Authenticated operator workstation queue with bounded searchable pending requests; no approval or collection side effects.';

-- Existing PWAs may keep the v3 JavaScript during an update. Route that same
-- contract through the optimized query while preserving its first-200 window.
CREATE OR REPLACE FUNCTION public.get_replacement_station_queue_v3(p_session_token text, p_device_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, pg_temp
AS $compat$
BEGIN
  RETURN public.get_replacement_station_queue_v4(p_session_token, p_device_id, 200, 0, NULL, 'all') - 'awaiting_release_page';
END
$compat$;
NOTIFY pgrst, 'reload schema';
COMMIT;
