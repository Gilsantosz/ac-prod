-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260728142540 / nome collection_concurrency_broadcast. Registro histórico: NÃO reaplicar.

-- AC.Prod — consistência concorrente do lote e Realtime segmentado.
--
-- Objetivos:
-- 1. preservar a idempotência e o bloqueio de peça existentes;
-- 2. serializar a versão canônica do lote sem varrer o lote no cliente;
-- 3. manter contadores incrementais por lote/etapa;
-- 4. emitir um único Broadcast privado por evento de coleta;
-- 5. permitir que outras máquinas ignorem snapshots antigos.

BEGIN;

ALTER TABLE public.production_lots
  ADD COLUMN IF NOT EXISTS state_version bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS retention_until timestamptz,
  ADD COLUMN IF NOT EXISTS legal_hold boolean NOT NULL DEFAULT false;

ALTER TABLE public.production_stage_readings
  ADD COLUMN IF NOT EXISTS lot_state_version bigint;

ALTER TABLE public.production_collection_events
  ADD COLUMN IF NOT EXISTS lot_state_version bigint,
  ADD COLUMN IF NOT EXISTS broadcasted_at timestamptz,
  ADD COLUMN IF NOT EXISTS broadcast_error text;

CREATE INDEX IF NOT EXISTS idx_production_lots_retention_due
  ON public.production_lots (retention_until, closed_at)
  WHERE closed_at IS NOT NULL AND legal_hold IS FALSE;

CREATE INDEX IF NOT EXISTS idx_collection_events_broadcast_pending
  ON public.production_collection_events (created_at)
  WHERE broadcasted_at IS NULL
    AND status IN ('synced', 'ignored', 'error');

CREATE TABLE IF NOT EXISTS public.production_lot_stage_aggregates (
  lot_id uuid NOT NULL
    REFERENCES public.production_lots(id) ON DELETE CASCADE,
  step_code text NOT NULL,
  approved_count bigint NOT NULL DEFAULT 0,
  last_reading_id uuid
    REFERENCES public.production_stage_readings(id) ON DELETE SET NULL,
  last_event_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lot_id, step_code),
  CONSTRAINT production_lot_stage_aggregates_approved_nonnegative
    CHECK (approved_count >= 0)
);

CREATE INDEX IF NOT EXISTS idx_lot_stage_aggregates_updated
  ON public.production_lot_stage_aggregates (updated_at DESC);

ALTER TABLE public.production_lot_stage_aggregates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.production_lot_stage_aggregates FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.production_lot_stage_aggregates TO authenticated;
GRANT ALL ON TABLE public.production_lot_stage_aggregates TO service_role;

DROP POLICY IF EXISTS production_lot_stage_aggregates_read
  ON public.production_lot_stage_aggregates;
CREATE POLICY production_lot_stage_aggregates_read
  ON public.production_lot_stage_aggregates
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles profile
      WHERE profile.id = (SELECT auth.uid())
        AND profile.active IS DISTINCT FROM false
    )
  );

-- Backfill idempotente dos contadores com as leituras aprovadas já existentes.
INSERT INTO public.production_lot_stage_aggregates (
  lot_id,
  step_code,
  approved_count,
  last_reading_id,
  last_event_at,
  updated_at
)
SELECT
  reading.lot_id,
  lower(btrim(reading.step_name)),
  count(*)::bigint,
  (array_agg(reading.id ORDER BY reading.created_at DESC))[1],
  max(reading.created_at),
  now()
FROM public.production_stage_readings reading
WHERE reading.status = 'approved'
  AND reading.lot_id IS NOT NULL
  AND NULLIF(btrim(reading.step_name), '') IS NOT NULL
GROUP BY reading.lot_id, lower(btrim(reading.step_name))
ON CONFLICT (lot_id, step_code) DO UPDATE
SET approved_count = EXCLUDED.approved_count,
    last_reading_id = EXCLUDED.last_reading_id,
    last_event_at = EXCLUDED.last_event_at,
    updated_at = now();

