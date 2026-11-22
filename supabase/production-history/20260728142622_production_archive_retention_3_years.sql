-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260728142622 / nome production_archive_retention_3_years. Registro histórico: NÃO reaplicar.

-- AC.Prod — arquivamento quente/frio e retenção automática por 3 anos.
--
-- O banco mantém o detalhe de lotes encerrados por 60 dias. Depois disso,
-- uma Edge Function gera arquivo gzip, confere hash/contagens e somente então
-- chama a purga transacional. O objeto verificado expira após 36 meses.

BEGIN;

ALTER TABLE public.production_lots
  ADD COLUMN IF NOT EXISTS detail_archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archive_manifest_id uuid,
  ADD COLUMN IF NOT EXISTS archive_storage_path text;

UPDATE public.backup_policies
SET retention_years = 3,
    updated_at = now()
WHERE retention_years <> 3;

UPDATE public.backup_files
SET expires_at = LEAST(
  COALESCE(expires_at, generated_at + interval '36 months'),
  generated_at + interval '36 months'
)
WHERE expires_at IS NULL
   OR expires_at > generated_at + interval '36 months';

CREATE TABLE IF NOT EXISTS public.production_archive_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lot_id uuid NOT NULL
    REFERENCES public.production_lots(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'archived', 'purged', 'failed')),
  attempt_count integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  lock_token uuid,
  started_at timestamptz,
  finished_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lot_id)
);

CREATE INDEX IF NOT EXISTS idx_production_archive_jobs_claim
  ON public.production_archive_jobs (status, available_at, created_at)
  WHERE status IN ('pending', 'failed');

CREATE TABLE IF NOT EXISTS public.production_archive_manifests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL UNIQUE
    REFERENCES public.production_archive_jobs(id) ON DELETE RESTRICT,
  lot_id uuid NOT NULL UNIQUE
    REFERENCES public.production_lots(id) ON DELETE RESTRICT,
  storage_bucket text NOT NULL DEFAULT 'production-archive',
  storage_path text NOT NULL UNIQUE,
  content_type text NOT NULL DEFAULT 'application/gzip',
  schema_version integer NOT NULL DEFAULT 1,
  sha256 text NOT NULL,
  object_size_bytes bigint NOT NULL CHECK (object_size_bytes > 0),
  row_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  archived_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz NOT NULL,
  purged_at timestamptz,
  retention_until timestamptz NOT NULL,
  deleted_at timestamptz,
  deletion_tombstone jsonb,
  status text NOT NULL DEFAULT 'verified'
    CHECK (status IN ('verified', 'purged', 'expired', 'error')),
  legal_hold boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT production_archive_manifests_sha256
    CHECK (sha256 ~ '^[0-9a-f]{64}$')
);

CREATE INDEX IF NOT EXISTS idx_archive_manifests_retention
  ON public.production_archive_manifests (retention_until)
  WHERE deleted_at IS NULL AND legal_hold IS FALSE;

CREATE TABLE IF NOT EXISTS public.audit_archive_manifests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_bucket text NOT NULL DEFAULT 'production-archive',
  storage_path text NOT NULL UNIQUE,
  sha256 text NOT NULL
    CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  object_size_bytes bigint NOT NULL CHECK (object_size_bytes > 0),
  row_count integer NOT NULL CHECK (row_count > 0),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now(),
  retention_until timestamptz NOT NULL,
  deleted_at timestamptz,
  deletion_tombstone jsonb,
  legal_hold boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'purged'
    CHECK (status IN ('verified', 'purged', 'expired', 'error')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_archive_manifests_retention
  ON public.audit_archive_manifests (retention_until)
  WHERE deleted_at IS NULL AND legal_hold IS FALSE;

ALTER TABLE public.production_archive_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_archive_manifests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_archive_manifests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.production_archive_jobs,
  public.production_archive_manifests,
  public.audit_archive_manifests
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE
  public.production_archive_jobs,
  public.production_archive_manifests,
  public.audit_archive_manifests
TO authenticated;

GRANT ALL ON TABLE
  public.production_archive_jobs,
  public.production_archive_manifests,
  public.audit_archive_manifests
TO service_role;

DROP POLICY IF EXISTS production_archive_jobs_admin_read
  ON public.production_archive_jobs;
CREATE POLICY production_archive_jobs_admin_read
  ON public.production_archive_jobs
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles profile
      WHERE profile.id = (SELECT auth.uid())
        AND profile.active IS DISTINCT FROM false
        AND profile.role IN ('admin', 'manager')
    )
  );

