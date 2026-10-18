CREATE OR REPLACE FUNCTION public.refresh_pcp_batch_progress(p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_progress jsonb;
  v_total_parts bigint := 0;
  v_completed_parts bigint := 0;
  v_total_operations bigint := 0;
  v_completed_operations bigint := 0;
  v_progress_percent numeric := 0;
  v_batch_completed boolean := false;
BEGIN
  IF p_batch_id IS NULL THEN
    RETURN NULL;
  END IF;

  v_progress := public.get_lot_route_stage_progress(p_batch_id);
  v_batch_completed := coalesce((v_progress ->> 'batch_completed')::boolean, false);

  SELECT
    coalesce(sum((stage.value ->> 'required_pieces')::bigint), 0),
    coalesce(sum((stage.value ->> 'effective_completed_pieces')::bigint), 0)
  INTO v_total_operations, v_completed_operations
  FROM jsonb_array_elements(coalesce(v_progress -> 'batch_stages', '[]'::jsonb)) stage(value);

  WITH lot_roots AS (
    SELECT root.lot_id, count(*)::bigint AS root_count
    FROM public.production_piece_accounting_for_scope(p_batch_id, NULL::uuid) accounting
    JOIN sector_workspace.production_pieces root
      ON root.id = accounting.root_piece_id
    WHERE root.pcp_import_batch_id = p_batch_id
      AND lower(coalesce(root.status, '')) NOT IN ('cancelled','canceled')
    GROUP BY root.lot_id
  ),
  lot_completion AS (
    SELECT
      lot_root.lot_id,
      lot_root.root_count,
      NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(
          coalesce(v_progress -> 'lot_stages' -> lot_root.lot_id::text, '[]'::jsonb)
        ) stage(value)
        WHERE coalesce((stage.value ->> 'required_pieces')::integer, 0) > 0
          AND (
            coalesce((stage.value ->> 'remaining_pieces')::integer, 0) > 0
            OR coalesce((stage.value ->> 'replacement_pending_pieces')::integer, 0) > 0
          )
      ) AS is_complete
    FROM lot_roots lot_root
  )
  SELECT coalesce(sum(root_count), 0)::bigint,
    coalesce(sum(root_count) FILTER (WHERE is_complete), 0)::bigint
  INTO v_total_parts, v_completed_parts
  FROM lot_completion;

  IF v_batch_completed THEN
    v_completed_parts := v_total_parts;
  END IF;

  v_progress_percent := CASE
    WHEN v_total_operations > 0
      THEN round((100.0 * v_completed_operations / v_total_operations)::numeric, 2)
    WHEN v_total_parts > 0
      THEN round((100.0 * v_completed_parts / v_total_parts)::numeric, 2)
    ELSE 0
  END;

  UPDATE public.promob_import_batches batch
  SET total_parts = v_total_parts,
      completed_parts = least(v_completed_parts, v_total_parts),
      pending_parts = greatest(v_total_parts - v_completed_parts, 0),
      total_operations = v_total_operations,
      completed_operations = least(v_completed_operations, v_total_operations),
      progress_percent = least(greatest(v_progress_percent, 0), 100)
  WHERE batch.id = p_batch_id;

  RETURN jsonb_build_object(
    'batch_id', p_batch_id,
    'batch_completed', v_batch_completed,
    'total_parts', v_total_parts,
    'completed_parts', least(v_completed_parts, v_total_parts),
    'pending_parts', greatest(v_total_parts - v_completed_parts, 0),
    'total_operations', v_total_operations,
    'completed_operations', least(v_completed_operations, v_total_operations),
    'progress_percent', least(greatest(v_progress_percent, 0), 100),
    'route_progress', v_progress
  );
END;
$function$

