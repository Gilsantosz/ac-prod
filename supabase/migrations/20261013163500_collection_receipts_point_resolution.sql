CREATE TABLE IF NOT EXISTS private.collection_latency_rollback_v3(signature text PRIMARY KEY,original_definition text NOT NULL,optimized_definition text NOT NULL,metadata jsonb NOT NULL);
ALTER TABLE private.collection_latency_rollback_v3 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.collection_latency_rollback_v3 FROM PUBLIC,anon,authenticated,service_role;
DO $patch0$
DECLARE identity regprocedure:='public.ingest_collection_batch_v3(uuid,uuid,jsonb)'::regprocedure;before text:=pg_get_functiondef(identity); saved record; metadata jsonb;
BEGIN
 SELECT * INTO saved FROM private.collection_latency_rollback_v3 WHERE signature='public.ingest_collection_batch_v3(uuid,uuid,jsonb)';
 IF FOUND AND before=saved.optimized_definition THEN RETURN; END IF;
 IF md5(before)<>'c3ba4e59cbe8762402e043c62af2ab44' THEN RAISE EXCEPTION 'COLLECTION_LATENCY_BASELINE_CHANGED: public.ingest_collection_batch_v3(uuid,uuid,jsonb)'; END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 EXECUTE $definition0$CREATE OR REPLACE FUNCTION public.ingest_collection_batch_v3(p_batch_id uuid, p_device_id uuid, p_events jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'extensions', 'pgmq', 'realtime', 'pg_temp'
AS $function$
DECLARE
  v_auth_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_event_array jsonb;
  v_event_count integer;
  v_payload_bytes integer;
  v_session_id uuid;
  v_source_mode text;
  v_app_version text;
  v_session public.operator_sessions%ROWTYPE;
  v_cell_name text;
  v_machine_name text;
  v_rollout_scope jsonb;
  v_ingress_enabled boolean := false;
  v_broadcast_enabled boolean := false;
  v_queue_name text;
  v_oldest_capture timestamptz;
  v_newest_capture timestamptz;
  v_row record;
  v_message_id bigint;
  v_results jsonb;
BEGIN
  IF v_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATED_EDGE_SESSION_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  IF p_batch_id IS NULL OR p_device_id IS NULL THEN
    RAISE EXCEPTION 'BATCH_AND_DEVICE_REQUIRED'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_events) <> 'object'
     OR jsonb_typeof(p_events -> 'events') <> 'array' THEN
    RAISE EXCEPTION 'COLLECTION_BATCH_ENVELOPE_INVALID'
      USING ERRCODE = '22023',
            HINT = 'p_events deve conter operator_session_id, source_mode e events[].';
  END IF;

  v_event_array := p_events -> 'events';
  v_event_count := jsonb_array_length(v_event_array);
  v_payload_bytes := octet_length(p_events::text);

  IF v_event_count < 1 OR v_event_count > 25 THEN
    RAISE EXCEPTION 'COLLECTION_BATCH_SIZE_INVALID'
      USING ERRCODE = '22023',
            DETAIL = format('Eventos recebidos: %s; limite: 25.', v_event_count);
  END IF;

  IF v_payload_bytes > 262144 THEN
    RAISE EXCEPTION 'COLLECTION_BATCH_PAYLOAD_TOO_LARGE'
      USING ERRCODE = '22023',
            DETAIL = format('Payload: %s bytes; limite: 262144.', v_payload_bytes);
  END IF;

  v_session_id := private.try_collection_uuid_v3(p_events ->> 'operator_session_id');
  IF v_session_id IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_ID_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  v_source_mode := lower(coalesce(nullif(btrim(p_events ->> 'source_mode'), ''), 'live'));
  IF v_source_mode NOT IN ('live', 'offline_replay') THEN
    RAISE EXCEPTION 'COLLECTION_SOURCE_MODE_INVALID'
      USING ERRCODE = '22023';
  END IF;

  v_app_version := left(nullif(btrim(p_events ->> 'app_version'), ''), 64);
  v_queue_name := CASE
    WHEN v_source_mode = 'offline_replay' THEN 'collection_replay_v3'
    ELSE 'collection_live_v3'
  END;

  SELECT flag.enabled, flag.rollout_scope
  INTO v_ingress_enabled, v_rollout_scope
  FROM private.collection_pipeline_flags flag
  WHERE flag.flag_name = 'collection_pipeline_v3_ingress';

  IF NOT coalesce(v_ingress_enabled, false) THEN
    RAISE EXCEPTION 'COLLECTION_PIPELINE_V3_INGRESS_DISABLED'
      USING ERRCODE = '55000';
  END IF;

  SELECT coalesce(flag.enabled, false)
  INTO v_broadcast_enabled
  FROM private.collection_pipeline_flags flag
  WHERE flag.flag_name = 'collection_pipeline_v3_broadcast';

  CREATE TEMP TABLE pg_temp.collection_v3_ingress_input (
    ordinal integer PRIMARY KEY,
    client_event_id text,
    raw_value text,
    normalized_value text,
    reader_type text,
    captured_at_client timestamptz,
    device_sequence bigint,
    quantity integer,
    safe_payload jsonb,
    error_code text,
    receipt_id uuid,
    inserted boolean NOT NULL DEFAULT false,
    is_batch_duplicate boolean NOT NULL DEFAULT false,
    queue_message_id bigint
  ) ON COMMIT DROP;

  INSERT INTO pg_temp.collection_v3_ingress_input (
    ordinal,
    client_event_id,
    raw_value,
    normalized_value,
    reader_type,
    captured_at_client,
    device_sequence,
    quantity,
    safe_payload,
    error_code
  )
  WITH parsed AS (
    SELECT
      event.ordinality::integer AS ordinal,
      event.value,
      nullif(btrim(event.value ->> 'client_event_id'), '') AS client_event_id,
      btrim(coalesce(
        event.value ->> 'raw_value',
        event.value ->> 'rawValue',
        event.value ->> 'tag_lida',
        event.value ->> 'tagValue',
        ''
      )) AS raw_value,
      lower(coalesce(
        nullif(btrim(event.value ->> 'reader_type'), ''),
        nullif(btrim(event.value ->> 'readerType'), ''),
        'keyboard_barcode'
      )) AS reader_type,
      private.try_collection_timestamptz_v3(coalesce(
        event.value ->> 'captured_at_client',
        event.value ->> 'created_at_client',
        event.value ->> 'capturedAtClient'
      )) AS captured_at_client,
      private.try_collection_bigint_v3(event.value ->> 'device_sequence') AS device_sequence,
      greatest(1, least(coalesce(
        private.try_collection_bigint_v3(event.value ->> 'quantity'),
        1
      ), 100))::integer AS quantity
    FROM jsonb_array_elements(v_event_array) WITH ORDINALITY AS event(value, ordinality)
  )
  SELECT
    parsed.ordinal,
    parsed.client_event_id,
    parsed.raw_value,
    public.normalize_collection_scan_code(parsed.raw_value),
    parsed.reader_type,
    parsed.captured_at_client,
    parsed.device_sequence,
    parsed.quantity,
    jsonb_strip_nulls(jsonb_build_object(
      'reader_type', parsed.reader_type,
      'quantity', parsed.quantity,
      'source_mode', v_source_mode,
      'app_version', v_app_version
    )),
    CASE
      WHEN parsed.client_event_id IS NULL THEN 'INVALID_CLIENT_EVENT_ID'
      WHEN length(parsed.client_event_id) > 128 THEN 'INVALID_CLIENT_EVENT_ID'
      WHEN parsed.captured_at_client IS NULL THEN 'INVALID_CAPTURED_AT'
      WHEN parsed.captured_at_client > v_now + interval '5 minutes' THEN 'CAPTURED_AT_IN_FUTURE'
      WHEN parsed.device_sequence IS NULL OR parsed.device_sequence < 1 THEN 'INVALID_DEVICE_SEQUENCE'
      WHEN parsed.reader_type NOT IN (
        'keyboard_barcode', 'camera_qrcode', 'camera_barcode', 'manual'
      ) THEN 'INVALID_READER_TYPE'
      WHEN public.normalize_collection_scan_code(parsed.raw_value) IS NULL THEN 'INVALID_CODE_LENGTH'
      ELSE NULL
    END
  FROM parsed;

  UPDATE pg_temp.collection_v3_ingress_input input
  SET error_code = 'CLIENT_EVENT_ID_CONFLICT'
  WHERE input.error_code IS NULL
    AND EXISTS (
      SELECT 1
      FROM pg_temp.collection_v3_ingress_input prior
      WHERE prior.client_event_id = input.client_event_id
        AND prior.ordinal < input.ordinal
        AND prior.error_code IS NULL
        AND (
          prior.raw_value IS DISTINCT FROM input.raw_value
          OR prior.device_sequence IS DISTINCT FROM input.device_sequence
        )
    );

  UPDATE pg_temp.collection_v3_ingress_input input
  SET is_batch_duplicate = true
  WHERE input.error_code IS NULL
    AND EXISTS (
      SELECT 1
      FROM pg_temp.collection_v3_ingress_input prior
      WHERE prior.ordinal < input.ordinal
        AND prior.error_code IS NULL
        AND prior.client_event_id = input.client_event_id
        AND prior.device_sequence = input.device_sequence
        AND prior.raw_value = input.raw_value
    );

  UPDATE pg_temp.collection_v3_ingress_input input
  SET error_code = 'DEVICE_SEQUENCE_CONFLICT'
  WHERE input.error_code IS NULL
    AND EXISTS (
      SELECT 1
      FROM pg_temp.collection_v3_ingress_input prior
      WHERE prior.device_sequence = input.device_sequence
        AND prior.ordinal < input.ordinal
        AND prior.error_code IS NULL
        AND prior.client_event_id IS DISTINCT FROM input.client_event_id
    );

  SELECT min(captured_at_client), max(captured_at_client)
  INTO v_oldest_capture, v_newest_capture
  FROM pg_temp.collection_v3_ingress_input
  WHERE error_code IS NULL;

  ANALYZE pg_temp.collection_v3_ingress_input;

  SELECT session.*
  INTO v_session
  FROM sector_workspace.operator_sessions session
  JOIN LATERAL (SELECT scoped.* FROM sector_workspace.operators scoped WHERE scoped.id = session.operator_id AND scoped.active IS TRUE OFFSET 0) operator_row ON true
  JOIN sector_workspace.profiles profile
    ON profile.id = v_auth_user_id
   AND profile.active IS DISTINCT FROM false
  WHERE session.id = v_session_id
    AND session.auth_user_id = v_auth_user_id
    AND session.device_id = p_device_id::text
    AND session.revoked_at IS NULL
    AND (
      v_oldest_capture IS NULL
      OR v_oldest_capture >= session.started_at - interval '5 minutes'
    )
    AND (
      (
        v_source_mode = 'live'
        AND session.ended_at IS NULL
        AND session.expires_at > v_now
      )
      OR (
        v_source_mode = 'offline_replay'
        AND coalesce(session.sync_grace_until, session.expires_at) > v_now
        AND (
          session.ended_at IS NULL
          OR v_newest_capture IS NULL
          OR session.ended_at >= v_newest_capture
        )
        AND (
          v_newest_capture IS NULL
          OR v_newest_capture <= coalesce(session.ended_at, session.expires_at)
              + interval '5 minutes'
        )
      )
    )
  LIMIT 1;

  IF v_session.id IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_INVALID'
      USING ERRCODE = '42501';
  END IF;

  IF v_session.cell_id IS NULL OR v_session.machine_id IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_CONTEXT_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  SELECT cell.name INTO v_cell_name
  FROM sector_workspace.cells cell
  WHERE cell.id = v_session.cell_id
    AND cell.active IS TRUE;

  SELECT machine.name INTO v_machine_name
  FROM sector_workspace.production_machines machine
  WHERE machine.id = v_session.machine_id
    AND machine.active IS TRUE
    AND public.normalize_production_name(machine.cell_name)
        = public.normalize_production_name(v_cell_name);

  IF v_cell_name IS NULL OR v_machine_name IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_CONTEXT_INVALID'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM sector_workspace.operator_cell_assignments assignment
    WHERE assignment.operator_id = v_session.operator_id
      AND assignment.cell_id = v_session.cell_id
      AND assignment.active IS TRUE
      AND assignment.valid_from <= coalesce(v_oldest_capture, v_now)
      AND (
        assignment.valid_until IS NULL
        OR assignment.valid_until >= coalesce(v_newest_capture, v_now)
      )
  ) THEN
    RAISE EXCEPTION 'OPERATOR_CELL_UNAUTHORIZED'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM sector_workspace.operator_machine_assignments explicit_assignment
    WHERE explicit_assignment.operator_id = v_session.operator_id
      AND explicit_assignment.active IS TRUE
      AND explicit_assignment.valid_from <= coalesce(v_oldest_capture, v_now)
      AND (
        explicit_assignment.valid_until IS NULL
        OR explicit_assignment.valid_until >= coalesce(v_newest_capture, v_now)
      )
  ) AND NOT EXISTS (
    SELECT 1
    FROM sector_workspace.operator_machine_assignments assignment
    WHERE assignment.operator_id = v_session.operator_id
      AND assignment.machine_id = v_session.machine_id
      AND assignment.active IS TRUE
      AND assignment.valid_from <= coalesce(v_oldest_capture, v_now)
      AND (
        assignment.valid_until IS NULL
        OR assignment.valid_until >= coalesce(v_newest_capture, v_now)
      )
  ) THEN
    RAISE EXCEPTION 'OPERATOR_MACHINE_UNAUTHORIZED'
      USING ERRCODE = '42501';
  END IF;

  IF coalesce(v_rollout_scope, '{}'::jsonb) ? 'device_ids'
     AND NOT (coalesce(v_rollout_scope -> 'device_ids', '[]'::jsonb) ? p_device_id::text) THEN
    RAISE EXCEPTION 'COLLECTION_V3_DEVICE_OUTSIDE_ROLLOUT'
      USING ERRCODE = '42501';
  END IF;

  IF coalesce(v_rollout_scope, '{}'::jsonb) ? 'cell_ids'
     AND NOT (coalesce(v_rollout_scope -> 'cell_ids', '[]'::jsonb) ? v_session.cell_id::text) THEN
    RAISE EXCEPTION 'COLLECTION_V3_CELL_OUTSIDE_ROLLOUT'
      USING ERRCODE = '42501';
  END IF;

  WITH receipt_matches AS MATERIALIZED (
    SELECT input.ordinal AS input_ordinal,existing.*
    FROM pg_temp.collection_v3_ingress_input input
    CROSS JOIN LATERAL (
      SELECT scoped.* FROM sector_workspace.coletas_producao scoped
      WHERE scoped.client_event_id=input.client_event_id OFFSET 0
    ) existing
    WHERE input.error_code IS NULL
  )
  UPDATE pg_temp.collection_v3_ingress_input input
  SET error_code = CASE
    WHEN existing.auth_user_id <> v_auth_user_id THEN 'CLIENT_EVENT_ID_CONFLICT'
    WHEN existing.device_id IS DISTINCT FROM p_device_id::text THEN 'CLIENT_EVENT_ID_CONFLICT'
    WHEN existing.device_sequence IS DISTINCT FROM input.device_sequence THEN 'CLIENT_EVENT_ID_CONFLICT'
    WHEN existing.tag_lida IS DISTINCT FROM input.normalized_value THEN 'CLIENT_EVENT_ID_CONFLICT'
    ELSE input.error_code
  END,
      receipt_id = CASE
        WHEN existing.auth_user_id = v_auth_user_id
         AND existing.device_id IS NOT DISTINCT FROM p_device_id::text
         AND existing.device_sequence IS NOT DISTINCT FROM input.device_sequence
         AND existing.tag_lida IS NOT DISTINCT FROM input.normalized_value
        THEN existing.id
        ELSE input.receipt_id
      END
  FROM receipt_matches existing
  WHERE existing.input_ordinal = input.ordinal
    AND input.error_code IS NULL;

  UPDATE pg_temp.collection_v3_ingress_input input
  SET error_code = 'DEVICE_SEQUENCE_CONFLICT'
  WHERE input.error_code IS NULL
    AND input.receipt_id IS NULL
    AND EXISTS (
      SELECT 1
      FROM LATERAL (
        SELECT scoped.* FROM sector_workspace.coletas_producao scoped
        WHERE scoped.device_id=p_device_id::text AND scoped.device_sequence=input.device_sequence OFFSET 0
      ) existing
      WHERE existing.client_event_id <> input.client_event_id
    );

  PERFORM set_config('acprod.collection_v3_ingress_batch', p_batch_id::text, true);

  CREATE TEMP TABLE pg_temp.collection_v3_inserted (
    receipt_id uuid PRIMARY KEY,
    client_event_id text NOT NULL
  ) ON COMMIT DROP;

  WITH inserted AS (
    INSERT INTO public.coletas_producao (
      client_event_id,
      tag_lida,
      timestamp_leitura,
      status_sincronizacao,
      event_kind,
      reader_type,
      device_id,
      device_sequence,
      batch_id,
      batch_sequence,
      payload,
      auth_user_id,
      pipeline_version,
      captured_at_client,
      received_at_db,
      enqueued_at,
      source_mode,
      operator_session_id,
      operator_id,
      cell_id,
      machine_id,
      app_version,
      queue_name
    )
    SELECT
      input.client_event_id,
      input.normalized_value,
      input.captured_at_client,
      'recebida',
      'production_stage',
      input.reader_type,
      p_device_id::text,
      input.device_sequence,
      p_batch_id,
      input.ordinal - 1,
      input.safe_payload,
      v_auth_user_id,
      3,
      input.captured_at_client,
      v_now,
      v_now,
      v_source_mode,
      v_session.id,
      v_session.operator_id,
      v_session.cell_id,
      v_session.machine_id,
      v_app_version,
      v_queue_name
    FROM pg_temp.collection_v3_ingress_input input
    WHERE input.error_code IS NULL
      AND input.receipt_id IS NULL
      AND input.is_batch_duplicate IS FALSE
    ORDER BY input.ordinal
    ON CONFLICT DO NOTHING
    RETURNING id, client_event_id
  )
  INSERT INTO pg_temp.collection_v3_inserted (receipt_id, client_event_id)
  SELECT inserted.id, inserted.client_event_id
  FROM inserted;

  UPDATE pg_temp.collection_v3_ingress_input input
  SET receipt_id = inserted.receipt_id,
      inserted = true
  FROM pg_temp.collection_v3_inserted inserted
  WHERE inserted.client_event_id = input.client_event_id
    AND input.is_batch_duplicate IS FALSE;

  UPDATE pg_temp.collection_v3_ingress_input duplicate_input
  SET receipt_id = original_input.receipt_id,
      queue_message_id = original_input.queue_message_id
  FROM pg_temp.collection_v3_ingress_input original_input
  WHERE duplicate_input.is_batch_duplicate IS TRUE
    AND duplicate_input.error_code IS NULL
    AND original_input.is_batch_duplicate IS FALSE
    AND original_input.error_code IS NULL
    AND original_input.client_event_id = duplicate_input.client_event_id
    AND original_input.device_sequence = duplicate_input.device_sequence
    AND original_input.raw_value = duplicate_input.raw_value
    AND original_input.receipt_id IS NOT NULL;

  -- Resolve corrida concorrente de idempotência sem reenfileirar o recibo vencedor.
  UPDATE pg_temp.collection_v3_ingress_input input
  SET receipt_id = existing.id,
      error_code = CASE
        WHEN existing.auth_user_id = v_auth_user_id
         AND existing.device_id = p_device_id::text
         AND existing.device_sequence = input.device_sequence
         AND existing.tag_lida = input.normalized_value
        THEN NULL
        ELSE 'IDEMPOTENCY_CONFLICT'
      END
  FROM sector_workspace.coletas_producao existing
  WHERE input.error_code IS NULL
    AND input.receipt_id IS NULL
    AND (
      existing.client_event_id = input.client_event_id
      OR (
        existing.device_id = p_device_id::text
        AND existing.device_sequence = input.device_sequence
      )
    );

  UPDATE pg_temp.collection_v3_ingress_input input
  SET error_code = 'IDEMPOTENCY_CONFLICT'
  WHERE input.error_code IS NULL
    AND input.receipt_id IS NULL;

  FOR v_row IN
    SELECT input.*
    FROM pg_temp.collection_v3_ingress_input input
    WHERE input.inserted IS TRUE
    ORDER BY input.ordinal
  LOOP
    SELECT queued.message_id INTO v_message_id
    FROM pgmq.send(
      v_queue_name,
      jsonb_build_object(
        'receipt_id', v_row.receipt_id,
        'client_event_id', v_row.client_event_id,
        'pipeline_version', 3,
        'source_mode', v_source_mode
      )
    ) AS queued(message_id);

    UPDATE public.coletas_producao receipt
    SET queue_message_id = v_message_id,
        queue_name = v_queue_name,
        enqueued_at = v_now,
        updated_at = v_now
    WHERE receipt.id = v_row.receipt_id;

    UPDATE pg_temp.collection_v3_ingress_input
    SET queue_message_id = v_message_id
    WHERE ordinal = v_row.ordinal;

    IF v_broadcast_enabled
       AND to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN
      PERFORM realtime.send(
        jsonb_build_object(
          'client_event_id', v_row.client_event_id,
          'state', 'DATABASE_ACKNOWLEDGED',
          'received_at_db', v_now,
          'queue_status', 'enqueued'
        ),
        'collection.received',
        'collection:device:' || p_device_id::text,
        true
      );
    END IF;
  END LOOP;

  SELECT jsonb_agg(
    jsonb_build_object(
      'client_event_id', input.client_event_id,
      'persisted', input.receipt_id IS NOT NULL AND input.error_code IS NULL,
      'duplicate_receipt', input.receipt_id IS NOT NULL AND input.inserted IS FALSE,
      'received_at_db', receipt.received_at_db,
      'queue_status', CASE
        WHEN input.error_code IS NOT NULL THEN 'rejected'
        WHEN input.inserted IS TRUE THEN 'enqueued'
        ELSE coalesce(receipt.status_sincronizacao, 'received')
      END,
      'error_code', input.error_code
    ) ORDER BY input.ordinal
  )
  INTO v_results
  FROM pg_temp.collection_v3_ingress_input input
  LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.coletas_producao scoped WHERE scoped.id = input.receipt_id OFFSET 0) receipt ON true;

  RETURN jsonb_build_object(
    'batch_id', p_batch_id,
    'device_id', p_device_id,
    'received_at_db', v_now,
    'results', coalesce(v_results, '[]'::jsonb)
  );
