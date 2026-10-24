CREATE OR REPLACE FUNCTION public.complete_production_archive_job(p_job_id uuid, p_lock_token uuid, p_storage_path text, p_sha256 text, p_object_size_bytes bigint, p_row_counts jsonb, p_purge boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_job public.production_archive_jobs%ROWTYPE;
  v_manifest_id uuid;
  v_purge_result jsonb;
BEGIN
  IF p_sha256 !~ '^[0-9a-f]{64}$'
     OR p_object_size_bytes <= 0
     OR NULLIF(btrim(p_storage_path), '') IS NULL THEN
    RAISE EXCEPTION 'INVALID_ARCHIVE_VERIFICATION'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_job
  FROM public.production_archive_jobs job
  WHERE job.id = p_job_id
    AND job.status = 'processing'
    AND job.lock_token = p_lock_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ARCHIVE_JOB_LOCK_MISMATCH'
      USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.production_archive_manifests (
    job_id,
    lot_id,
    storage_path,
    sha256,
    object_size_bytes,
    row_counts,
    verified_at,
    retention_until,
    status
  )
  VALUES (
    v_job.id,
    v_job.lot_id,
    p_storage_path,
    p_sha256,
    p_object_size_bytes,
    COALESCE(p_row_counts, '{}'::jsonb),
    now(),
    now() + interval '36 months',
    'verified'
  )
  ON CONFLICT (job_id) DO UPDATE
  SET storage_path = EXCLUDED.storage_path,
      sha256 = EXCLUDED.sha256,
      object_size_bytes = EXCLUDED.object_size_bytes,
      row_counts = EXCLUDED.row_counts,
      verified_at = now(),
      retention_until = EXCLUDED.retention_until,
      status = 'verified',
      updated_at = now()
  RETURNING id INTO v_manifest_id;

  UPDATE public.production_archive_jobs
  SET status = 'archived',
      finished_at = now(),
      last_error = NULL,
      updated_at = now()
  WHERE id = v_job.id;

  IF p_purge THEN
    v_purge_result := public.purge_archived_production_lot_detail(v_job.id);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'job_id', v_job.id,
    'lot_id', v_job.lot_id,
    'manifest_id', v_manifest_id,
    'purged', p_purge,
    'purge_result', v_purge_result
  );
END;
$function$
