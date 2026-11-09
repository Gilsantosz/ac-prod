-- Coleta rápida sem filas de lock em linhas compartilhadas.
--
-- 1) Revisões da consulta: cada leitura/projeção incrementava, dentro da própria
--    transação, a MESMA linha de revisão do lote geral, do lote e do pedido.
--    Com vários postos e workers no mesmo lote geral, a decisão imediata
--    esperava o commit da projeção (que dura até ~1 s) e caía no lock_timeout
--    de 500 ms (55P03), mandando a leitura para a fila assíncrona.
--    Agora a transação só ACRESCENTA uma marca (kind, alvo, transação) e a
--    revisão lida é base + marcas. Um compactador soma as marcas na base.
--
-- 2) Contadores em tempo real: a projeção (até 4 workers) fazia upsert por
--    lote/pedido/célula/máquina dentro de lotes de 25 itens em ordens
--    diferentes, gerando espera e deadlock. Agora os ajustes viram deltas
--    acrescentados e um único aplicador soma por chave, em ordem estável,
--    a cada 2 segundos.
--
-- Revertível por supabase/rollbacks/20261109040000_collection_contention_free_counters_v1.sql

-- ---------------------------------------------------------------- revisões
CREATE TABLE IF NOT EXISTS private.consultation_revision_deltas_v2 (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL,
  target_id uuid NOT NULL,
  txid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Uma marca por recurso e transação; chaves de transações distintas nunca
-- conflitam, então a inserção não espera ninguém.
CREATE UNIQUE INDEX IF NOT EXISTS consultation_revision_deltas_v2_key
  ON private.consultation_revision_deltas_v2 (kind, target_id, txid);
REVOKE ALL ON private.consultation_revision_deltas_v2 FROM PUBLIC, anon, authenticated;
GRANT SELECT ON private.consultation_revision_deltas_v2 TO authenticated;

CREATE OR REPLACE FUNCTION private.bump_consultation_revision_v2(p_kind text, p_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 INSERT INTO private.consultation_revision_deltas_v2(kind,target_id)
 SELECT p_kind,p_id WHERE p_id IS NOT NULL
 ON CONFLICT (kind,target_id,txid) DO NOTHING
$function$;

-- Revisão efetiva = base compactada + marcas ainda não compactadas, lidas no
-- mesmo snapshot (o compactador move as marcas para a base atomicamente).
CREATE OR REPLACE FUNCTION private.consultation_revision_value_v2(p_kind text, p_target_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT coalesce((SELECT r.revision FROM private.consultation_resource_revisions_v2 r
                  WHERE r.kind=p_kind AND r.target_id=p_target_id),0)
      + (SELECT count(*) FROM private.consultation_revision_deltas_v2 d
         WHERE d.kind=p_kind AND d.target_id=p_target_id)
$function$;
REVOKE ALL ON FUNCTION private.consultation_revision_value_v2(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.consultation_revision_value_v2(text,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_order_consultation_revision_v2(p_kind text, p_target_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE found boolean; revision text;
BEGIN
 found:=private.consultation_target_exists_v2(p_kind,p_target_id);
 IF NOT private.consultation_paging_enabled_v2() THEN RAISE EXCEPTION 'CONSULTATION_PAGING_DISABLED' USING errcode='55000'; END IF;
 IF NOT found THEN RETURN jsonb_build_object('version',2,'found',false,'sector_id',private.ws_requested_sector()); END IF;
 SELECT private.consultation_revision_value_v2(p_kind,p_target_id)::text||'.'||
  private.consultation_revision_value_v2('authority','00000000-0000-0000-0000-000000000000')::text||'.'||
  private.consultation_projection_generation_v2()::text||'.'||md5(auth.uid()::text||private.ws_requested_sector()::text) INTO revision;
 RETURN jsonb_build_object('version',2,'found',true,'sector_id',private.ws_requested_sector(),'revision',revision);
END $function$;

CREATE OR REPLACE FUNCTION private.compact_consultation_revisions_v2(p_limit integer DEFAULT 20000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE moved integer:=0;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('compact_consultation_revisions_v2',0)) THEN RETURN 0; END IF;
 PERFORM set_config('lock_timeout','2s',true);
 WITH taken AS (
   DELETE FROM private.consultation_revision_deltas_v2 d
   WHERE d.id IN (SELECT x.id FROM private.consultation_revision_deltas_v2 x ORDER BY x.id LIMIT greatest(1,p_limit))
   RETURNING d.kind,d.target_id
 ), grouped AS (
   SELECT kind,target_id,count(*) n FROM taken GROUP BY kind,target_id
 ), applied AS (
   -- CTEs que escrevem rodam sempre, por completo, no mesmo snapshot do DELETE.
   INSERT INTO private.consultation_resource_revisions_v2 AS r(kind,target_id,revision,transaction_id)
   SELECT kind,target_id,n,txid_current() FROM grouped ORDER BY kind,target_id
   ON CONFLICT (kind,target_id) DO UPDATE
   SET revision=r.revision+excluded.revision,transaction_id=txid_current()
   RETURNING 1
 )
 SELECT coalesce(sum(n),0) INTO moved FROM grouped;
 RETURN moved;
END $function$;
REVOKE ALL ON FUNCTION private.compact_consultation_revisions_v2(integer) FROM PUBLIC;

-- ------------------------------------------------------- contadores em tempo real
CREATE TABLE IF NOT EXISTS private.production_realtime_counter_deltas_v1 (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  date date NOT NULL,
  lot_id uuid,
  lot_code text,
  load_number text,
  order_number text,
  customer_name text,
  environment_name text,
  cell_name text NOT NULL,
  machine_id uuid,
  machine_name text,
  metric_unit text,
  metric_unit_label text,
  planned_delta numeric NOT NULL DEFAULT 0,
  approved_delta numeric NOT NULL DEFAULT 0,
  rejected_delta numeric NOT NULL DEFAULT 0,
  blocked_delta numeric NOT NULL DEFAULT 0,
  pending_delta numeric NOT NULL DEFAULT 0,
  sector_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON private.production_realtime_counter_deltas_v1 FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.adjust_production_realtime_counter(p_date date, p_lot_id uuid, p_lot_code text, p_load_number text, p_order_number text, p_customer_name text, p_environment_name text, p_cell_name text, p_machine_id uuid, p_machine_name text, p_metric_unit text, p_metric_unit_label text, p_planned_delta numeric DEFAULT 0, p_approved_delta numeric DEFAULT 0, p_rejected_delta numeric DEFAULT 0, p_blocked_delta numeric DEFAULT 0, p_pending_delta numeric DEFAULT 0)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cell text := NULLIF(TRIM(p_cell_name), '');
  v_unit text := COALESCE(NULLIF(p_metric_unit, ''), public.production_metric_unit_for_cell(p_cell_name, NULL, NULL), 'pieces');
  v_label text := COALESCE(NULLIF(p_metric_unit_label, ''), public.production_metric_unit_label(v_unit));
BEGIN
  IF p_date IS NULL OR v_cell IS NULL THEN
    RETURN;
  END IF;

  IF COALESCE(p_planned_delta, 0) = 0
     AND COALESCE(p_approved_delta, 0) = 0
     AND COALESCE(p_rejected_delta, 0) = 0
     AND COALESCE(p_blocked_delta, 0) = 0
     AND COALESCE(p_pending_delta, 0) = 0 THEN
    RETURN;
  END IF;

  -- Só acrescenta o ajuste: nenhuma linha compartilhada fica travada até o
  -- commit desta transação. O aplicador soma por chave a cada 2 segundos.
  INSERT INTO private.production_realtime_counter_deltas_v1 (
    date, lot_id, lot_code, load_number, order_number, customer_name, environment_name,
    cell_name, machine_id, machine_name, metric_unit, metric_unit_label,
    planned_delta, approved_delta, rejected_delta, blocked_delta, pending_delta, sector_id
  ) VALUES (
    p_date, p_lot_id, p_lot_code, p_load_number, p_order_number, p_customer_name, p_environment_name,
    v_cell, p_machine_id, p_machine_name, v_unit, v_label,
    COALESCE(p_planned_delta, 0), COALESCE(p_approved_delta, 0), COALESCE(p_rejected_delta, 0),
    COALESCE(p_blocked_delta, 0), COALESCE(p_pending_delta, 0),
    private.ws_requested_sector()
  );
END;
$function$;

CREATE OR REPLACE FUNCTION private.flush_production_realtime_counter_deltas_v1(p_limit integer DEFAULT 5000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_zero uuid := '00000000-0000-0000-0000-000000000000'::uuid;
  g record;
  v_id uuid;
  v_applied integer := 0;
BEGIN
  -- Um aplicador por vez; chaves em ordem estável: sem deadlock.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('flush_production_realtime_counter_deltas_v1', 0)) THEN
    RETURN 0;
  END IF;
  PERFORM set_config('lock_timeout', '3s', true);

  FOR g IN
    WITH taken AS (
      DELETE FROM private.production_realtime_counter_deltas_v1 d
      WHERE d.id IN (SELECT x.id FROM private.production_realtime_counter_deltas_v1 x ORDER BY x.id LIMIT greatest(1, p_limit))
      RETURNING d.*
    )
    SELECT t.date, t.lot_id, t.cell_name, t.machine_id,
      coalesce(t.load_number, '') k_load, coalesce(t.order_number, '') k_order, coalesce(t.environment_name, '') k_env,
      max(t.load_number) load_number, max(t.order_number) order_number, max(t.environment_name) environment_name,
      (array_agg(t.lot_code ORDER BY t.id DESC) FILTER (WHERE t.lot_code IS NOT NULL))[1] lot_code,
      (array_agg(t.customer_name ORDER BY t.id DESC) FILTER (WHERE t.customer_name IS NOT NULL))[1] customer_name,
      (array_agg(t.machine_name ORDER BY t.id DESC) FILTER (WHERE t.machine_name IS NOT NULL))[1] machine_name,
      (array_agg(t.metric_unit ORDER BY t.id DESC) FILTER (WHERE t.metric_unit IS NOT NULL))[1] metric_unit,
      (array_agg(t.metric_unit_label ORDER BY t.id DESC) FILTER (WHERE t.metric_unit_label IS NOT NULL))[1] metric_unit_label,
      (array_agg(t.sector_id ORDER BY t.id DESC) FILTER (WHERE t.sector_id IS NOT NULL))[1] sector_id,
      sum(t.planned_delta) planned_delta, sum(t.approved_delta) approved_delta, sum(t.rejected_delta) rejected_delta,
      sum(t.blocked_delta) blocked_delta, sum(t.pending_delta) pending_delta
    FROM taken t
    GROUP BY t.date, t.lot_id, coalesce(t.load_number, ''), coalesce(t.order_number, ''), coalesce(t.environment_name, ''), t.cell_name, t.machine_id
    ORDER BY t.date, coalesce(t.lot_id, v_zero), coalesce(t.load_number, ''), coalesce(t.order_number, ''),
      coalesce(t.environment_name, ''), t.cell_name, coalesce(t.machine_id, v_zero)
  LOOP
    -- Lote removido (exclusão/arquivamento) depois do ajuste: nada a recriar.
    IF g.lot_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.production_lots l WHERE l.id = g.lot_id) THEN
      CONTINUE;
    END IF;
    IF g.planned_delta = 0 AND g.approved_delta = 0 AND g.rejected_delta = 0 AND g.blocked_delta = 0 AND g.pending_delta = 0 THEN
      CONTINUE;
    END IF;

    INSERT INTO public.production_realtime_counters AS c (
      date, lot_id, lot_code, load_number, order_number, customer_name, environment_name,
      cell_name, machine_id, machine_name, metric_unit, metric_unit_label,
      planned_quantity, approved_quantity, rejected_quantity, blocked_quantity, pending_quantity,
      updated_at
    ) VALUES (
      g.date, g.lot_id, g.lot_code, g.load_number, g.order_number, g.customer_name, g.environment_name,
      g.cell_name, g.machine_id, g.machine_name, g.metric_unit, g.metric_unit_label,
      g.planned_delta, g.approved_delta, g.rejected_delta, g.blocked_delta, g.pending_delta,
      now()
    )
    ON CONFLICT (
      date,
      (COALESCE(lot_id, '00000000-0000-0000-0000-000000000000'::uuid)),
      (COALESCE(load_number, '')),
      (COALESCE(order_number, '')),
      (COALESCE(environment_name, '')),
      cell_name,
      (COALESCE(machine_id, '00000000-0000-0000-0000-000000000000'::uuid))
    )
    DO UPDATE SET
      lot_code = COALESCE(EXCLUDED.lot_code, c.lot_code),
      customer_name = COALESCE(EXCLUDED.customer_name, c.customer_name),
      machine_name = COALESCE(EXCLUDED.machine_name, c.machine_name),
      metric_unit = COALESCE(EXCLUDED.metric_unit, c.metric_unit),
      metric_unit_label = COALESCE(EXCLUDED.metric_unit_label, c.metric_unit_label),
      planned_quantity = GREATEST(c.planned_quantity + EXCLUDED.planned_quantity, 0),
      approved_quantity = GREATEST(c.approved_quantity + EXCLUDED.approved_quantity, 0),
      rejected_quantity = GREATEST(c.rejected_quantity + EXCLUDED.rejected_quantity, 0),
      blocked_quantity = GREATEST(c.blocked_quantity + EXCLUDED.blocked_quantity, 0),
      pending_quantity = GREATEST(c.pending_quantity + EXCLUDED.pending_quantity, 0),
      updated_at = now()
    RETURNING c.id INTO v_id;

    -- O setor da requisição original vale para a linha nova sem linhagem de lote.
    IF g.sector_id IS NOT NULL THEN
      INSERT INTO private.ws_ownership(relation_name, resource_id, sector_id, source)
      VALUES ('production_realtime_counters', v_id::text, g.sector_id, 'linked')
      ON CONFLICT DO NOTHING;
    END IF;

    DELETE FROM public.production_realtime_counters
    WHERE id = v_id
      AND COALESCE(planned_quantity, 0) <= 0
      AND COALESCE(approved_quantity, 0) <= 0
      AND COALESCE(rejected_quantity, 0) <= 0
      AND COALESCE(blocked_quantity, 0) <= 0
      AND COALESCE(pending_quantity, 0) <= 0;
    v_applied := v_applied + 1;
  END LOOP;
  RETURN v_applied;
END;
$function$;
REVOKE ALL ON FUNCTION private.flush_production_realtime_counter_deltas_v1(integer) FROM PUBLIC;

-- ------------------------------------------------------------------ agendas
DO $cron$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job
  WHERE jobname IN ('flush_production_realtime_counter_deltas_v1', 'compact_consultation_revisions_v2');
  PERFORM cron.schedule('flush_production_realtime_counter_deltas_v1', '2 seconds',
    $$SET statement_timeout='10s'; SELECT private.flush_production_realtime_counter_deltas_v1(5000);$$);
  PERFORM cron.schedule('compact_consultation_revisions_v2', '30 seconds',
    $$SET statement_timeout='20s'; SELECT private.compact_consultation_revisions_v2(20000);$$);
END
$cron$;

-- Menos workers de projeção disputando o mesmo lote geral: o fim de cada lote
-- de projeção recalcula o progresso do lote geral (~0,7 s) e os workers
-- extras só esperavam na mesma linha, ocupando conexões e CPU das consultas.
UPDATE private.collection_pipeline_flags
SET rollout_scope = jsonb_set(rollout_scope, '{max_workers}', '2'::jsonb)
WHERE flag_name = 'collection_pipeline_v3_projection'
  AND coalesce((rollout_scope ->> 'max_workers')::integer, 4) > 2;
