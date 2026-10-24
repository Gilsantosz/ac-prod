CREATE OR REPLACE FUNCTION public.purge_archived_production_lot_detail(p_job_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_manifest public.production_archive_manifests%ROWTYPE;
  v_lot public.production_lots%ROWTYPE;
  v_piece_count bigint := 0;
  v_reading_count bigint := 0;
  v_event_count bigint := 0;
BEGIN
  SELECT *
  INTO v_manifest
  FROM public.production_archive_manifests manifest
  WHERE manifest.job_id = p_job_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_manifest.verified_at IS NULL
     OR v_manifest.sha256 IS NULL
     OR v_manifest.object_size_bytes <= 0
     OR v_manifest.legal_hold IS TRUE THEN
    RAISE EXCEPTION 'ARCHIVE_NOT_VERIFIED_OR_HELD'
      USING ERRCODE = '55000';
  END IF;

  SELECT *
  INTO v_lot
  FROM sector_workspace.production_lots lot
  WHERE lot.id = v_manifest.lot_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_lot.legal_hold IS TRUE
     OR v_lot.closed_at IS NULL
     OR v_lot.closed_at > now() - interval '90 days' THEN
    RAISE EXCEPTION 'LOT_NOT_PURGEABLE'
      USING ERRCODE = '55000';
  END IF;

  SELECT count(*) INTO v_piece_count
  FROM sector_workspace.production_pieces piece
  WHERE piece.lot_id = v_lot.id;

  SELECT count(*) INTO v_reading_count
  FROM sector_workspace.production_stage_readings reading
  WHERE reading.lot_id = v_lot.id;

  SELECT count(*) INTO v_event_count
  FROM sector_workspace.production_collection_events event
  WHERE event.lot_id = v_lot.id;

  -- Ordem de exclusão respeita as FKs e mantém o resumo do lote.
  DELETE FROM public.production_collection_events
  WHERE lot_id = v_lot.id;

  DELETE FROM public.production_stage_readings
  WHERE lot_id = v_lot.id;

  DELETE FROM public.production_entries
  WHERE lot_id = v_lot.id
     OR (lot_id IS NULL AND lot_code = v_lot.lot_code);

  DELETE FROM public.production_events
  WHERE lot_id = v_lot.id;

  DELETE FROM public.lot_step_events
  WHERE lot_id = v_lot.id;

  DELETE FROM public.production_lot_items
  WHERE lot_id = v_lot.id;

  DELETE FROM public.lot_items
  WHERE lot_id = v_lot.id;

  DELETE FROM public.production_routes
  WHERE lot_id = v_lot.id;

  DELETE FROM public.production_realtime_counters
  WHERE lot_id = v_lot.id;

  DELETE FROM public.production_lot_stage_aggregates
  WHERE lot_id = v_lot.id;

  -- FKs das tabelas de embalagem, ocorrências e expedição usam CASCADE ou
  -- SET NULL; os seus resumos continuam disponíveis sem reter a peça quente.
  DELETE FROM public.production_pieces
  WHERE lot_id = v_lot.id;

  UPDATE public.production_archive_manifests
  SET status = 'purged',
      purged_at = now(),
      updated_at = now()
  WHERE id = v_manifest.id;

  UPDATE public.production_archive_jobs
  SET status = 'purged',
      finished_at = now(),
      lock_token = NULL,
      locked_at = NULL,
      updated_at = now()
  WHERE id = p_job_id;

  UPDATE public.production_lots
  SET detail_archived_at = now(),
      archive_manifest_id = v_manifest.id,
      archive_storage_path = v_manifest.storage_path,
      updated_at = now()
  WHERE id = v_lot.id;

  RETURN jsonb_build_object(
    'success', true,
    'lot_id', v_lot.id,
    'pieces_purged', v_piece_count,
    'readings_purged', v_reading_count,
    'events_purged', v_event_count,
    'manifest_id', v_manifest.id
  );
END;
$function$