END;
$function$
$definition0$;
 IF metadata IS DISTINCT FROM (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) FROM pg_proc WHERE oid=identity) THEN RAISE EXCEPTION 'COLLECTION_LATENCY_METADATA_CHANGED'; END IF;
 INSERT INTO private.collection_latency_rollback_v3 VALUES('public.ingest_collection_batch_v3(uuid,uuid,jsonb)',before,pg_get_functiondef(identity),metadata) ON CONFLICT(signature) DO UPDATE SET optimized_definition=excluded.optimized_definition;
END; $patch0$;
DO $patch1$
DECLARE identity regprocedure:='public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)'::regprocedure;before text:=pg_get_functiondef(identity); saved record; metadata jsonb;
BEGIN
 SELECT * INTO saved FROM private.collection_latency_rollback_v3 WHERE signature='public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)';
 IF FOUND AND before=saved.optimized_definition THEN RETURN; END IF;
 IF md5(before)<>'64bbde38baf6ad8922fef7e1b2a5bef3' THEN RAISE EXCEPTION 'COLLECTION_LATENCY_BASELINE_CHANGED: public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)'; END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 EXECUTE $definition1$CREATE OR REPLACE FUNCTION public.ingest_collection_batch_immediate_v3(p_batch_id uuid, p_device_id uuid, p_events jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'pgmq', 'pg_temp'
AS $function$
DECLARE
 actor uuid:=auth.uid();
 worker text:='immediate:backend:'||pg_backend_pid()::text;
 previous_wake text:=coalesce(current_setting('acprod.collection_v3_wake_decision',true),'');
 previous_decision text:=coalesce(current_setting('acprod.collection_v3_decision',true),'');
 previous_lock_timeout text:=current_setting('lock_timeout');
 ingress jsonb;
 items jsonb:='[]'::jsonb;
 claimed jsonb;
 processed jsonb;
 response jsonb;
 row_receipt public.coletas_producao%ROWTYPE;
 receipt_ids uuid[];
 claim_time timestamptz;
BEGIN
 IF actor IS NULL OR coalesce(auth.role(),'')<>'authenticated' THEN
  RAISE EXCEPTION 'AUTHENTICATED_OPERATOR_REQUIRED' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(p_events) IS DISTINCT FROM 'object'
   OR jsonb_typeof(p_events->'events') IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'COLLECTION_BATCH_ENVELOPE_INVALID' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(p_events->'events')<1 OR jsonb_array_length(p_events->'events')>5 THEN
  RAISE EXCEPTION 'COLLECTION_IMMEDIATE_BATCH_LIMIT_5' USING ERRCODE='22023';
 END IF;
 -- A função de ingresso existente valida sessão, captura, máquina, célula,
 -- escopo, dispositivo/sequência e idempotência antes de qualquer decisão.
 PERFORM set_config('acprod.collection_v3_wake_decision','sent',true);
 PERFORM set_config('lock_timeout','500ms',true);
 ingress:=public.ingest_collection_batch_v3(p_batch_id,p_device_id,p_events);
 SELECT array_agg(DISTINCT input.receipt_id ORDER BY input.receipt_id) INTO receipt_ids
 FROM pg_temp.collection_v3_ingress_input input WHERE input.error_code IS NULL AND input.receipt_id IS NOT NULL;
 -- Validate ownership for finalized receipts as well as pending receipts.
 -- A committed retry only reads its stored decision; it must not serialize
 -- every retry behind an exclusive row lock held until response enrichment.
 IF EXISTS (
   SELECT 1 FROM sector_workspace.coletas_producao r
   WHERE r.id=ANY(receipt_ids) AND (
     r.auth_user_id IS DISTINCT FROM actor OR r.device_id IS DISTINCT FROM p_device_id::text
   )
 ) THEN
   RAISE EXCEPTION 'COLLECTION_IMMEDIATE_RECEIPT_OWNER_INVALID' USING ERRCODE='42501';
 END IF;
 FOR row_receipt IN
  SELECT r.* FROM sector_workspace.coletas_producao r
  WHERE r.id=ANY(receipt_ids)
    AND r.decision_committed_at IS NULL AND r.dead_lettered_at IS NULL
  ORDER BY r.id FOR UPDATE
 LOOP
  IF row_receipt.auth_user_id IS DISTINCT FROM actor
     OR row_receipt.device_id IS DISTINCT FROM p_device_id::text THEN
   RAISE EXCEPTION 'COLLECTION_IMMEDIATE_RECEIPT_OWNER_INVALID' USING ERRCODE='42501';
  END IF;
  -- Reenvio de uma decisão já gravada nunca decide novamente nem reconta a peça.
  IF row_receipt.decision_committed_at IS NOT NULL OR row_receipt.dead_lettered_at IS NOT NULL THEN
   CONTINUE;
  END IF;
  IF row_receipt.operator_session_id IS DISTINCT FROM
      private.try_collection_uuid_v3(p_events->>'operator_session_id') THEN
   RAISE EXCEPTION 'COLLECTION_IMMEDIATE_SESSION_MISMATCH' USING ERRCODE='42501';
  END IF;
  claim_time:=clock_timestamp();
  claimed:=NULL;
  IF row_receipt.queue_name='collection_live_v3' THEN
   UPDATE pgmq.q_collection_live_v3 q
   SET read_ct=q.read_ct+1,vt=claim_time+interval '45 seconds'
   WHERE q.msg_id=row_receipt.queue_message_id AND q.vt<=claim_time
     AND q.message->>'receipt_id'=row_receipt.id::text
     AND q.message->>'client_event_id'=row_receipt.client_event_id
   RETURNING to_jsonb(q)||jsonb_build_object('queue_name','collection_live_v3') INTO claimed;
  ELSIF row_receipt.queue_name='collection_replay_v3' THEN
   UPDATE pgmq.q_collection_replay_v3 q
   SET read_ct=q.read_ct+1,vt=claim_time+interval '45 seconds'
   WHERE q.msg_id=row_receipt.queue_message_id AND q.vt<=claim_time
     AND q.message->>'receipt_id'=row_receipt.id::text
     AND q.message->>'client_event_id'=row_receipt.client_event_id
   RETURNING to_jsonb(q)||jsonb_build_object('queue_name','collection_replay_v3') INTO claimed;
  END IF;
  IF claimed IS NULL THEN
   -- Um worker anterior pode estar tratando este recibo. Não devolve falso ACK final.
   RAISE EXCEPTION 'COLLECTION_IMMEDIATE_RECEIPT_BUSY' USING ERRCODE='55P03';
  END IF;
  INSERT INTO private.collection_immediate_context_v3
    (backend_pid,transaction_id,auth_user_id,receipt_id)
  VALUES(pg_backend_pid(),pg_current_xact_id(),actor,row_receipt.id);
  UPDATE public.coletas_producao
  SET status_sincronizacao='processando',claimed_at=claim_time,
    lease_expires_at=claim_time+interval '45 seconds',worker_id=worker,
    attempt_count=greatest(attempt_count,(claimed->>'read_ct')::integer),
    queue_delay_ms=extract(epoch FROM claim_time-coalesce(enqueued_at,received_at_db))*1000,
    updated_at=claim_time
  WHERE id=row_receipt.id;
  INSERT INTO public.collection_processing_attempts(
    client_event_id,attempt_number,worker_id,queue_name,claimed_at,queue_delay_ms)
  VALUES(row_receipt.client_event_id,(claimed->>'read_ct')::integer,worker,row_receipt.queue_name,
    claim_time,extract(epoch FROM claim_time-coalesce(row_receipt.enqueued_at,row_receipt.received_at_db))*1000)
  ON CONFLICT(client_event_id,attempt_number) DO NOTHING;
  items:=items||jsonb_build_array(claimed||jsonb_build_object('input_ordinal',
    (SELECT min(input.ordinal) FROM pg_temp.collection_v3_ingress_input input
      WHERE input.receipt_id=row_receipt.id AND input.error_code IS NULL)));
 END LOOP;
 IF jsonb_array_length(items)>0 THEN
  SELECT jsonb_agg(input.value ORDER BY (input.value->>'input_ordinal')::integer)
    INTO items FROM jsonb_array_elements(items) input(value);
  INSERT INTO private.collection_worker_heartbeats(worker_id,worker_kind,started_at,heartbeat_at,claimed_count)
  VALUES(worker,'decision',clock_timestamp(),clock_timestamp(),jsonb_array_length(items))
  ON CONFLICT(worker_id) DO UPDATE SET
    worker_kind=excluded.worker_kind,
    invocation_id=NULL,
    started_at=excluded.started_at,
    heartbeat_at=excluded.heartbeat_at,
    finished_at=NULL,
    claimed_count=excluded.claimed_count,
    finalized_count=0,
    last_error_code=NULL;
  PERFORM set_config('acprod.collection_v3_decision','on',true);
  processed:=private.process_collection_batch_v3(worker,items);
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(processed) x(value)
    WHERE coalesce(x.value->>'decision',x.value->>'status','') NOT IN('approved','duplicated','blocked','rejected','pending_review')) THEN
   RAISE EXCEPTION 'COLLECTION_IMMEDIATE_DECISION_NOT_COMMITTED' USING ERRCODE='40001',
    DETAIL=(SELECT jsonb_build_object('decision_error_codes',jsonb_agg(
      CASE WHEN coalesce(x.value->>'reason_code','') ~ '^[A-Z0-9_]{1,64}$'
        THEN x.value->>'reason_code' ELSE 'UNCLASSIFIED' END))::text
      FROM jsonb_array_elements(processed) x(value)
      WHERE coalesce(x.value->>'decision',x.value->>'status','') NOT IN('approved','duplicated','blocked','rejected','pending_review'));
  END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM sector_workspace.coletas_producao r
   WHERE r.id=ANY(receipt_ids) AND r.decision_committed_at IS NULL AND r.dead_lettered_at IS NULL) THEN
  RAISE EXCEPTION 'COLLECTION_IMMEDIATE_DECISION_MISSING' USING ERRCODE='40001';
 END IF;
 -- Metadados vêm da decisão e da identidade da peça, não de uma projeção futura.
 WITH enriched AS (
  SELECT input.ordinal,input.client_event_id,input.error_code,input.inserted,
    r.received_at_db,r.decision_committed_at,r.projected_at,r.dead_lettered_at,
    r.id AS receipt_id,
    coalesce(r.resultado,'{}'::jsonb)
    ||CASE WHEN r.dead_lettered_at IS NOT NULL AND r.decision_committed_at IS NULL
      THEN jsonb_build_object('success',false,'decision','dead_lettered','status','dead_lettered',
        'reason_code',coalesce(r.final_reason_code,'COLLECTION_DEAD_LETTERED'),
        'message','A leitura anterior terminou com erro e precisa de revisão.')
      ELSE '{}'::jsonb END
    ||jsonb_strip_nulls(jsonb_build_object(
      'piece',CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('id',p.id,'piece_uid',p.piece_uid,
        'traceability_code',p.traceability_code,'piece_name',p.piece_name,'current_stage',p.current_stage,
        'route_steps',p.route_steps,'completed_steps',p.completed_steps) END,
      'item',CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('id',p.id,'piece_uid',p.piece_uid,
        'traceability_code',p.traceability_code,'piece_name',p.piece_name,'current_stage',p.current_stage,
        'route_steps',p.route_steps,'completed_steps',p.completed_steps) END,
      'lot',CASE WHEN l.id IS NOT NULL THEN jsonb_build_object('id',l.id,'lot_code',l.lot_code,
        'pcp_import_batch_id',p.pcp_import_batch_id,'general_lot_code',b.general_lot_code) END,
      'piece_id',p.id,'lot_id',l.id,'lot_code',l.lot_code,'pcp_import_batch_id',p.pcp_import_batch_id,
      'general_lot_code',b.general_lot_code,'customer_name',o.customer_name,
      'cell_id',r.cell_id,'cell_name',c.name,'machine_id',r.machine_id,
      'committed_at',r.decision_committed_at,'decision_committed_at',r.decision_committed_at
    )) AS final_result
  FROM pg_temp.collection_v3_ingress_input input
  LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.coletas_producao scoped WHERE scoped.id=input.receipt_id AND input.error_code IS NULL OFFSET 0) r ON true
  LEFT JOIN LATERAL (SELECT scoped_piece.* FROM sector_workspace.production_pieces scoped_piece WHERE scoped_piece.id=private.try_collection_uuid_v3(r.resultado->>'piece_id') OFFSET 0) p ON true
  LEFT JOIN sector_workspace.production_lots l ON l.id=p.lot_id
  LEFT JOIN sector_workspace.promob_import_batches b ON b.id=p.pcp_import_batch_id
  LEFT JOIN sector_workspace.production_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
  LEFT JOIN sector_workspace.cells c ON c.id=r.cell_id
 )
 SELECT jsonb_agg(jsonb_build_object(
   'client_event_id',e.client_event_id,'persisted',e.receipt_id IS NOT NULL AND e.error_code IS NULL,
   'duplicate_receipt',e.receipt_id IS NOT NULL AND NOT e.inserted,
   'received_at_db',e.received_at_db,'error_code',e.error_code,
   'decision',e.final_result->>'decision','status',e.final_result->>'status',
   'collection_state',upper(coalesce(e.final_result->>'decision',e.final_result->>'status')),
   'status_sincronizacao',CASE WHEN e.decision_committed_at IS NOT NULL THEN 'sincronizada' ELSE 'erro' END,
   'committed_at',e.decision_committed_at,'decision_committed_at',e.decision_committed_at,
   'queue_status',CASE WHEN e.dead_lettered_at IS NOT NULL THEN 'dead_lettered'
     WHEN e.error_code IS NOT NULL THEN 'rejected' ELSE 'decided' END,
   'projection_status',CASE WHEN e.projected_at IS NOT NULL THEN 'projected' ELSE 'pending' END,
   'projected_at',e.projected_at,'transport_phase','finalized','result',e.final_result
 ) ORDER BY e.ordinal) INTO response FROM enriched e;
 DELETE FROM private.collection_immediate_context_v3
 WHERE backend_pid=pg_backend_pid() AND transaction_id=pg_current_xact_id() AND auth_user_id=actor;
 PERFORM set_config('acprod.collection_v3_wake_decision',previous_wake,true);
 PERFORM set_config('acprod.collection_v3_decision',previous_decision,true);
 PERFORM set_config('lock_timeout',previous_lock_timeout,true);
 RETURN jsonb_build_object('batch_id',p_batch_id,'device_id',p_device_id,
   'received_at_db',ingress->'received_at_db','confirmation_mode','immediate_decision',
   'results',coalesce(response,'[]'::jsonb));
