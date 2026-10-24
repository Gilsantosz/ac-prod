-- 12-month detail retention; annual quantitative reports survive verified archiving.
-- No detail, file or archive object is removed by this migration.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE TABLE private.annual_production_history_v1(
 sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE RESTRICT,
 report_year integer NOT NULL CHECK(report_year BETWEEN 2000 AND 2200),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
 lot_fingerprints jsonb NOT NULL CHECK(jsonb_typeof(lot_fingerprints)='object'),
 captured_at timestamptz NOT NULL DEFAULT now(),captured_by uuid NOT NULL,
 PRIMARY KEY(sector_id,report_year));
ALTER TABLE private.annual_production_history_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.annual_production_history_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE private.annual_retention_rollout_v1(name text PRIMARY KEY,payload jsonb NOT NULL);
ALTER TABLE private.annual_retention_rollout_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.annual_retention_rollout_v1 FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO private.annual_retention_rollout_v1 VALUES('before',jsonb_build_object(
 'batches',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'retention_until',retention_until)),'[]') FROM public.promob_import_batches),
 'lots',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'retention_until',retention_until)),'[]') FROM public.production_lots),
 'files',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'expires_at',expires_at)),'[]') FROM public.backup_files),
 'manifests',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'retention_until',retention_until)),'[]') FROM public.production_archive_manifests),
 'policies',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'retention_years',retention_years)),'[]') FROM public.backup_policies)));

CREATE FUNCTION private.annual_history_sector_v1() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE)
 OR EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND permissions ? 'view_dashboards' AND permissions->'view_dashboards' IS DISTINCT FROM 'true'::jsonb)
 OR NOT coalesce(public.has_permission('view_dashboards'),false) THEN RAISE EXCEPTION 'Sem permissão para consultar o histórico anual.' USING errcode='42501'; END IF;
 selected:=private.ws_requested_sector();
 IF selected IS NULL OR NOT coalesce(private.sector_can_read(selected),false) THEN RAISE EXCEPTION 'Setor sem autorização.' USING errcode='42501'; END IF;
 RETURN selected;
END $fn$;

