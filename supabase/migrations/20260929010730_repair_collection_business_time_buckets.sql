-- Repair only automatic v3 rows demonstrably bucketed in UTC. The captured
-- instant, original created_at, quantities, statuses and identities are immutable.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '90s';
CREATE TABLE IF NOT EXISTS private.collection_business_time_repairs (
  repair_key text NOT NULL,
  table_name text NOT NULL,
  row_id uuid NOT NULL,
  client_event_id text NOT NULL,
  captured_at_client timestamptz NOT NULL,
  previous_date date,
  previous_hour text,
  business_date date NOT NULL,
  business_hour text NOT NULL,
  previous_status text,
  previous_quantity numeric,
  repaired_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (repair_key, table_name, row_id)
);
ALTER TABLE private.collection_business_time_repairs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.collection_business_time_repairs FROM PUBLIC, anon, authenticated;

DO $repair$
DECLARE
  v_row record;
  v_count integer;
  v_expected integer;
  v_unit text;
  v_rejected numeric;
  v_blocked numeric;
  v_pending numeric;
BEGIN
  -- Lock source readings before a quality correction can change their decision.
  CREATE TEMP TABLE business_time_readings ON COMMIT DROP AS
  SELECT r.*, c.captured_at_client AS repair_captured_at,
    (c.captured_at_client AT TIME ZONE 'America/Sao_Paulo')::date AS business_date,
    to_char(c.captured_at_client AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') AS business_hour
  FROM public.production_stage_readings r
  JOIN public.coletas_producao c ON c.client_event_id = r.client_event_id
  WHERE r.pipeline_version = 3 AND c.pipeline_version = 3
    AND c.captured_at_client IS NOT NULL AND c.projected_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.collection_projection_outbox o
      WHERE o.client_event_id = r.client_event_id AND o.projected_at IS NULL)
    AND r.date = (c.captured_at_client AT TIME ZONE 'UTC')::date
    AND r.hour = to_char(c.captured_at_client AT TIME ZONE 'UTC', 'HH24:MI')
    AND (r.date, r.hour) IS DISTINCT FROM (
      (c.captured_at_client AT TIME ZONE 'America/Sao_Paulo')::date,
      to_char(c.captured_at_client AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI'))
  FOR UPDATE OF r;

  INSERT INTO private.collection_business_time_repairs
    (repair_key, table_name, row_id, client_event_id, captured_at_client,
     previous_date, previous_hour, business_date, business_hour, previous_status, previous_quantity)
  SELECT 'business_time_v1', 'production_stage_readings', id, client_event_id,
    repair_captured_at, date, hour, business_date, business_hour, status, quantity
  FROM business_time_readings;

  -- Only fully projected non-approved decisions need explicit counter movement.
  -- Approved counters are moved once by the existing production_entries trigger.
  FOR v_row IN SELECT * FROM business_time_readings
    WHERE date IS DISTINCT FROM business_date
      AND status IN ('rejected', 'blocked', 'duplicated', 'pending_review')
    ORDER BY date, lot_id, cell_name, machine_id, id
  LOOP
    v_unit := public.production_metric_unit_for_cell(v_row.cell_name, v_row.step_name, v_row.operation_name);
    v_rejected := CASE WHEN v_row.status = 'rejected' THEN greatest(coalesce(v_row.quantity,1),1) ELSE 0 END;
    v_blocked := CASE WHEN v_row.status IN ('blocked','duplicated') THEN greatest(coalesce(v_row.quantity,1),1) ELSE 0 END;
    v_pending := CASE WHEN v_row.status = 'pending_review' THEN greatest(coalesce(v_row.quantity,1),1) ELSE 0 END;
    PERFORM public.adjust_production_realtime_counter(
      v_row.date, v_row.lot_id, v_row.lot_code, v_row.load_number, v_row.order_number,
      v_row.customer_name, v_row.environment_name, v_row.cell_name,
      v_row.machine_id, v_row.machine_name, v_unit, NULL, 0, 0,
      -v_rejected, -v_blocked, -v_pending);
    PERFORM public.adjust_production_realtime_counter(
      v_row.business_date, v_row.lot_id, v_row.lot_code, v_row.load_number, v_row.order_number,
      v_row.customer_name, v_row.environment_name, v_row.cell_name,
      v_row.machine_id, v_row.machine_name, v_unit, NULL, 0, 0,
      v_rejected, v_blocked, v_pending);
  END LOOP;

  UPDATE public.production_stage_readings r
  SET date = b.business_date, hour = b.business_hour
  FROM business_time_readings b WHERE r.id = b.id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  SELECT count(*) INTO v_expected FROM business_time_readings;
  IF v_count <> v_expected THEN RAISE EXCEPTION 'BUSINESS_TIME_READING_COUNT_MISMATCH'; END IF;

  CREATE TEMP TABLE business_time_entries ON COMMIT DROP AS
  SELECT e.*, b.repair_captured_at, b.business_date, b.business_hour
  FROM public.production_entries e JOIN business_time_readings b
    ON b.client_event_id = e.client_event_id
  WHERE e.source = 'collection_fabric_v3'
    AND e.date = b.date AND e.hour = b.hour
  FOR UPDATE OF e;
  INSERT INTO private.collection_business_time_repairs
    (repair_key, table_name, row_id, client_event_id, captured_at_client,
     previous_date, previous_hour, business_date, business_hour, previous_status, previous_quantity)
  SELECT 'business_time_v1', 'production_entries', id, client_event_id,
    repair_captured_at, date, hour, business_date, business_hour, approval_status, produced
  FROM business_time_entries;
  UPDATE public.production_entries e
  SET date = b.business_date, hour = b.business_hour
  FROM business_time_entries b WHERE e.id = b.id;

  CREATE TEMP TABLE business_time_events ON COMMIT DROP AS
  SELECT e.*, c.captured_at_client AS repair_captured_at,
    (c.captured_at_client AT TIME ZONE 'America/Sao_Paulo')::date AS business_date,
    to_char(c.captured_at_client AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') AS business_hour
  FROM public.production_collection_events e
  JOIN public.coletas_producao c ON c.client_event_id = e.client_event_id
  WHERE e.pipeline_version = 3 AND c.pipeline_version = 3
    AND c.captured_at_client IS NOT NULL AND c.projected_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.collection_projection_outbox o
      WHERE o.client_event_id = e.client_event_id AND o.projected_at IS NULL)
    AND e.date = (c.captured_at_client AT TIME ZONE 'UTC')::date
    AND e.hour = to_char(c.captured_at_client AT TIME ZONE 'UTC', 'HH24:MI')
    AND (e.date, e.hour) IS DISTINCT FROM (
      (c.captured_at_client AT TIME ZONE 'America/Sao_Paulo')::date,
      to_char(c.captured_at_client AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI'))
  FOR UPDATE OF e;
  INSERT INTO private.collection_business_time_repairs
    (repair_key, table_name, row_id, client_event_id, captured_at_client,
     previous_date, previous_hour, business_date, business_hour, previous_status)
  SELECT 'business_time_v1', 'production_collection_events', id, client_event_id,
    repair_captured_at, date, hour, business_date, business_hour, result_status
  FROM business_time_events;
  UPDATE public.production_collection_events e
  SET date = b.business_date, hour = b.business_hour
  FROM business_time_events b WHERE e.id = b.id;

  IF EXISTS (SELECT 1 FROM business_time_readings b JOIN public.production_stage_readings r ON r.id=b.id
    WHERE (r.date,r.hour,r.status,r.quantity,r.tag_value,r.piece_id,r.created_at) IS DISTINCT FROM
      (b.business_date,b.business_hour,b.status,b.quantity,b.tag_value,b.piece_id,b.created_at))
    OR EXISTS (SELECT 1 FROM business_time_entries b JOIN public.production_entries e ON e.id=b.id
      WHERE (e.date,e.hour,e.produced,e.realized_quantity,e.approval_status,e.created_at) IS DISTINCT FROM
        (b.business_date,b.business_hour,b.produced,b.realized_quantity,b.approval_status,b.created_at))
    OR EXISTS (SELECT 1 FROM business_time_events b JOIN public.production_collection_events e ON e.id=b.id
      WHERE (e.date,e.hour,e.result_status,e.created_at) IS DISTINCT FROM
        (b.business_date,b.business_hour,b.result_status,b.created_at))
  THEN RAISE EXCEPTION 'BUSINESS_TIME_REPAIR_INVARIANT_FAILED'; END IF;
END;
$repair$;
