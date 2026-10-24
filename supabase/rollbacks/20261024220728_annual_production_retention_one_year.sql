-- Retention rollback preserves all annual summaries. Restore only policy/legacy bodies; no detail deletion.
BEGIN;
DO $guard$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.create_pcp_import_batch(jsonb)'::regprocedure) IS DISTINCT FROM '4b2584e5d89306cfbebe03b1494e681e' THEN RAISE EXCEPTION 'ANNUAL_RETENTION_ROLLBACK_DRIFT: public.create_pcp_import_batch'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION public.create_pcp_import_batch(p_file jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare result public.promob_import_batches; selected uuid:=private.ws_requested_sector();
begin
 if auth.uid() is null or not coalesce(public.has_permission('manage_pcp') or public.get_my_role() in ('admin','manager'),false)
   or selected is null or not private.sector_can_read(selected) then
   raise exception 'Sem permissão para importar PCP neste setor.' using errcode='42501';
 end if;
 if nullif(btrim(p_file->>'file_name'),'') is null or nullif(btrim(p_file->>'general_lot_code'),'') is null
   or not exists(select 1 from storage.objects where bucket_id='productive-backups'
     and name=p_file->>'raw_xml_storage_path' and owner_id=auth.uid()::text) then
   raise exception 'Arquivo original não encontrado para esta conta.' using errcode='22023';
 end if;
 insert into public.promob_import_batches(file_name,general_lot_code,file_size,status,source_type,source_format,
   mapping_profile,mapping_version,total_lines,valid_lines,imported_by,imported_at,raw_xml_storage_path,retention_until,backup_status)
 values(p_file->>'file_name',p_file->>'general_lot_code',(p_file->>'file_size')::bigint,'pending','xml_upload',p_file->>'source_format',
   'pcp_promob_semicolon_v2',2,(p_file->>'total_lines')::integer,(p_file->>'valid_lines')::integer,auth.uid(),now(),
   p_file->>'raw_xml_storage_path',now()+interval '4 years','realizado') returning * into result;
 return to_jsonb(result);
end $function$

;
DO $guard$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.mark_production_lot_retention()'::regprocedure) IS DISTINCT FROM '64da16e3207afc3dd3147c03afb8640e' THEN RAISE EXCEPTION 'ANNUAL_RETENTION_ROLLBACK_DRIFT: public.mark_production_lot_retention'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION public.mark_production_lot_retention()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.status IN ('closed', 'shipped', 'cancelled')
     AND (
       OLD.status IS DISTINCT FROM NEW.status
       OR NEW.closed_at IS NULL
     ) THEN
    NEW.closed_at := COALESCE(NEW.closed_at, NEW.actual_end, now());
    NEW.retention_until := COALESCE(
      NEW.retention_until,
      NEW.closed_at + interval '36 months'
    );
  ELSIF NEW.status NOT IN ('closed', 'shipped', 'cancelled')
        AND OLD.status IS DISTINCT FROM NEW.status THEN
    NEW.closed_at := NULL;
    NEW.retention_until := NULL;
  END IF;

  RETURN NEW;
END;
$function$

;
DO $guard$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.complete_production_archive_job(uuid,uuid,text,text,bigint,jsonb,boolean)'::regprocedure) IS DISTINCT FROM '099b8cf334ec789ed80a5fb6f561f166' THEN RAISE EXCEPTION 'ANNUAL_RETENTION_ROLLBACK_DRIFT: public.complete_production_archive_job'; END IF; END $guard$;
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

;
DO $guard$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.purge_archived_production_lot_detail(uuid)'::regprocedure) IS DISTINCT FROM 'ad0edac04f282afe3c01ac3ffe12bb50' THEN RAISE EXCEPTION 'ANNUAL_RETENTION_ROLLBACK_DRIFT: public.purge_archived_production_lot_detail'; END IF; END $guard$;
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

