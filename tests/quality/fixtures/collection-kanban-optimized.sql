CREATE OR REPLACE FUNCTION public.get_traceability_piece_groups_v1(p_lot_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
BEGIN
 PERFORM private.assert_sector_global_read();
  IF coalesce(cardinality(p_lot_ids), 0) > 500 THEN
    RAISE EXCEPTION 'TRACEABILITY_LOT_LIMIT' USING ERRCODE = '22023';
  END IF;
  -- The actual authenticated SQL role retains every existing table RLS policy.
  -- Other SQL roles retain the original view-based contract.
  IF current_user = 'authenticated'
     AND private.ws_requested_sector() IS NOT NULL
     AND pg_catalog.has_table_privilege(current_user, 'sector_workspace.production_pieces', 'SELECT')
     AND pg_catalog.has_table_privilege(current_user, 'sector_workspace.production_stage_readings', 'SELECT')
     AND pg_catalog.row_security_active('public.production_pieces'::regclass)
     AND pg_catalog.row_security_active('public.production_stage_readings'::regclass) THEN
    RETURN (
    WITH scope AS MATERIALIZED (
      SELECT p.id, p.lot_id, p.production_order_id, p.status, p.route_steps, p.completed_steps
      FROM public.production_pieces p
      WHERE p.lot_id = ANY(p_lot_ids)
    ), reading_states AS MATERIALIZED (
      SELECT r.lot_id, r.piece_id, r.status, r.step_name, count(*) AS reading_count
      FROM public.production_stage_readings r
      WHERE r.lot_id = ANY(p_lot_ids)
      GROUP BY r.lot_id, r.piece_id, r.status, r.step_name
    ), approved_steps AS (
      SELECT lot_id, piece_id, array_agg(DISTINCT step_name ORDER BY step_name) AS steps
      FROM reading_states WHERE status = 'approved' AND piece_id IS NOT NULL
      GROUP BY lot_id, piece_id
    ), groups AS (
      SELECT p.lot_id, p.production_order_id, p.status, p.route_steps, p.completed_steps,
        coalesce(a.steps, '{}'::text[]) AS approved_steps, count(*) AS piece_count
      FROM scope p LEFT JOIN approved_steps a ON a.piece_id = p.id AND a.lot_id = p.lot_id
      GROUP BY p.lot_id, p.production_order_id, p.status, p.route_steps, p.completed_steps, a.steps
    ), rejected AS (
      SELECT lot_id, step_name, 'rejected'::text AS status, sum(reading_count) AS reading_count
      FROM reading_states WHERE status = 'rejected' GROUP BY lot_id, step_name
    ), latest AS (
      SELECT DISTINCT ON (r.lot_id) r."id", r."lot_id", r."item_id", r."tag_id", r."tag_value", r."reader_type", r."reader_id", r."reader_name", r."station_id", r."station_name", r."step_name", r."cell_name", r."operator", r."user_id", r."shift", r."date", r."hour", r."status", r."event_type", r."quantity", r."occurrence_id", r."notes", r."rssi", r."antenna_port", r."read_count", r."first_seen_at", r."last_seen_at", r."created_at", r."production_order_id", r."order_item_id", r."client_event_id", r."production_entry_id", r."operator_id", r."lot_code", r."load_number", r."order_number", r."customer_name", r."environment_name", r."operation_name", r."piece_code", r."machine_id", r."machine_name", r."is_rework", r."rework_of_reading_id", r."rework_reason", r."piece_id", r."production_cycle", r."tag_type", r."operator_name_snapshot", r."entry_type", r."traceability_type", r."is_manual", r."unit_of_measure", r."general_lot_code", r."lot_state_version", r."raw_value", r."traceability_code", r."pipeline_version" FROM public.production_stage_readings r
      WHERE r.lot_id = ANY(p_lot_ids) AND r.status = 'approved'
      ORDER BY r.lot_id, r.created_at DESC, r.id DESC
    )
    SELECT jsonb_build_object(
      'version', 1,
      'piece_count', (SELECT count(*) FROM scope),
      'groups', coalesce((SELECT jsonb_agg(to_jsonb(g)) FROM groups g), '[]'::jsonb),
      'rejected', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM rejected r), '[]'::jsonb),
      'latest_approved', coalesce((SELECT jsonb_agg(to_jsonb(l)) FROM latest l), '[]'::jsonb)
    )
    );
  END IF;
  RETURN (
    WITH scope AS MATERIALIZED (
      SELECT p.id, p.lot_id, p.production_order_id, p.status, p.route_steps, p.completed_steps
      FROM sector_workspace.production_pieces p
      WHERE p.lot_id = ANY(p_lot_ids)
    ), reading_states AS MATERIALIZED (
      SELECT r.lot_id, r.piece_id, r.status, r.step_name, count(*) AS reading_count
      FROM sector_workspace.production_stage_readings r
      WHERE r.lot_id = ANY(p_lot_ids)
      GROUP BY r.lot_id, r.piece_id, r.status, r.step_name
    ), approved_steps AS (
      SELECT lot_id, piece_id, array_agg(DISTINCT step_name ORDER BY step_name) AS steps
      FROM reading_states WHERE status = 'approved' AND piece_id IS NOT NULL
      GROUP BY lot_id, piece_id
    ), groups AS (
      SELECT p.lot_id, p.production_order_id, p.status, p.route_steps, p.completed_steps,
        coalesce(a.steps, '{}'::text[]) AS approved_steps, count(*) AS piece_count
      FROM scope p LEFT JOIN approved_steps a ON a.piece_id = p.id AND a.lot_id = p.lot_id
      GROUP BY p.lot_id, p.production_order_id, p.status, p.route_steps, p.completed_steps, a.steps
    ), rejected AS (
      SELECT lot_id, step_name, 'rejected'::text AS status, sum(reading_count) AS reading_count
      FROM reading_states WHERE status = 'rejected' GROUP BY lot_id, step_name
    ), latest AS (
      SELECT DISTINCT ON (r.lot_id) r.* FROM sector_workspace.production_stage_readings r
      WHERE r.lot_id = ANY(p_lot_ids) AND r.status = 'approved'
      ORDER BY r.lot_id, r.created_at DESC, r.id DESC
    )
    SELECT jsonb_build_object(
      'version', 1,
      'piece_count', (SELECT count(*) FROM scope),
      'groups', coalesce((SELECT jsonb_agg(to_jsonb(g)) FROM groups g), '[]'::jsonb),
      'rejected', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM rejected r), '[]'::jsonb),
      'latest_approved', coalesce((SELECT jsonb_agg(to_jsonb(l)) FROM latest l), '[]'::jsonb)
    )
  );
END;
$function$;