CREATE FUNCTION private.annual_lot_fingerprint_v1(p_lot uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT md5(jsonb_build_object(
 'metric_definition',(SELECT md5(prosrc) FROM pg_proc WHERE oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure),
 'routing',(SELECT coalesce(jsonb_agg(md5(to_jsonb(r)::text) ORDER BY id),'[]') FROM public.routing_steps r),
 'cells',(SELECT coalesce(jsonb_agg(md5(to_jsonb(c)::text) ORDER BY id),'[]') FROM public.cells c),
 'batch',(SELECT md5((to_jsonb(b)-'retention_until')::text) FROM public.promob_import_batches b WHERE id=(SELECT pcp_import_batch_id FROM public.production_lots WHERE id=p_lot)),
 'imports',(SELECT coalesce(jsonb_agg(md5(to_jsonb(i)::text) ORDER BY id),'[]') FROM private.external_packaging_imports i WHERE batch_id=(SELECT pcp_import_batch_id FROM public.production_lots WHERE id=p_lot)),
 'evidence',(SELECT coalesce(jsonb_agg(md5(to_jsonb(e)::text) ORDER BY e.import_id,e.piece_id,e.step_code),'[]') FROM private.external_packaging_evidence e JOIN public.production_pieces p ON p.id=e.piece_id WHERE p.lot_id=p_lot),
 'projections',(SELECT coalesce(jsonb_agg(md5(to_jsonb(c)::text) ORDER BY c.decision_id),'[]') FROM private.external_completion_decision_projections c JOIN private.external_packaging_decisions d ON d.id=c.decision_id JOIN public.production_pieces p ON p.id=d.piece_id WHERE p.lot_id=p_lot),
 'pieces',(SELECT coalesce(jsonb_agg(md5(to_jsonb(p)::text) ORDER BY id),'[]') FROM public.production_pieces p WHERE lot_id=p_lot),
 'entries',(SELECT coalesce(jsonb_agg(md5(to_jsonb(e)::text) ORDER BY id),'[]') FROM public.production_entries e WHERE lot_id=p_lot),
 'items',(SELECT coalesce(jsonb_agg(md5(to_jsonb(i)::text) ORDER BY id),'[]') FROM public.production_lot_items i WHERE lot_id=p_lot),
 'images',(SELECT coalesce(jsonb_agg(md5(to_jsonb(i)::text) ORDER BY id),'[]') FROM public.pcp_piece_images i WHERE batch_id=(SELECT pcp_import_batch_id FROM public.production_lots WHERE id=p_lot)),
 'rows',(SELECT coalesce(jsonb_agg(md5(to_jsonb(r)::text) ORDER BY id),'[]') FROM public.pcp_import_rows r WHERE batch_id=(SELECT pcp_import_batch_id FROM public.production_lots WHERE id=p_lot)),
 'readings',(SELECT coalesce(jsonb_agg(md5(to_jsonb(r)::text) ORDER BY id),'[]') FROM public.production_stage_readings r WHERE lot_id=p_lot),
 'steps',(SELECT coalesce(jsonb_agg(md5(to_jsonb(r)::text) ORDER BY id),'[]') FROM public.lot_step_events r WHERE lot_id=p_lot),
 'decisions',(SELECT coalesce(jsonb_agg(md5(to_jsonb(d)::text) ORDER BY d.id),'[]')
 FROM private.external_packaging_decisions d JOIN public.production_pieces p ON p.id=d.piece_id WHERE p.lot_id=p_lot))::text)
$fn$;

CREATE FUNCTION private.read_annual_production_history_v1(p_year integer) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path=pg_catalog SET statement_timeout='25s' AS $fn$
DECLARE selected uuid; external jsonb; registered jsonb; saved private.annual_production_history_v1; old_registered jsonb; old_external jsonb; old_cutting jsonb;
BEGIN
 selected:=private.annual_history_sector_v1();
 IF p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2200 THEN RAISE EXCEPTION 'Ano inválido.' USING errcode='22023'; END IF;
 external:=private.dashboard_external_completion_metrics_v1(make_date(p_year,1,1),make_date(p_year,12,31));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'lot_id',e.lot_id,'date',e.date,'shift',e.shift,'cell',e.cell,'hour',e.hour,'produced',e.produced,'target',e.target,'scrap',e.scrap,'downtime',e.downtime,'created_at',e.created_at,'process_step',e.process_step,'entry_mode',e.entry_mode,'source',e.source,'is_manual',e.is_manual,'approval_status',e.approval_status,'metric_unit',e.metric_unit,'metric_unit_label',e.metric_unit_label,'metric_name',e.metric_name,'planned_capacity',e.planned_capacity,'planned_target',e.planned_target,'realized_quantity',e.realized_quantity,'sheet_count',e.sheet_count,'edge_meters',e.edge_meters,'pieces_quantity',e.pieces_quantity,'covers_quantity',e.covers_quantity,'operation_name',e.operation_name,'route_name',e.route_name) ORDER BY e.date,e.id),'[]') INTO registered FROM public.production_entries e
 WHERE e.date>=make_date(p_year,1,1) AND e.date<make_date(p_year+1,1,1)
 AND private.ws_matches_in_sector(selected,'production_entries',to_jsonb(e)) AND public.profile_can_access_cell(e.cell);
 SELECT * INTO saved FROM private.annual_production_history_v1 WHERE sector_id=selected AND report_year=p_year;
 -- Archived rows are included only after their verified purge. Live rows always win until that point.
 SELECT coalesce(jsonb_agg(item),'[]') INTO old_registered FROM jsonb_array_elements(coalesce(saved.payload->'registered','[]')) item
 JOIN public.production_lots lot ON lot.id::text=item->>'lot_id'
 WHERE lot.detail_archived_at IS NOT NULL AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(lot))
 AND public.profile_can_access_cell(item->>'cell')
 AND (public.current_profile_has_global_cell_access() OR lot.id IN(SELECT public.current_profile_readable_lot_ids()));
 SELECT coalesce(jsonb_agg(item),'[]') INTO old_external FROM jsonb_array_elements(coalesce(saved.payload->'external','[]')) item
 JOIN public.production_lots lot ON lot.id::text=item->>'lot_id'
 WHERE lot.detail_archived_at IS NOT NULL AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(lot))
 AND public.profile_can_access_cell(item->>'cell')
 AND (public.current_profile_has_global_cell_access() OR lot.id IN(SELECT public.current_profile_readable_lot_ids()));
 SELECT coalesce(jsonb_agg(item),'[]') INTO old_cutting FROM jsonb_array_elements(coalesce(saved.payload->'cutting','[]')) item
 JOIN public.production_lots lot ON lot.id::text=item->>'lot_id'
 WHERE lot.detail_archived_at IS NOT NULL AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(lot))
 AND public.profile_can_access_cell(coalesce(item->>'cell',item->>'cell_name'))
 AND (public.current_profile_has_global_cell_access() OR lot.id IN(SELECT public.current_profile_readable_lot_ids()));
 RETURN jsonb_build_object('version',1,'year',p_year,'sector_id',selected,
 'registered',registered||old_registered,'external',coalesce(external->'entries','[]')||old_external,
 'cutting',coalesce(external->'cutting','[]')||old_cutting,'warnings',coalesce(external->'warnings','[]'),
 'consolidated_at',saved.captured_at,'retention_months',12,'archived_rows',jsonb_array_length(old_registered)+jsonb_array_length(old_external));
