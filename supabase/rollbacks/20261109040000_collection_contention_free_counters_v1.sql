-- Reverte 20261109040000: volta ao upsert síncrono das revisões e dos contadores.
-- Antes, aplica o que estiver pendente para não perder nenhum ajuste.
SELECT private.compact_consultation_revisions_v2(1000000);
SELECT private.flush_production_realtime_counter_deltas_v1(1000000);

DO $cron$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job
  WHERE jobname IN ('flush_production_realtime_counter_deltas_v1', 'compact_consultation_revisions_v2');
END
$cron$;

CREATE OR REPLACE FUNCTION private.bump_consultation_revision_v2(p_kind text, p_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 INSERT INTO private.consultation_resource_revisions_v2(kind,target_id) SELECT p_kind,p_id WHERE p_id IS NOT NULL
 ON CONFLICT(kind,target_id) DO UPDATE
 SET revision=consultation_resource_revisions_v2.revision+1,transaction_id=txid_current()
 WHERE consultation_resource_revisions_v2.transaction_id<>txid_current()
$function$;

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
 SELECT coalesce((SELECT r.revision::text FROM private.consultation_resource_revisions_v2 r WHERE r.kind=p_kind AND r.target_id=p_target_id),'0')||'.'||
 coalesce((SELECT r.revision::text FROM private.consultation_resource_revisions_v2 r WHERE r.kind='authority' AND r.target_id='00000000-0000-0000-0000-000000000000'),'0')||'.'||private.consultation_projection_generation_v2()::text||'.'||md5(auth.uid()::text||private.ws_requested_sector()::text) INTO revision;
 RETURN jsonb_build_object('version',2,'found',true,'sector_id',private.ws_requested_sector(),'revision',revision);
END $function$;

CREATE OR REPLACE FUNCTION public.adjust_production_realtime_counter(p_date date, p_lot_id uuid, p_lot_code text, p_load_number text, p_order_number text, p_customer_name text, p_environment_name text, p_cell_name text, p_machine_id uuid, p_machine_name text, p_metric_unit text, p_metric_unit_label text, p_planned_delta numeric DEFAULT 0, p_approved_delta numeric DEFAULT 0, p_rejected_delta numeric DEFAULT 0, p_blocked_delta numeric DEFAULT 0, p_pending_delta numeric DEFAULT 0)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_zero uuid := '00000000-0000-0000-0000-000000000000'::uuid;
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

  INSERT INTO public.production_realtime_counters (
    date, lot_id, lot_code, load_number, order_number, customer_name, environment_name,
    cell_name, machine_id, machine_name, metric_unit, metric_unit_label,
    planned_quantity, approved_quantity, rejected_quantity, blocked_quantity, pending_quantity,
    updated_at
  ) VALUES (
    p_date, p_lot_id, p_lot_code, p_load_number, p_order_number, p_customer_name, p_environment_name,
    v_cell, p_machine_id, p_machine_name, v_unit, v_label,
    COALESCE(p_planned_delta, 0),
    COALESCE(p_approved_delta, 0),
    COALESCE(p_rejected_delta, 0),
    COALESCE(p_blocked_delta, 0),
    COALESCE(p_pending_delta, 0),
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
    lot_code = COALESCE(EXCLUDED.lot_code, public.production_realtime_counters.lot_code),
    customer_name = COALESCE(EXCLUDED.customer_name, public.production_realtime_counters.customer_name),
    machine_name = COALESCE(EXCLUDED.machine_name, public.production_realtime_counters.machine_name),
    metric_unit = COALESCE(EXCLUDED.metric_unit, public.production_realtime_counters.metric_unit),
    metric_unit_label = COALESCE(EXCLUDED.metric_unit_label, public.production_realtime_counters.metric_unit_label),
    planned_quantity = GREATEST(public.production_realtime_counters.planned_quantity + EXCLUDED.planned_quantity, 0),
    approved_quantity = GREATEST(public.production_realtime_counters.approved_quantity + EXCLUDED.approved_quantity, 0),
    rejected_quantity = GREATEST(public.production_realtime_counters.rejected_quantity + EXCLUDED.rejected_quantity, 0),
    blocked_quantity = GREATEST(public.production_realtime_counters.blocked_quantity + EXCLUDED.blocked_quantity, 0),
    pending_quantity = GREATEST(public.production_realtime_counters.pending_quantity + EXCLUDED.pending_quantity, 0),
    updated_at = now();

  DELETE FROM public.production_realtime_counters
  WHERE date = p_date
    AND COALESCE(lot_id, v_zero) = COALESCE(p_lot_id, v_zero)
    AND COALESCE(load_number, '') = COALESCE(p_load_number, '')
    AND COALESCE(order_number, '') = COALESCE(p_order_number, '')
    AND COALESCE(environment_name, '') = COALESCE(p_environment_name, '')
    AND cell_name = v_cell
    AND COALESCE(machine_id, v_zero) = COALESCE(p_machine_id, v_zero)
    AND COALESCE(planned_quantity, 0) <= 0
    AND COALESCE(approved_quantity, 0) <= 0
    AND COALESCE(rejected_quantity, 0) <= 0
    AND COALESCE(blocked_quantity, 0) <= 0
    AND COALESCE(pending_quantity, 0) <= 0;
END;
$function$;

DROP FUNCTION IF EXISTS private.flush_production_realtime_counter_deltas_v1(integer);
DROP FUNCTION IF EXISTS private.compact_consultation_revisions_v2(integer);
DROP FUNCTION IF EXISTS private.consultation_revision_value_v2(text, uuid);
DROP TABLE IF EXISTS private.production_realtime_counter_deltas_v1;
DROP TABLE IF EXISTS private.consultation_revision_deltas_v2;

UPDATE private.collection_pipeline_flags
SET rollout_scope = jsonb_set(rollout_scope, '{max_workers}', '4'::jsonb)
WHERE flag_name = 'collection_pipeline_v3_projection';