DROP POLICY IF EXISTS production_archive_manifests_admin_read
  ON public.production_archive_manifests;
CREATE POLICY production_archive_manifests_admin_read
  ON public.production_archive_manifests
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles profile
      WHERE profile.id = (SELECT auth.uid())
        AND profile.active IS DISTINCT FROM false
        AND profile.role IN ('admin', 'manager')
    )
  );

DROP POLICY IF EXISTS audit_archive_manifests_admin_read
  ON public.audit_archive_manifests;
CREATE POLICY audit_archive_manifests_admin_read
  ON public.audit_archive_manifests
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles profile
      WHERE profile.id = (SELECT auth.uid())
        AND profile.active IS DISTINCT FROM false
        AND profile.role IN ('admin', 'manager')
    )
  );

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES (
  'production-archive',
  'production-archive',
  false,
  52428800
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit;

-- Nenhum cliente grava ou remove arquivos deste bucket. A Edge Function usa
-- service_role e a Storage API.
DROP POLICY IF EXISTS production_archive_admin_read
  ON storage.objects;
CREATE POLICY production_archive_admin_read
  ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'production-archive'
    AND EXISTS (
      SELECT 1
      FROM public.profiles profile
      WHERE profile.id = (SELECT auth.uid())
        AND profile.active IS DISTINCT FROM false
        AND profile.role IN ('admin', 'manager')
    )
  );