;
DROP TRIGGER annual_retention_batch ON public.promob_import_batches;
DROP TRIGGER annual_retention_backup ON public.backup_files;
ALTER TABLE public.backup_policies ALTER COLUMN retention_years SET DEFAULT 4;
UPDATE public.promob_import_batches b SET retention_until=(x->>'retention_until')::timestamptz FROM private.annual_retention_rollout_v1 j CROSS JOIN LATERAL jsonb_array_elements(j.payload->'batches') x WHERE j.name='before' AND b.id=(x->>'id')::uuid AND b.retention_until=b.created_at+interval '1 year';
UPDATE public.production_lots b SET retention_until=(x->>'retention_until')::timestamptz FROM private.annual_retention_rollout_v1 j CROSS JOIN LATERAL jsonb_array_elements(j.payload->'lots') x WHERE j.name='before' AND b.id=(x->>'id')::uuid AND b.retention_until=b.closed_at+interval '1 year';
UPDATE public.backup_files b SET expires_at=(x->>'expires_at')::timestamptz FROM private.annual_retention_rollout_v1 j CROSS JOIN LATERAL jsonb_array_elements(j.payload->'files') x WHERE j.name='before' AND b.id=(x->>'id')::uuid AND b.expires_at=coalesce(b.generated_at,b.created_at)+interval '1 year';
UPDATE public.backup_policies b SET retention_years=(x->>'retention_years')::integer FROM private.annual_retention_rollout_v1 j CROSS JOIN LATERAL jsonb_array_elements(j.payload->'policies') x WHERE j.name='before' AND b.id=(x->>'id')::uuid AND b.retention_years=1;
UPDATE public.production_archive_manifests b SET retention_until=(x->>'retention_until')::timestamptz FROM private.annual_retention_rollout_v1 j CROSS JOIN LATERAL jsonb_array_elements(j.payload->'manifests') x WHERE j.name='before' AND b.id=(x->>'id')::uuid AND b.retention_until=coalesce(b.verified_at,b.archived_at,b.created_at)+interval '1 year';
DO $guard$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.admin_batch_closed_lifecycle_guard()'::regprocedure) IS DISTINCT FROM '6a42ae425f9e6adbcd573d869715382c' THEN RAISE EXCEPTION 'ANNUAL_RETENTION_ROLLBACK_DRIFT: private.admin_batch_closed_lifecycle_guard'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION private.admin_batch_closed_lifecycle_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE row_body jsonb; batch_id uuid; batches uuid[]; closed_at timestamptz;
BEGIN
 IF TG_OP='UPDATE' AND (to_jsonb(NEW)-ARRAY['updated_at','notes']) IS NOT DISTINCT FROM
    (to_jsonb(OLD)-ARRAY['updated_at','notes']) THEN RETURN NEW; END IF;
 -- Both sides matter: moving a piece or relationship away cannot reopen a closed batch.
 FOR row_body IN SELECT value FROM jsonb_array_elements(CASE WHEN TG_OP='UPDATE' THEN jsonb_build_array(to_jsonb(OLD),to_jsonb(NEW)) ELSE jsonb_build_array(to_jsonb(NEW)) END) LOOP
  IF TG_TABLE_NAME IN('production_pieces','production_lots') THEN
   batches:=ARRAY[(row_body->>'pcp_import_batch_id')::uuid];
  ELSE
   SELECT array_agg(DISTINCT candidate) INTO batches FROM (
    SELECT p.pcp_import_batch_id candidate FROM public.production_pieces p
     WHERE p.id IN((row_body->>'piece_id')::uuid,(row_body->>'original_piece_id')::uuid,(row_body->>'replacement_piece_id')::uuid)
    UNION SELECT l.pcp_import_batch_id FROM public.production_lots l WHERE l.id=(row_body->>'lot_id')::uuid
    UNION SELECT p.pcp_import_batch_id FROM public.quality_nonconformities q JOIN public.production_pieces p ON p.id=q.piece_id WHERE q.id=(row_body->>'nonconformity_id')::uuid
    UNION SELECT l.pcp_import_batch_id FROM public.quality_nonconformities q JOIN public.production_lots l ON l.id=q.lot_id WHERE q.id=(row_body->>'nonconformity_id')::uuid
   ) ids;
  END IF;
  FOREACH batch_id IN ARRAY coalesce(batches,'{}'::uuid[]) LOOP
   SELECT b.production_closed_at INTO closed_at FROM public.promob_import_batches b WHERE b.id=batch_id FOR KEY SHARE;
   IF closed_at IS NOT NULL THEN RAISE EXCEPTION 'A produção deste lote foi encerrada administrativamente; consulte seu histórico PCP.' USING errcode='55000'; END IF;
  END LOOP;
 END LOOP;
 RETURN NEW;
END $function$
;
NOTIFY pgrst,'reload schema';
COMMIT;
