CREATE OR REPLACE FUNCTION private.enqueue_collection_projection_v3(p_client_event_id text, p_reading_id uuid, p_piece_id uuid, p_lot_id uuid, p_cell_id uuid, p_machine_id uuid, p_operator_id uuid, p_shift_snapshot text, p_step_code text, p_decision text, p_quantity integer, p_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pgmq', 'pg_temp'
AS $function$
DECLARE
  v_outbox_id uuid;
  v_message_id bigint;
  v_existing_message_id bigint;
BEGIN
  INSERT INTO public.collection_projection_outbox (
    client_event_id, projection_revision, projection_kind, previous_decision,
    reading_id, piece_id, lot_id, cell_id, machine_id,
    operator_id, shift_snapshot, step_code, decision, quantity, payload
  ) VALUES (
    p_client_event_id, 0, 'decision', NULL,
    p_reading_id, p_piece_id, p_lot_id, p_cell_id, p_machine_id,
    p_operator_id, p_shift_snapshot, p_step_code, p_decision,
    greatest(coalesce(p_quantity, 1), 1), coalesce(p_payload, '{}'::jsonb)
  )
  ON CONFLICT (client_event_id, projection_revision) DO UPDATE
  SET client_event_id = excluded.client_event_id
  RETURNING id, queue_message_id
  INTO v_outbox_id, v_existing_message_id;

  IF v_existing_message_id IS NOT NULL THEN
    RETURN v_outbox_id;
  END IF;

  SELECT pgmq.send(
    'collection_projection_v3',
    jsonb_build_object(
      'outbox_id', v_outbox_id,
      'client_event_id', p_client_event_id,
      'pipeline_version', 3
    )
  ) INTO v_message_id;

  UPDATE public.collection_projection_outbox
  SET queue_message_id = coalesce(queue_message_id, v_message_id)
  WHERE id = v_outbox_id;

  RETURN v_outbox_id;
END;
$function$