CREATE OR REPLACE FUNCTION public.enqueue_production_archive_jobs(
  p_limit integer DEFAULT 100
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_inserted integer := 0;
BEGIN
  INSERT INTO public.production_archive_jobs (lot_id, status, available_at)
  SELECT lot.id, 'pending', now()
  FROM public.production_lots lot
  WHERE lot.closed_at IS NOT NULL
    AND lot.closed_at <= now() - interval '60 days'
    AND lot.legal_hold IS FALSE
    AND lot.detail_archived_at IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.production_archive_manifests manifest
      WHERE manifest.lot_id = lot.id
        AND manifest.status IN ('verified', 'purged')
    )
  ORDER BY lot.closed_at
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 1000)
  ON CONFLICT (lot_id) DO UPDATE
  SET status = CASE
        WHEN public.production_archive_jobs.status = 'failed'
          THEN 'pending'
        ELSE public.production_archive_jobs.status
      END,
      available_at = CASE
        WHEN public.production_archive_jobs.status = 'failed'
          THEN now()
        ELSE public.production_archive_jobs.available_at
      END,
      updated_at = now()
  WHERE public.production_archive_jobs.status = 'failed';

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.enqueue_production_archive_jobs(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_production_archive_jobs(integer)
  TO service_role;

CREATE OR REPLACE FUNCTION public.claim_production_archive_jobs(
  p_limit integer DEFAULT 5,
  p_lock_token uuid DEFAULT gen_random_uuid()
)
RETURNS SETOF public.production_archive_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT job.id
    FROM public.production_archive_jobs job
    WHERE (
      job.status IN ('pending', 'failed')
      AND job.available_at <= now()
    )
    OR (
      job.status = 'processing'
      AND job.locked_at < now() - interval '30 minutes'
    )
    ORDER BY job.created_at
    FOR UPDATE SKIP LOCKED
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 5), 1), 20)
  )
  UPDATE public.production_archive_jobs job
  SET status = 'processing',
      attempt_count = job.attempt_count + 1,
      lock_token = p_lock_token,
      locked_at = now(),
      started_at = COALESCE(job.started_at, now()),
      last_error = NULL,
      updated_at = now()
  FROM due
  WHERE job.id = due.id
  RETURNING job.*;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_production_archive_jobs(integer, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_production_archive_jobs(integer, uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.archive_production_lot_payload(
  p_lot_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_payload jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.production_lots lot
    WHERE lot.id = p_lot_id
      AND lot.closed_at IS NOT NULL
      AND lot.closed_at <= now() - interval '60 days'
      AND lot.legal_hold IS FALSE
  ) THEN
    RAISE EXCEPTION 'LOT_NOT_ELIGIBLE_FOR_ARCHIVE'
      USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_build_object(
    'schema_version', 1,
    'generated_at', now(),
    'lot', to_jsonb(lot),
    'order', (
      SELECT to_jsonb(production_order)
      FROM public.production_orders production_order
      WHERE production_order.id = COALESCE(lot.production_order_id, lot.order_id)
    ),
    'pieces', (
      SELECT COALESCE(jsonb_agg(to_jsonb(piece) ORDER BY piece.created_at), '[]'::jsonb)
      FROM public.production_pieces piece
      WHERE piece.lot_id = lot.id
    ),
    'stage_readings', (
      SELECT COALESCE(jsonb_agg(to_jsonb(reading) ORDER BY reading.created_at), '[]'::jsonb)
      FROM public.production_stage_readings reading
      WHERE reading.lot_id = lot.id
    ),
    'collection_events', (
      SELECT COALESCE(jsonb_agg(to_jsonb(event) ORDER BY event.created_at), '[]'::jsonb)
      FROM public.production_collection_events event
      WHERE event.lot_id = lot.id
    ),
    'production_entries', (
      SELECT COALESCE(jsonb_agg(to_jsonb(entry) ORDER BY entry.created_at), '[]'::jsonb)
      FROM public.production_entries entry
      WHERE entry.lot_id = lot.id
         OR (
           entry.lot_id IS NULL
           AND entry.lot_code = lot.lot_code
         )
    ),
    'production_events', (
      SELECT COALESCE(jsonb_agg(to_jsonb(event) ORDER BY event.created_at), '[]'::jsonb)
      FROM public.production_events event
      WHERE event.lot_id = lot.id
    ),
    'lot_step_events', (
      SELECT COALESCE(jsonb_agg(to_jsonb(event) ORDER BY event.created_at), '[]'::jsonb)
      FROM public.lot_step_events event
      WHERE event.lot_id = lot.id
    ),
    'production_lot_items', (
      SELECT COALESCE(jsonb_agg(to_jsonb(item)), '[]'::jsonb)
      FROM public.production_lot_items item
      WHERE item.lot_id = lot.id
    ),
    'legacy_lot_items', (
      SELECT COALESCE(jsonb_agg(to_jsonb(item)), '[]'::jsonb)
      FROM public.lot_items item
      WHERE item.lot_id = lot.id
    ),
    'routes', (
      SELECT COALESCE(jsonb_agg(to_jsonb(route) ORDER BY route.step_order), '[]'::jsonb)
      FROM public.production_routes route
      WHERE route.lot_id = lot.id
    ),
    'tags', (
      SELECT COALESCE(jsonb_agg(to_jsonb(tag)), '[]'::jsonb)
      FROM public.production_tags tag
      WHERE tag.lot_id = lot.id
         OR tag.piece_id IN (
           SELECT piece.id
           FROM public.production_pieces piece
           WHERE piece.lot_id = lot.id
         )
    ),
    'occurrences', (
      SELECT COALESCE(jsonb_agg(to_jsonb(occurrence) ORDER BY occurrence.created_at), '[]'::jsonb)
      FROM public.occurrences occurrence
      WHERE occurrence.lot_id = lot.id
         OR occurrence.piece_id IN (
           SELECT piece.id
           FROM public.production_pieces piece
           WHERE piece.lot_id = lot.id
         )
    ),
    'replacement_orders', (
      SELECT COALESCE(jsonb_agg(to_jsonb(replacement)), '[]'::jsonb)
      FROM public.replacement_orders replacement
      WHERE replacement.lot_id = lot.id
         OR replacement.original_piece_id IN (
           SELECT piece.id
           FROM public.production_pieces piece
           WHERE piece.lot_id = lot.id
         )
    ),
    'rework_orders', (
      SELECT COALESCE(jsonb_agg(to_jsonb(rework)), '[]'::jsonb)
      FROM public.rework_orders rework
      WHERE rework.original_piece_id IN (
        SELECT piece.id
        FROM public.production_pieces piece
        WHERE piece.lot_id = lot.id
      )
    )
  )
  INTO v_payload
  FROM public.production_lots lot
  WHERE lot.id = p_lot_id;

  RETURN v_payload;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.archive_production_lot_payload(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_production_lot_payload(uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.purge_archived_production_lot_detail(
  p_job_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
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
  FROM public.production_lots lot
  WHERE lot.id = v_manifest.lot_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_lot.legal_hold IS TRUE
     OR v_lot.closed_at IS NULL
     OR v_lot.closed_at > now() - interval '60 days' THEN
    RAISE EXCEPTION 'LOT_NOT_PURGEABLE'
      USING ERRCODE = '55000';
  END IF;

  SELECT count(*) INTO v_piece_count
  FROM public.production_pieces piece
  WHERE piece.lot_id = v_lot.id;

  SELECT count(*) INTO v_reading_count
  FROM public.production_stage_readings reading
  WHERE reading.lot_id = v_lot.id;

  SELECT count(*) INTO v_event_count
  FROM public.production_collection_events event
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
$$;

REVOKE EXECUTE ON FUNCTION public.purge_archived_production_lot_detail(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_archived_production_lot_detail(uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.complete_production_archive_job(
  p_job_id uuid,
  p_lock_token uuid,
  p_storage_path text,
  p_sha256 text,
  p_object_size_bytes bigint,
  p_row_counts jsonb,
  p_purge boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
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
$$;

REVOKE EXECUTE ON FUNCTION public.complete_production_archive_job(
  uuid, uuid, text, text, bigint, jsonb, boolean
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_production_archive_job(
  uuid, uuid, text, text, bigint, jsonb, boolean
) TO service_role;

CREATE OR REPLACE FUNCTION public.fail_production_archive_job(
  p_job_id uuid,
  p_lock_token uuid,
  p_error text
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  UPDATE public.production_archive_jobs
  SET status = 'failed',
      available_at = now() + LEAST(
        interval '24 hours',
        interval '5 minutes' * power(2, LEAST(attempt_count, 8))
      ),
      lock_token = NULL,
      locked_at = NULL,
      last_error = left(COALESCE(p_error, 'Falha desconhecida'), 1000),
      updated_at = now()
  WHERE id = p_job_id
    AND lock_token = p_lock_token;
$$;

REVOKE EXECUTE ON FUNCTION public.fail_production_archive_job(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_production_archive_job(uuid, uuid, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.complete_audit_archive_batch(
  p_log_ids uuid[],
  p_storage_path text,
  p_sha256 text,
  p_object_size_bytes bigint,
  p_period_start timestamptz,
  p_period_end timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_expected integer := COALESCE(cardinality(p_log_ids), 0);
  v_eligible integer := 0;
  v_deleted integer := 0;
  v_manifest_id uuid;
BEGIN
  IF v_expected < 1
     OR v_expected > 5000
     OR p_sha256 !~ '^[0-9a-f]{64}$'
     OR p_object_size_bytes <= 0
     OR NULLIF(btrim(p_storage_path), '') IS NULL THEN
    RAISE EXCEPTION 'INVALID_AUDIT_ARCHIVE_VERIFICATION'
      USING ERRCODE = '22023';
  END IF;

  SELECT count(*)
  INTO v_eligible
  FROM public.system_audit_logs audit
  WHERE audit.id = ANY(p_log_ids)
    AND audit.created_at <= now() - interval '90 days';

  IF v_eligible <> v_expected THEN
    RAISE EXCEPTION 'AUDIT_ARCHIVE_SET_CHANGED'
      USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.audit_archive_manifests (
    storage_path,
    sha256,
    object_size_bytes,
    row_count,
    period_start,
    period_end,
    archived_at,
    retention_until,
    status
  )
  VALUES (
    p_storage_path,
    p_sha256,
    p_object_size_bytes,
    v_expected,
    p_period_start,
    p_period_end,
    now(),
    now() + interval '36 months',
    'verified'
  )
  RETURNING id INTO v_manifest_id;

  DELETE FROM public.system_audit_logs audit
  WHERE audit.id = ANY(p_log_ids)
    AND audit.created_at <= now() - interval '90 days';

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted <> v_expected THEN
    RAISE EXCEPTION 'AUDIT_ARCHIVE_DELETE_MISMATCH'
      USING ERRCODE = '40001';
  END IF;

  UPDATE public.audit_archive_manifests
  SET status = 'purged',
      updated_at = now()
  WHERE id = v_manifest_id;

  RETURN jsonb_build_object(
    'success', true,
    'manifest_id', v_manifest_id,
    'archived_rows', v_expected,
    'purged_rows', v_deleted
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.complete_audit_archive_batch(
  uuid[], text, text, bigint, timestamptz, timestamptz
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_audit_archive_batch(
  uuid[], text, text, bigint, timestamptz, timestamptz
) TO service_role;

-- Auditoria de negócio compacta. Atualizações exclusivamente técnicas de
-- progresso/versão não geram uma nova cópia integral do lote.
CREATE OR REPLACE FUNCTION public.audit_table_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_profile record;
  v_old_full jsonb := NULL;
  v_new_full jsonb := NULL;
  v_old_diff jsonb := NULL;
  v_new_diff jsonb := NULL;
  v_changed_fields text[] := '{}'::text[];
  v_entity_id text;
  v_excluded_fields text[] := ARRAY[
    'updated_at',
    'state_version',
    'progress_percent',
    'produced_quantity',
    'approved_quantity',
    'pending_quantity',
    'payload',
    'result_payload',
    'raw_cells',
    'broadcasted_at',
    'broadcast_error',
    'lot_state_version'
  ];
BEGIN
  SELECT profile.name, profile.email, profile.role
  INTO v_profile
  FROM public.profiles profile
  WHERE profile.id = (SELECT auth.uid())
  LIMIT 1;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_old_full := to_jsonb(OLD) - v_excluded_fields;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_new_full := to_jsonb(NEW) - v_excluded_fields;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    SELECT
      COALESCE(jsonb_object_agg(new_pair.key, new_pair.value), '{}'::jsonb),
      COALESCE(
        array_agg(new_pair.key ORDER BY new_pair.key),
        '{}'::text[]
      )
    INTO v_new_diff, v_changed_fields
    FROM jsonb_each(v_new_full) new_pair
    WHERE v_old_full -> new_pair.key IS DISTINCT FROM new_pair.value;

    IF cardinality(v_changed_fields) = 0 THEN
      RETURN NEW;
    END IF;

    SELECT COALESCE(jsonb_object_agg(old_pair.key, old_pair.value), '{}'::jsonb)
    INTO v_old_diff
    FROM jsonb_each(v_old_full) old_pair
    WHERE old_pair.key = ANY(v_changed_fields);
  ELSIF TG_OP = 'INSERT' THEN
    v_new_diff := v_new_full;
    v_changed_fields := ARRAY(SELECT jsonb_object_keys(v_new_full));
  ELSE
    v_old_diff := v_old_full;
    v_changed_fields := ARRAY(SELECT jsonb_object_keys(v_old_full));
  END IF;

  v_entity_id := CASE
    WHEN TG_OP = 'DELETE' THEN v_old_full ->> 'id'
    ELSE v_new_full ->> 'id'
  END;

  INSERT INTO public.system_audit_logs (
    user_id,
    user_name,
    user_email,
    user_role,
    action,
    entity,
    entity_id,
    old_value,
    new_value,
    metadata,
    created_at
  )
  VALUES (
    (SELECT auth.uid()),
    v_profile.name,
    v_profile.email,
    v_profile.role,
    lower(TG_OP),
    TG_TABLE_NAME,
    v_entity_id,
    v_old_diff,
    v_new_diff,
    jsonb_build_object(
      'trigger', true,
      'table', TG_TABLE_NAME,
      'changed_fields', v_changed_fields
    ),
    now()
  );

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.audit_table_changes()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_table_changes()
  TO service_role;

CREATE OR REPLACE FUNCTION public.verify_archive_cron_secret(p_secret text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
  SELECT length(COALESCE(p_secret, '')) >= 32
    AND EXISTS (
      SELECT 1
      FROM public.internal_edge_secrets secret
      WHERE secret.name = 'archive-production-history'
        AND secret.secret_hash = extensions.digest(p_secret, 'sha256')
    );
$$;

REVOKE EXECUTE ON FUNCTION public.verify_archive_cron_secret(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_archive_cron_secret(text)
  TO service_role;

-- Agenda a Edge Function fora do horário produtivo. O segredo é armazenado
-- apenas como hash na tabela e embutido no comando protegido do pg_cron.
DO $$
DECLARE
  v_secret text := encode(extensions.gen_random_bytes(32), 'hex');
  v_job_id bigint;
BEGIN
  INSERT INTO public.internal_edge_secrets (name, secret_hash, rotated_at)
  VALUES (
    'archive-production-history',
    extensions.digest(v_secret, 'sha256'),
    now()
  )
  ON CONFLICT (name) DO UPDATE
  SET secret_hash = EXCLUDED.secret_hash,
      rotated_at = now();

  FOR v_job_id IN
    SELECT jobid
    FROM cron.job
    WHERE jobname = 'run-archive-production-history'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  PERFORM cron.schedule(
    'run-archive-production-history',
    '30 5 * * *',
    format(
      $cron$
      SELECT net.http_post(
        url := 'https://uozuzdfvnufsjsonswag.supabase.co/functions/v1/archive-production-history',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', %L
        ),
        body := '{"limit":5,"purge":true,"expire":true}'::jsonb
      );
      $cron$,
      v_secret
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_acprod_capacity_health()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_database_bytes bigint;
  v_audit_bytes bigint;
  v_collection_bytes bigint;
  v_pending_archives bigint;
  v_failed_archives bigint;
  v_oldest_pending timestamptz;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles profile
    WHERE profile.id = (SELECT auth.uid())
      AND profile.active IS DISTINCT FROM false
      AND profile.role IN ('admin', 'manager')
  ) THEN
    RAISE EXCEPTION 'CAPACITY_PERMISSION_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  SELECT pg_database_size(current_database())
  INTO v_database_bytes;

  SELECT pg_total_relation_size('public.system_audit_logs'::regclass)
  INTO v_audit_bytes;

  SELECT
    pg_total_relation_size('public.production_collection_events'::regclass)
    + pg_total_relation_size('public.production_stage_readings'::regclass)
    + pg_total_relation_size('public.production_pieces'::regclass)
  INTO v_collection_bytes;

  SELECT
    count(*) FILTER (WHERE status IN ('pending', 'processing')),
    count(*) FILTER (WHERE status = 'failed'),
    min(created_at) FILTER (WHERE status IN ('pending', 'processing', 'failed'))
  INTO v_pending_archives, v_failed_archives, v_oldest_pending
  FROM public.production_archive_jobs;

  RETURN jsonb_build_object(
    'captured_at', now(),
    'database', jsonb_build_object(
      'bytes', v_database_bytes,
      'gigabytes', round(v_database_bytes::numeric / 1073741824, 3),
      'target_bytes', 5905580032,
      'warning_bytes', 4831838208,
      'status', CASE
        WHEN v_database_bytes >= 5905580032 THEN 'critical'
        WHEN v_database_bytes >= 4831838208 THEN 'warning'
        ELSE 'healthy'
      END
    ),
    'hot_tables', jsonb_build_object(
      'audit_bytes', v_audit_bytes,
      'collection_bytes', v_collection_bytes
    ),
    'archives', jsonb_build_object(
      'pending', v_pending_archives,
      'failed', v_failed_archives,
      'oldest_pending_at', v_oldest_pending
    ),
    'operational_policy', jsonb_build_object(
      'hot_detail_days', 60,
      'retention_months', 36,
      'collection_priority', 1
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_acprod_capacity_health()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_acprod_capacity_health()
  TO authenticated, service_role;

COMMENT ON TABLE public.production_archive_manifests IS
  'Manifestos verificados do histórico frio; objetos expiram automaticamente em 36 meses.';
COMMENT ON FUNCTION public.purge_archived_production_lot_detail(uuid) IS
  'Purga detalhe quente somente depois de arquivo verificado por hash e contagem.';

COMMIT;
