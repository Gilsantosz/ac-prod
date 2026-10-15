  -- The decision was committed before this projector transaction. Send only
  -- captured immediate intents, using the immutable decision payload rather
  -- than the current piece state. Include already-projected replays so a
  -- previously pending intent can be repaired without reprojecting effects.
  -- This is outside the per-row exception handler: a send failure rolls back
  -- this projection transaction and leaves both the queue and marker pending.
  FOR v_item IN
    SELECT * FROM pg_temp.collection_v3_projection_input
    WHERE projection_revision = 0 AND projection_kind = 'decision'
      AND payload @> '{"deferred_final_broadcast":true}'::jsonb
    ORDER BY client_event_id, outbox_id
  LOOP
    SELECT receipt.id, receipt.broadcasted_at, receipt.decision_committed_at
    INTO v_final_receipt
    FROM public.coletas_producao receipt
    WHERE receipt.client_event_id = v_item.client_event_id
      AND receipt.pipeline_version = 3
    FOR UPDATE;
    IF NOT FOUND OR v_final_receipt.decision_committed_at IS NULL THEN
      RAISE EXCEPTION 'COLLECTION_DEFERRED_FINAL_RECEIPT_NOT_COMMITTED'
        USING ERRCODE = '55000';
    END IF;
    IF v_final_receipt.broadcasted_at IS NULL THEN
      IF jsonb_typeof(v_item.payload->'device_id') IS DISTINCT FROM 'string'
         OR nullif(v_item.payload->>'device_id','') IS NULL
         OR jsonb_typeof(v_item.payload->'committed_at') IS DISTINCT FROM 'string'
         OR nullif(v_item.payload->>'committed_at','') IS NULL THEN
        RAISE EXCEPTION 'COLLECTION_DEFERRED_FINAL_SNAPSHOT_INVALID'
          USING ERRCODE = '22023';
      END IF;
      IF to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NULL THEN
        RAISE EXCEPTION 'COLLECTION_DEFERRED_FINAL_BROADCAST_UNAVAILABLE'
          USING ERRCODE = '42883';
      END IF;
      v_final_broadcast_payload := jsonb_build_object(
        'client_event_id', v_item.client_event_id,
        'state', upper(v_item.decision),
        'decision', v_item.decision,
        'reason_code', v_item.payload->'reason_code',
        'reading_id', v_item.reading_id,
        'committed_at', v_item.payload->'committed_at'
      );
      PERFORM realtime.send(v_final_broadcast_payload, 'collection.finalized',
        'collection:device:' || (v_item.payload->>'device_id'), true);
      PERFORM realtime.send(v_final_broadcast_payload, 'collection.finalized',
        'collection:event:' || v_item.client_event_id, true);
      UPDATE public.coletas_producao
      SET broadcasted_at = clock_timestamp(), updated_at = clock_timestamp()
      WHERE id = v_final_receipt.id;
    END IF;
  END LOOP;