CREATE OR REPLACE FUNCTION public.sync_production_lot_stage_aggregate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_old_is_approved boolean := false;
  v_new_is_approved boolean := false;
  v_same_fact boolean := false;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_old_is_approved :=
      OLD.status = 'approved'
      AND OLD.lot_id IS NOT NULL
      AND NULLIF(btrim(OLD.step_name), '') IS NOT NULL;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_new_is_approved :=
      NEW.status = 'approved'
      AND NEW.lot_id IS NOT NULL
      AND NULLIF(btrim(NEW.step_name), '') IS NOT NULL;
  END IF;

  IF TG_OP = 'UPDATE' AND v_old_is_approved AND v_new_is_approved THEN
    v_same_fact :=
      OLD.lot_id = NEW.lot_id
      AND lower(btrim(OLD.step_name)) = lower(btrim(NEW.step_name))
      AND OLD.quantity = NEW.quantity;
  END IF;

  IF v_old_is_approved AND NOT v_same_fact THEN
    UPDATE public.production_lot_stage_aggregates
    SET approved_count = GREATEST(approved_count - GREATEST(OLD.quantity, 1), 0),
        updated_at = now()
    WHERE lot_id = OLD.lot_id
      AND step_code = lower(btrim(OLD.step_name));
  END IF;

  IF v_new_is_approved AND NOT v_same_fact THEN
    INSERT INTO public.production_lot_stage_aggregates (
      lot_id,
      step_code,
      approved_count,
      last_reading_id,
      last_event_at,
      updated_at
    )
    VALUES (
      NEW.lot_id,
      lower(btrim(NEW.step_name)),
      GREATEST(NEW.quantity, 1),
      NEW.id,
      NEW.created_at,
      now()
    )
    ON CONFLICT (lot_id, step_code) DO UPDATE
    SET approved_count =
          public.production_lot_stage_aggregates.approved_count
          + EXCLUDED.approved_count,
        last_reading_id = EXCLUDED.last_reading_id,
        last_event_at = EXCLUDED.last_event_at,
        updated_at = now();
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_production_lot_stage_aggregate
  ON public.production_stage_readings;
CREATE TRIGGER trg_sync_production_lot_stage_aggregate
AFTER INSERT OR UPDATE OF status, lot_id, step_name, quantity
  OR DELETE
ON public.production_stage_readings
FOR EACH ROW
EXECUTE FUNCTION public.sync_production_lot_stage_aggregate();

REVOKE EXECUTE ON FUNCTION public.sync_production_lot_stage_aggregate()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_production_lot_stage_aggregate()
  TO service_role;

CREATE OR REPLACE FUNCTION public.mark_production_lot_retention()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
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
$$;

DROP TRIGGER IF EXISTS trg_mark_production_lot_retention
  ON public.production_lots;
CREATE TRIGGER trg_mark_production_lot_retention
BEFORE INSERT OR UPDATE OF status, closed_at, actual_end
ON public.production_lots
FOR EACH ROW
EXECUTE FUNCTION public.mark_production_lot_retention();

UPDATE public.production_lots
SET closed_at = COALESCE(closed_at, actual_end, updated_at, created_at),
    retention_until = COALESCE(
      retention_until,
      COALESCE(closed_at, actual_end, updated_at, created_at) + interval '36 months'
    )
WHERE status IN ('closed', 'shipped', 'cancelled')
  AND (closed_at IS NULL OR retention_until IS NULL);