END $fn$;
CREATE FUNCTION public.get_annual_production_history_v1(p_year integer) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT private.read_annual_production_history_v1(p_year)
$fn$;

CREATE FUNCTION public.consolidate_annual_production_history_v1(p_year integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog SET statement_timeout='30s' AS $fn$
DECLARE selected uuid; data jsonb; fingerprints jsonb; verified jsonb;
BEGIN
 selected:=private.annual_history_sector_v1();
 IF public.get_my_role() IS DISTINCT FROM 'admin' OR NOT coalesce(public.current_profile_has_global_cell_access(),false)
 THEN RAISE EXCEPTION 'A consolidação exige administrador com acesso completo às células do setor.' USING errcode='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('annual-summary/'||selected::text||'/'||p_year::text,0));
 SELECT coalesce(jsonb_object_agg(lot.id::text,private.annual_lot_fingerprint_v1(lot.id)),'{}') INTO fingerprints
 FROM public.production_lots lot WHERE private.ws_matches_in_sector(selected,'production_lots',to_jsonb(lot)) AND lot.detail_archived_at IS NULL;
 data:=private.read_annual_production_history_v1(p_year);
 SELECT coalesce(jsonb_object_agg(lot.id::text,private.annual_lot_fingerprint_v1(lot.id)),'{}') INTO verified
 FROM public.production_lots lot WHERE private.ws_matches_in_sector(selected,'production_lots',to_jsonb(lot)) AND lot.detail_archived_at IS NULL;
 IF fingerprints IS DISTINCT FROM verified THEN RAISE EXCEPTION 'A produção mudou durante a consolidação. Atualize e tente novamente.' USING errcode='40001'; END IF;
 INSERT INTO private.annual_production_history_v1(sector_id,report_year,payload,lot_fingerprints,captured_by)
 VALUES(selected,p_year,data,fingerprints,auth.uid()) ON CONFLICT(sector_id,report_year) DO UPDATE
 SET payload=excluded.payload,lot_fingerprints=excluded.lot_fingerprints,captured_at=now(),captured_by=excluded.captured_by;
 RETURN data||jsonb_build_object('consolidated_at',now());
END $fn$;

CREATE FUNCTION private.require_annual_summary_before_purge_v1(p_lot uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid; fingerprint text; yr integer; lot public.production_lots;
BEGIN
 SELECT * INTO STRICT lot FROM public.production_lots WHERE id=p_lot;
 SELECT sector_id INTO selected FROM private.ws_ownership WHERE relation_name='production_lots' AND resource_id::text=p_lot::text;
 IF selected IS NULL THEN RAISE EXCEPTION 'ANNUAL_HISTORY_SECTOR_REQUIRED'; END IF;
 fingerprint:=private.annual_lot_fingerprint_v1(p_lot);
 FOR yr IN
 SELECT DISTINCT year_number FROM(
 SELECT extract(year FROM date)::integer year_number FROM public.production_entries WHERE lot_id=p_lot
 UNION SELECT extract(year FROM (i.completed_at AT TIME ZONE 'America/Sao_Paulo'))::integer FROM private.external_packaging_imports i WHERE i.batch_id=lot.pcp_import_batch_id
 UNION SELECT extract(year FROM (d.processed_at AT TIME ZONE 'America/Sao_Paulo'))::integer FROM private.external_packaging_decisions d JOIN public.production_pieces p ON p.id=d.piece_id WHERE p.lot_id=p_lot
 ) years WHERE year_number IS NOT NULL
 LOOP
 IF NOT EXISTS(SELECT 1 FROM private.annual_production_history_v1 WHERE sector_id=selected AND report_year=yr AND lot_fingerprints->>p_lot::text=fingerprint)
 THEN RAISE EXCEPTION 'ANNUAL_SUMMARY_REQUIRED: consolide o ano % antes de retirar o detalhe do lote.',yr USING errcode='55000'; END IF;
 END LOOP;
END $fn$;

DO $guard$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.create_pcp_import_batch(jsonb)'::regprocedure) IS DISTINCT FROM '086e9322876b6deb0315832a7b38d31f' THEN RAISE EXCEPTION 'ANNUAL_RETENTION_SOURCE_DRIFT: public.create_pcp_import_batch'; END IF; END $guard$;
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
   p_file->>'raw_xml_storage_path',now()+interval '1 year','realizado') returning * into result;
 return to_jsonb(result);
end $function$

;

DO $guard$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.mark_production_lot_retention()'::regprocedure) IS DISTINCT FROM '8cd2d71b63d363f4ea8e89ac55fe9382' THEN RAISE EXCEPTION 'ANNUAL_RETENTION_SOURCE_DRIFT: public.mark_production_lot_retention'; END IF; END $guard$;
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
      NEW.closed_at + interval '12 months'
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

DO $guard$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.complete_production_archive_job(uuid,uuid,text,text,bigint,jsonb,boolean)'::regprocedure) IS DISTINCT FROM 'dc3899bc4314afe9074a644c2e3b790d' THEN RAISE EXCEPTION 'ANNUAL_RETENTION_SOURCE_DRIFT: public.complete_production_archive_job'; END IF; END $guard$;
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
    now() + interval '12 months',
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

DO $guard$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.purge_archived_production_lot_detail(uuid)'::regprocedure) IS DISTINCT FROM '2ac9aa0cffa078255c4db78cdc4bf3b2' THEN RAISE EXCEPTION 'ANNUAL_RETENTION_SOURCE_DRIFT: public.purge_archived_production_lot_detail'; END IF; END $guard$;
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
     OR v_lot.closed_at > now() - interval '1 year' THEN
    RAISE EXCEPTION 'LOT_NOT_PURGEABLE'
      USING ERRCODE = '55000';
  END IF;

  PERFORM private.require_annual_summary_before_purge_v1(v_lot.id);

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

DO $guard$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.admin_batch_closed_lifecycle_guard()'::regprocedure) IS DISTINCT FROM '5f3c28453d73190cb05226c9a9782ca4' THEN RAISE EXCEPTION 'ANNUAL_RETENTION_SOURCE_DRIFT: private.admin_batch_closed_lifecycle_guard'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION private.admin_batch_closed_lifecycle_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE row_body jsonb; batch_id uuid; batches uuid[]; closed_at timestamptz;
BEGIN
 -- Database-owner maintenance may adjust only retention metadata, never production state.
 IF TG_OP='UPDATE' AND TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='production_lots'
 AND session_user IN('postgres','supabase_admin')
 AND coalesce(current_setting('role',true),'none') IN('none','postgres','supabase_admin')
 AND (to_jsonb(NEW)-ARRAY['updated_at','retention_until']) IS NOT DISTINCT FROM
     (to_jsonb(OLD)-ARRAY['updated_at','retention_until']) THEN RETURN NEW; END IF;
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

CREATE FUNCTION private.normalize_file_retention_one_year_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 IF TG_TABLE_NAME='backup_files' THEN NEW.expires_at:=coalesce(NEW.generated_at,NEW.created_at,now())+interval '1 year';
 ELSE NEW.retention_until:=coalesce(NEW.created_at,now())+interval '1 year'; END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER annual_retention_batch BEFORE INSERT ON public.promob_import_batches FOR EACH ROW EXECUTE FUNCTION private.normalize_file_retention_one_year_v1();
CREATE TRIGGER annual_retention_backup BEFORE INSERT ON public.backup_files FOR EACH ROW EXECUTE FUNCTION private.normalize_file_retention_one_year_v1();
ALTER TABLE public.backup_policies ALTER COLUMN retention_years SET DEFAULT 1;
UPDATE public.backup_policies SET retention_years=1 WHERE retention_years IS DISTINCT FROM 1;
UPDATE public.promob_import_batches SET retention_until=created_at+interval '1 year' WHERE retention_until IS DISTINCT FROM created_at+interval '1 year';
UPDATE public.backup_files SET expires_at=coalesce(generated_at,created_at)+interval '1 year' WHERE expires_at IS DISTINCT FROM coalesce(generated_at,created_at)+interval '1 year';
UPDATE public.production_lots SET retention_until=closed_at+interval '1 year' WHERE closed_at IS NOT NULL AND retention_until IS DISTINCT FROM closed_at+interval '1 year';
UPDATE public.production_archive_manifests SET retention_until=coalesce(verified_at,archived_at,created_at)+interval '1 year' WHERE retention_until IS DISTINCT FROM coalesce(verified_at,archived_at,created_at)+interval '1 year';

REVOKE ALL ON FUNCTION private.annual_history_sector_v1(),private.annual_lot_fingerprint_v1(uuid),private.read_annual_production_history_v1(integer),private.require_annual_summary_before_purge_v1(uuid),private.normalize_file_retention_one_year_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.read_annual_production_history_v1(integer) TO authenticated;
REVOKE ALL ON FUNCTION public.get_annual_production_history_v1(integer),public.consolidate_annual_production_history_v1(integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.get_annual_production_history_v1(integer),public.consolidate_annual_production_history_v1(integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