EXCEPTION WHEN OTHERS OR query_canceled THEN
 PERFORM set_config('acprod.collection_v3_wake_decision',previous_wake,true);
 PERFORM set_config('acprod.collection_v3_decision',previous_decision,true);
 PERFORM set_config('lock_timeout',previous_lock_timeout,true);
 RAISE;
END;
$function$
$definition1$;
 IF metadata IS DISTINCT FROM (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) FROM pg_proc WHERE oid=identity) THEN RAISE EXCEPTION 'COLLECTION_LATENCY_METADATA_CHANGED'; END IF;
 INSERT INTO private.collection_latency_rollback_v3 VALUES('public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)',before,pg_get_functiondef(identity),metadata) ON CONFLICT(signature) DO UPDATE SET optimized_definition=excluded.optimized_definition;
END; $patch1$;
DO $patch2$
DECLARE identity regprocedure:='private.ws_guard_write()'::regprocedure;before text:=pg_get_functiondef(identity); saved record; metadata jsonb;
BEGIN
 SELECT * INTO saved FROM private.collection_latency_rollback_v3 WHERE signature='private.ws_guard_write()';
 IF FOUND AND before=saved.optimized_definition THEN RETURN; END IF;
 IF md5(before)<>'0aaec6e7fe27b85c0ee0673bd4cf4813' THEN RAISE EXCEPTION 'COLLECTION_LATENCY_BASELINE_CHANGED: private.ws_guard_write()'; END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 EXECUTE $definition2$CREATE OR REPLACE FUNCTION private.ws_guard_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE selected uuid:=private.ws_requested_sector(); body jsonb; assigned uuid; inferred uuid; edge record; parent_sector uuid;