CREATE OR REPLACE FUNCTION public.get_collection_lot_snapshot(
  p_lot_id uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
  SELECT jsonb_build_object(
    'lot_id', lot.id,
    'lot_code', lot.lot_code,
    'status', lot.status,
    'current_stage', lot.current_stage,
    'current_step', lot.current_step,
    'progress_percent', COALESCE(lot.progress_percent, 0),
    'produced_quantity', COALESCE(lot.produced_quantity, 0),
    'approved_quantity', COALESCE(lot.approved_quantity, 0),
    'pending_quantity', COALESCE(lot.pending_quantity, 0),
    'state_version', lot.state_version,
    'updated_at', lot.updated_at,
    'stage_aggregates', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'step_code', aggregate.step_code,
            'approved_count', aggregate.approved_count,
            'last_event_at', aggregate.last_event_at
          )
          ORDER BY aggregate.step_code
        )
        FROM public.production_lot_stage_aggregates aggregate
        WHERE aggregate.lot_id = lot.id
      ),
      '[]'::jsonb
    )
  )
  FROM public.production_lots lot
  WHERE lot.id = p_lot_id;
$$;

REVOKE EXECUTE ON FUNCTION public.get_collection_lot_snapshot(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_collection_lot_snapshot(uuid)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_collection_lot_delta(
  p_lot_id uuid,
  p_after_version bigint DEFAULT 0
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN lot.state_version <= COALESCE(p_after_version, 0)
      THEN jsonb_build_object(
        'changed', false,
        'lot_id', lot.id,
        'state_version', lot.state_version
      )
    ELSE jsonb_build_object(
      'changed', true,
      'lot_id', lot.id,
      'state_version', lot.state_version,
      'snapshot', public.get_collection_lot_snapshot(lot.id)
    )
  END
  FROM public.production_lots lot
  WHERE lot.id = p_lot_id;
$$;

REVOKE EXECUTE ON FUNCTION public.get_collection_lot_delta(uuid, bigint)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_collection_lot_delta(uuid, bigint)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.refresh_collection_lot_state(
  p_lot_id uuid,
  p_reading_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_existing_version bigint;
  v_total_pieces bigint := 0;
  v_completed_pieces bigint := 0;
  v_total_operations bigint := 0;
  v_approved_operations bigint := 0;
  v_progress numeric(5,2) := 0;
  v_snapshot jsonb;
BEGIN
  IF p_lot_id IS NULL OR p_reading_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT reading.lot_state_version
  INTO v_existing_version
  FROM public.production_stage_readings reading
  WHERE reading.id = p_reading_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_existing_version IS NOT NULL THEN
    RETURN public.get_collection_lot_snapshot(p_lot_id);
  END IF;

  -- O lock do lote serializa máquinas que atualizam peças diferentes do
  -- mesmo lote. A consulta seguinte enxerga a transação concorrente já
  -- confirmada antes de publicar a próxima versão.
  PERFORM 1
  FROM public.production_lots lot
  WHERE lot.id = p_lot_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT
    count(*)::bigint,
    count(*) FILTER (
      WHERE piece.status IN (
        'completed',
        'packed',
        'inspected',
        'ready_for_shipping',
        'shipped'
      )
    )::bigint,
    COALESCE(
      sum(
        GREATEST(
          cardinality(COALESCE(piece.route_steps, '{}'::text[])),
          1
        )
      ),
      0
    )::bigint
  INTO
    v_total_pieces,
    v_completed_pieces,
    v_total_operations
  FROM public.production_pieces piece
  WHERE piece.lot_id = p_lot_id
    AND piece.status NOT IN ('cancelled', 'replaced');

  SELECT COALESCE(sum(aggregate.approved_count), 0)::bigint
  INTO v_approved_operations
  FROM public.production_lot_stage_aggregates aggregate
  WHERE aggregate.lot_id = p_lot_id;

  v_progress := CASE
    WHEN v_total_operations > 0
      THEN ROUND(
        LEAST(v_approved_operations, v_total_operations)::numeric
        / v_total_operations::numeric
        * 100,
        2
      )
    WHEN v_total_pieces > 0
      THEN ROUND(
        v_completed_pieces::numeric / v_total_pieces::numeric * 100,
        2
      )
    ELSE 0
  END;

  UPDATE public.production_lots
  SET state_version = state_version + 1,
      progress_percent = LEAST(GREATEST(v_progress, 0), 100),
      produced_quantity = v_completed_pieces,
      approved_quantity = v_completed_pieces,
      pending_quantity = GREATEST(v_total_pieces - v_completed_pieces, 0),
      updated_at = now()
  WHERE id = p_lot_id
  RETURNING state_version INTO v_existing_version;

  UPDATE public.production_stage_readings
  SET lot_state_version = v_existing_version
  WHERE id = p_reading_id;

  v_snapshot := public.get_collection_lot_snapshot(p_lot_id);
  RETURN v_snapshot;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.refresh_collection_lot_state(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_collection_lot_state(uuid, uuid)
  TO service_role;

-- A finalização Realtime é idempotente pelo evento da fila. Se o mesmo
-- client_event_id for reenviado, a versão e o Broadcast não são duplicados.
CREATE OR REPLACE FUNCTION public.finalize_collection_realtime(
  p_client_event_id text,
  p_result jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, realtime
AS $$
DECLARE
  v_event public.production_collection_events%ROWTYPE;
  v_snapshot jsonb;
  v_result jsonb := COALESCE(p_result, '{}'::jsonb);
  v_cell_id uuid;
  v_lot_version bigint;
  v_payload jsonb;
BEGIN
  IF NULLIF(btrim(p_client_event_id), '') IS NULL THEN
    RETURN v_result;
  END IF;

  SELECT *
  INTO v_event
  FROM public.production_collection_events event
  WHERE event.client_event_id = p_client_event_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN v_result;
  END IF;

  IF v_event.broadcasted_at IS NOT NULL
     AND v_event.result_payload IS NOT NULL
     AND v_event.result_payload <> '{}'::jsonb THEN
    RETURN v_event.result_payload;
  END IF;

  IF v_event.result_status = 'approved'
     AND v_event.lot_id IS NOT NULL
     AND v_event.reading_id IS NOT NULL THEN
    v_snapshot := public.refresh_collection_lot_state(
      v_event.lot_id,
      v_event.reading_id
    );
    v_lot_version := NULLIF(v_snapshot ->> 'state_version', '')::bigint;

    IF v_snapshot IS NOT NULL THEN
      v_result := v_result || jsonb_build_object(
        'lot', v_snapshot,
        'lot_snapshot', v_snapshot,
        'lot_version', v_lot_version
      );
    END IF;
  ELSIF v_event.lot_id IS NOT NULL THEN
    SELECT lot.state_version
    INTO v_lot_version
    FROM public.production_lots lot
    WHERE lot.id = v_event.lot_id;

    v_result := v_result || jsonb_build_object(
      'lot_version', COALESCE(v_lot_version, 0)
    );
  END IF;

  v_cell_id := v_event.cell_id;
  IF v_cell_id IS NULL AND NULLIF(btrim(v_event.cell_name), '') IS NOT NULL THEN
    SELECT cell.id
    INTO v_cell_id
    FROM public.cells cell
    WHERE lower(btrim(cell.name)) = lower(btrim(v_event.cell_name))
    ORDER BY cell.created_at
    LIMIT 1;
  END IF;

  v_result := v_result || jsonb_build_object(
    'collection_event_id', v_event.id,
    'client_event_id', v_event.client_event_id,
    'lot_version', COALESCE(v_lot_version, 0)
  );

  v_payload := jsonb_build_object(
    'event_id', v_event.id,
    'client_event_id', v_event.client_event_id,
    'lot_id', v_event.lot_id,
    'piece_id', v_event.piece_id,
    'cell_id', v_cell_id,
    'cell_name', v_event.cell_name,
    'machine_id', v_event.machine_id,
    'status', v_event.result_status,
    'lot_version', COALESCE(v_lot_version, 0),
    'occurred_at', COALESCE(v_event.sync_finished_at, v_event.updated_at, now())
  );

  UPDATE public.production_collection_events
  SET lot_state_version = v_lot_version,
      result_payload = v_result,
      broadcast_error = NULL,
      updated_at = now()
  WHERE id = v_event.id;

  IF v_cell_id IS NOT NULL THEN
    BEGIN
      PERFORM realtime.send(
        v_payload,
        'collection_committed',
        'production:cell:' || v_cell_id::text,
        true
      );

      UPDATE public.production_collection_events
      SET broadcasted_at = now(),
          broadcast_error = NULL,
          updated_at = now()
      WHERE id = v_event.id;
    EXCEPTION WHEN OTHERS THEN
      -- A confirmação da coleta não depende do WebSocket. O evento permanece
      -- elegível para reconciliação/reenvio sem perder a leitura aprovada.
      UPDATE public.production_collection_events
      SET broadcast_error = left(SQLERRM, 500),
          updated_at = now()
      WHERE id = v_event.id;
    END;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.finalize_collection_realtime(text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_collection_realtime(text, jsonb)
  TO service_role;

-- Mantém a validação de sessão já existente e acrescenta a finalização
-- canônica depois que a implementação original conclui a peça.
CREATE OR REPLACE FUNCTION public.process_production_reading(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, realtime
AS $$
DECLARE
  v_session_token text := NULLIF(btrim(p_payload ->> 'operatorSessionToken'), '');
  v_client_event_id text := NULLIF(btrim(p_payload ->> 'client_event_id'), '');
  v_session_valid boolean := false;
  v_result jsonb;
BEGIN
  IF v_session_token IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_REQUIRED'
      USING ERRCODE = '42501',
            HINT = 'Faça o login operacional antes de coletar.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.operator_sessions session
    JOIN public.operators operator ON operator.id = session.operator_id
    WHERE session.token_hash =
            encode(extensions.digest(v_session_token, 'sha256'), 'hex')
      AND session.ended_at IS NULL
      AND session.revoked_at IS NULL
      AND session.expires_at > now()
      AND operator.active IS TRUE
      AND operator.login_enabled IS TRUE
  )
  INTO v_session_valid;

  IF NOT v_session_valid THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_INVALID'
      USING ERRCODE = '42501',
            HINT = 'Entre novamente com o operador autorizado.';
  END IF;

  v_result := public.process_production_reading_impl(p_payload);
  v_client_event_id := COALESCE(
    v_client_event_id,
    NULLIF(v_result #>> '{reading,client_event_id}', '')
  );
  RETURN public.finalize_collection_realtime(v_client_event_id, v_result);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.process_production_reading(jsonb)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_production_reading(jsonb)
  TO anon, authenticated, service_role;

-- Realtime Authorization: somente usuários autenticados da célula, gestores
-- ou administradores podem receber o tópico privado daquela célula.
DROP POLICY IF EXISTS production_cell_broadcast_read
  ON realtime.messages;
CREATE POLICY production_cell_broadcast_read
  ON realtime.messages
  FOR SELECT TO authenticated
  USING (
    realtime.messages.extension = 'broadcast'
    AND (SELECT realtime.topic()) LIKE 'production:cell:%'
    AND EXISTS (
      SELECT 1
      FROM public.profiles profile
      JOIN public.cells cell
        ON cell.id::text = split_part((SELECT realtime.topic()), ':', 3)
      WHERE profile.id = (SELECT auth.uid())
        AND profile.active IS DISTINCT FROM false
        AND (
          profile.role IN ('admin', 'manager', 'supervisor')
          OR lower(btrim(cell.name)) = lower(btrim(profile.cell))
          OR cell.name = ANY(COALESCE(profile.managed_cells, '{}'::text[]))
        )
    )
  );

COMMENT ON COLUMN public.production_lots.state_version IS
  'Versão monotônica do snapshot do lote; clientes ignoram versões menores.';
COMMENT ON TABLE public.production_lot_stage_aggregates IS
  'Contadores incrementais aprovados por lote/etapa para evitar varredura completa por coleta.';
COMMENT ON FUNCTION public.get_collection_lot_delta(uuid, bigint) IS
  'Retorna snapshot somente quando a versão canônica do lote avançou.';

COMMIT;
