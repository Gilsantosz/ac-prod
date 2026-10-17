CREATE OR REPLACE FUNCTION public.get_collection_route_stage_metrics(p_pcp_import_batch_id uuid, p_lot_id uuid, p_step_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_batch_id uuid := p_pcp_import_batch_id;
  v_step_code text := coalesce(
    public.normalize_route_step_code(p_step_code),
    lower(btrim(p_step_code))
  );
  v_progress jsonb;
  v_stage jsonb;
  v_expected bigint := 0;
  v_approved bigint := 0;
  v_pending bigint := 0;
  v_rejected bigint := 0;
  v_rework bigint := 0;
  v_replacement bigint := 0;
BEGIN
  IF v_batch_id IS NULL AND p_lot_id IS NOT NULL THEN
    SELECT lot.pcp_import_batch_id
    INTO v_batch_id
    FROM sector_workspace.production_lots lot
    WHERE lot.id = p_lot_id;
  END IF;

  IF v_batch_id IS NOT NULL THEN
    v_progress := public.get_lot_route_stage_progress(v_batch_id);

    IF p_lot_id IS NULL THEN
      SELECT stage.value
      INTO v_stage
      FROM jsonb_array_elements(coalesce(v_progress -> 'batch_stages', '[]'::jsonb)) stage(value)
      WHERE public.normalize_route_step_code(stage.value ->> 'stage_code') = v_step_code
      LIMIT 1;
    ELSE
      SELECT stage.value
      INTO v_stage
      FROM jsonb_array_elements(
        coalesce(v_progress -> 'lot_stages' -> p_lot_id::text, '[]'::jsonb)
      ) stage(value)
      WHERE public.normalize_route_step_code(stage.value ->> 'stage_code') = v_step_code
      LIMIT 1;
    END IF;
  END IF;

  IF v_stage IS NOT NULL THEN
    v_expected := coalesce((v_stage ->> 'required_pieces')::bigint, 0);
    v_approved := coalesce((v_stage ->> 'effective_completed_pieces')::bigint, 0);
    v_pending := coalesce(
      (v_stage ->> 'remaining_pieces')::bigint,
      greatest(v_expected - v_approved, 0)
    );
  ELSE
    WITH members AS MATERIALIZED (SELECT * FROM public.collection_stage_members_for_scope(v_batch_id,p_lot_id,v_step_code)),
    approved_slots AS (
      SELECT DISTINCT member.logical_piece_id
      FROM members member
      JOIN LATERAL (
        SELECT scoped.step_name
        FROM sector_workspace.production_stage_readings scoped
        WHERE scoped.piece_id = member.id AND scoped.status = 'approved'
        OFFSET 0
      ) reading ON public.normalize_route_step_code(reading.step_name) = v_step_code
    )
    SELECT
      count(DISTINCT member.logical_piece_id)::bigint,
      count(DISTINCT approved.logical_piece_id)::bigint
    INTO v_expected, v_approved
    FROM members member
    LEFT JOIN approved_slots approved
      ON approved.logical_piece_id = member.logical_piece_id;

    v_pending := greatest(v_expected - v_approved, 0);
  END IF;

  WITH members AS MATERIALIZED (SELECT * FROM public.collection_stage_members_for_scope(v_batch_id,p_lot_id,v_step_code)),
  slots AS (
    SELECT
      member.logical_piece_id,
      bool_or(member.status = 'rejected')
        AND NOT bool_or(
          member.replacement_status = 'replaced'
          OR (
            member.is_replacement
            AND member.status IN ('completed','packed','inspected','ready_for_shipping','shipped')
          )
        ) AS rejected_open,
      bool_or(
        member.rework_status IN ('pending','in_progress')
        OR member.status IN ('rework','rework_pending','rework_in_progress')
      ) AS rework_open,
      bool_or(
        member.replacement_status IN ('requested','in_production')
        OR member.status IN ('replacement_requested','replacement_in_production')
      )
        AND NOT bool_or(
          member.replacement_status = 'replaced'
          OR (
            member.is_replacement
            AND member.status IN ('completed','packed','inspected','ready_for_shipping','shipped')
          )
        ) AS replacement_open
    FROM members member
    GROUP BY member.logical_piece_id
  )
  SELECT
    count(*) FILTER (WHERE slot.rejected_open)::bigint,
    count(*) FILTER (WHERE slot.rework_open)::bigint,
    count(*) FILTER (WHERE slot.replacement_open)::bigint
  INTO v_rejected, v_rework, v_replacement
  FROM slots slot;

  RETURN jsonb_build_object(
    'pcp_import_batch_id', v_batch_id,
    'lot_id', p_lot_id,
    'step_code', v_step_code,
    'expected', coalesce(v_expected, 0),
    'approved', coalesce(v_approved, 0),
    'pending', coalesce(v_pending, 0),
    'rejected', coalesce(v_rejected, 0),
    'rework', coalesce(v_rework, 0),
    'replacement', coalesce(v_replacement, 0),
    'route_stage', v_stage
  );
END;
$function$
