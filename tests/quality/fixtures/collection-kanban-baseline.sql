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
$function$