BEGIN
 IF TG_TABLE_NAME='profiles' THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;
 body:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 SELECT sector_id INTO assigned FROM private.ws_ownership WHERE relation_name=TG_TABLE_NAME::text AND resource_id=body->>'id';
 IF TG_OP='DELETE' THEN
   IF NOT private.ws_matches(TG_TABLE_NAME,body) THEN RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501'; END IF;
   -- Root metadata is retained for audit/history instead of cascading industrial facts.
   RETURN OLD;
 END IF;
 inferred:=private.ws_infer_sector(TG_TABLE_NAME,body);
 IF auth.role()='authenticated' THEN
   IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE)
      OR NOT (selected IS NULL AND private.sector_is_admin()
        OR selected IS NULL AND TG_TABLE_NAME IN('cells','operators') AND private.ws_matches(TG_TABLE_NAME,body)
        OR TG_TABLE_NAME='workday_calendar' AND assigned IS NULL AND nullif(btrim(body->>'cell'),'') IS NULL AND private.ws_matches(TG_TABLE_NAME,body)
        OR coalesce(assigned,inferred,selected) IS NOT NULL AND private.sector_can_read(coalesce(assigned,inferred,selected))) THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
   IF TG_OP='UPDATE' AND NOT private.ws_matches(TG_TABLE_NAME,to_jsonb(OLD)) THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
   IF EXISTS(SELECT 1 FROM unnest(private.ws_candidate_sectors(TG_TABLE_NAME,body)) x WHERE NOT private.sector_can_read(x)) THEN
     RAISE EXCEPTION 'WORKSPACE_PARENT_DENIED' USING errcode='42501';
   END IF;
   IF cardinality(private.ws_candidate_sectors(TG_TABLE_NAME,body))>1
      OR assigned IS NOT NULL AND EXISTS(SELECT 1 FROM unnest(private.ws_candidate_sectors(TG_TABLE_NAME,body)) x WHERE x<>assigned) THEN
     RAISE EXCEPTION 'WORKSPACE_CONFLICTING_LINEAGE' USING errcode='42501';
   END IF;
   IF selected IS NULL AND NOT private.sector_is_admin() THEN
     FOR edge IN SELECT * FROM private.ws_edges WHERE relation_name=TG_TABLE_NAME::text LOOP
       SELECT sector_id INTO parent_sector FROM private.ws_ownership
         WHERE relation_name=edge.parent_relation AND resource_id=body->>edge.column_name;
       IF parent_sector IS NULL AND nullif(body->>edge.column_name,'') IS NOT NULL AND edge.parent_relation NOT IN('cells','production_machines') THEN
         RAISE EXCEPTION 'WORKSPACE_PARENT_UNASSIGNED' USING errcode='42501';
       END IF;
     END LOOP;
   END IF;
 END IF;
 IF selected IS NOT NULL THEN
   IF EXISTS(SELECT 1 FROM unnest(private.ws_candidate_sectors(TG_TABLE_NAME,body)) x WHERE x<>selected) THEN
     RAISE EXCEPTION 'WORKSPACE_CONFLICTING_LINEAGE' USING errcode='42501';
   END IF;
   IF assigned IS NOT NULL AND assigned<>selected OR inferred IS NOT NULL AND inferred<>selected THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
   -- Check each known parent individually; conflicting parents cannot collapse to NULL then pass.
   FOR edge IN SELECT * FROM private.ws_edges WHERE relation_name=TG_TABLE_NAME::text LOOP
     SELECT sector_id INTO parent_sector FROM private.ws_ownership
       WHERE relation_name=edge.parent_relation AND resource_id=body->>edge.column_name;
     IF parent_sector IS NOT NULL AND parent_sector<>selected THEN RAISE EXCEPTION 'WORKSPACE_PARENT_DENIED' USING errcode='42501'; END IF;
     IF parent_sector IS NULL AND nullif(body->>edge.column_name,'') IS NOT NULL AND edge.parent_relation NOT IN('cells','production_machines') THEN
       RAISE EXCEPTION 'WORKSPACE_PARENT_UNASSIGNED' USING errcode='42501';
     END IF;
   END LOOP;
   IF TG_OP='UPDATE' AND NOT private.ws_matches(TG_TABLE_NAME,to_jsonb(OLD)) THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
 END IF;
 IF TG_TABLE_NAME='production_stage_readings' AND auth.uid() IS NOT NULL AND auth.role()<>'service_role'
     AND (inferred IS NULL OR NOT private.sector_can_read(inferred)) THEN
   RAISE EXCEPTION 'WORKSPACE_READING_SCOPE_REQUIRED' USING errcode='42501';
 END IF;
 IF body->>'id' IS NOT NULL AND coalesce(assigned,inferred,selected) IS NOT NULL AND TG_TABLE_NAME NOT IN('cells','operators')
    AND NOT (TG_TABLE_NAME='workday_calendar' AND assigned IS NULL AND nullif(btrim(body->>'cell'),'') IS NULL AND nullif(body->>'sector_id','') IS NULL) THEN
   INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
   VALUES(TG_TABLE_NAME,body->>'id',coalesce(assigned,inferred,selected),CASE WHEN selected IS NULL THEN 'linked' ELSE 'request' END)
   ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END; $function$
