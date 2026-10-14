CREATE OR REPLACE FUNCTION public.ingest_collection_batch_immediate_v3(p_batch_id uuid, p_device_id uuid, p_events jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'pgmq', 'pg_temp'
AS $function$
DECLARE
 actor uuid:=auth.uid();
 worker text:='immediate:backend:'||pg_backend_pid()::text;
 previous_progress_mode text:=coalesce(current_setting('acprod.collection_v3_progress_mode',true),'');
 previous_wake text:=coalesce(current_setting('acprod.collection_v3_wake_decision',true),'');
 previous_decision text:=coalesce(current_setting('acprod.collection_v3_decision',true),'');
 previous_lock_timeout text:=current_setting('lock_timeout');
 ingress jsonb;
 ingress_bundle private.collection_ingress_bundle_v4;
 ingress_state private.collection_ingress_input_v4[];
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
 PERFORM set_config('acprod.collection_v3_progress_mode','final_only',true);
 PERFORM set_config('acprod.collection_v3_wake_decision','sent',true);
 PERFORM set_config('lock_timeout','500ms',true);
 ingress_bundle:=private.ingest_collection_batch_core_v4(p_batch_id,p_device_id,p_events);
 ingress:=ingress_bundle.response;
 ingress_state:=ingress_bundle.input_state;
 SELECT array_agg(DISTINCT input.receipt_id ORDER BY input.receipt_id) INTO receipt_ids
 FROM unnest(ingress_state) input WHERE input.error_code IS NULL AND input.receipt_id IS NOT NULL;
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
    (SELECT min(input.ordinal) FROM unnest(ingress_state) input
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
  FROM unnest(ingress_state) input
  LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.coletas_producao scoped WHERE scoped.id=input.receipt_id AND input.error_code IS NULL OFFSET 0) r ON true
  LEFT JOIN LATERAL (SELECT scoped_piece.* FROM sector_workspace.production_pieces scoped_piece WHERE scoped_piece.id=private.try_collection_uuid_v3(r.resultado->>'piece_id') OFFSET 0) p ON true
  LEFT JOIN LATERAL (SELECT scoped_lot.* FROM sector_workspace.production_lots scoped_lot WHERE scoped_lot.id=p.lot_id OFFSET 0) l ON true
  LEFT JOIN LATERAL (SELECT scoped_batch.* FROM sector_workspace.promob_import_batches scoped_batch WHERE scoped_batch.id=p.pcp_import_batch_id OFFSET 0) b ON true
  LEFT JOIN LATERAL (SELECT coalesce(p.production_order_id,l.production_order_id,l.order_id) AS id OFFSET 0) order_key ON true
  LEFT JOIN LATERAL (SELECT scoped_order.* FROM sector_workspace.production_orders scoped_order WHERE scoped_order.id=order_key.id OFFSET 0) o ON true
  LEFT JOIN LATERAL (SELECT scoped_cell.* FROM sector_workspace.cells scoped_cell WHERE scoped_cell.id=r.cell_id OFFSET 0) c ON true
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
 PERFORM set_config('acprod.collection_v3_progress_mode',previous_progress_mode,true);
 PERFORM set_config('acprod.collection_v3_wake_decision',previous_wake,true);
 PERFORM set_config('acprod.collection_v3_decision',previous_decision,true);
 PERFORM set_config('lock_timeout',previous_lock_timeout,true);
 RETURN jsonb_build_object('batch_id',p_batch_id,'device_id',p_device_id,
   'received_at_db',ingress->'received_at_db','confirmation_mode','immediate_decision',
   'results',coalesce(response,'[]'::jsonb));
EXCEPTION WHEN OTHERS OR query_canceled THEN
 PERFORM set_config('acprod.collection_v3_progress_mode',previous_progress_mode,true);
 PERFORM set_config('acprod.collection_v3_wake_decision',previous_wake,true);
 PERFORM set_config('acprod.collection_v3_decision',previous_decision,true);
 PERFORM set_config('lock_timeout',previous_lock_timeout,true);
 RAISE;
END;
$function$
