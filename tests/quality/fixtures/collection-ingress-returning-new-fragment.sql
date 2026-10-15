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
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'receipt_id', inserted.id, 'client_event_id', inserted.client_event_id
  )), '[]'::jsonb)
  INTO v_inserted_receipts
  FROM inserted;

  UPDATE pg_temp.collection_v3_ingress_input input
  SET receipt_id = inserted.receipt_id,
      inserted = true
  FROM jsonb_to_recordset(v_inserted_receipts) AS inserted(receipt_id uuid, client_event_id text)
  WHERE inserted.client_event_id = input.client_event_id
    AND input.is_batch_duplicate IS FALSE;