$definition2$;
 IF metadata IS DISTINCT FROM (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) FROM pg_proc WHERE oid=identity) THEN RAISE EXCEPTION 'COLLECTION_LATENCY_METADATA_CHANGED'; END IF;
 INSERT INTO private.collection_latency_rollback_v3 VALUES('private.ws_guard_write()',before,pg_get_functiondef(identity),metadata) ON CONFLICT(signature) DO UPDATE SET optimized_definition=excluded.optimized_definition;
END; $patch2$;
DO $audit$
DECLARE identity regprocedure:='private.audit_collection_immediate_release_v1()'::regprocedure;before text:=pg_get_functiondef(identity);saved record;metadata jsonb;new_rpc_hash text;
BEGIN
 SELECT * INTO saved FROM private.collection_latency_rollback_v3 WHERE signature=identity::text;
 IF FOUND AND before=saved.optimized_definition THEN RETURN; END IF;
 IF md5(before)<>'aadfd38e4346c870ac9176c1fe17f077' OR NOT EXISTS(SELECT 1 FROM private.collection_immediate_release_snapshot_v1 WHERE singleton AND expected_audit_function_hash=md5(before)) THEN RAISE EXCEPTION 'COLLECTION_LATENCY_AUDIT_BASELINE_CHANGED'; END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 new_rpc_hash:=md5(pg_get_functiondef('public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)'::regprocedure));
 EXECUTE replace(before,'64bbde38baf6ad8922fef7e1b2a5bef3',new_rpc_hash);
 INSERT INTO private.collection_latency_rollback_v3 VALUES(identity::text,before,pg_get_functiondef(identity),metadata) ON CONFLICT(signature) DO UPDATE SET optimized_definition=excluded.optimized_definition;
 UPDATE private.collection_immediate_release_snapshot_v1 SET expected_audit_function_hash=md5(pg_get_functiondef(identity)) WHERE singleton;
 IF NOT coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) THEN RAISE EXCEPTION 'COLLECTION_LATENCY_RELEASE_AUDIT_FAILED'; END IF;
END; $audit$;
