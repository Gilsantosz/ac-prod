-- HTTP immediate confirmation defers received/final notifications outside its transaction.
-- This presentation marker does not authorize reads or writes or replace the private decision context.
CREATE TABLE IF NOT EXISTS private.collection_progress_rollback_v1(
 signature text PRIMARY KEY,original_definition text NOT NULL,optimized_definition text NOT NULL,original_metadata jsonb NOT NULL
);
ALTER TABLE private.collection_progress_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.collection_progress_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;
DO $ingress$
DECLARE identity regprocedure:='public.ingest_collection_batch_v3(uuid,uuid,jsonb)'::regprocedure;
 body text:=pg_get_functiondef(identity);saved record;metadata jsonb;
 needle text:=$needle$    IF v_broadcast_enabled
       AND to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN$needle$;
BEGIN
 SELECT * INTO saved FROM private.collection_progress_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN RETURN;END IF;
 IF FOUND OR md5(body)<>'ba23b29f2b4d8d77812232c21d676f31' THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_INGRESS_BASELINE_CHANGED';END IF;
 IF (length(body)-length(replace(body,needle,'')))/length(needle)<>1 THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_INGRESS_SHAPE_CHANGED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 body:=replace(body,needle,$new$    IF v_broadcast_enabled
       AND current_setting('acprod.collection_v3_progress_mode', true) IS DISTINCT FROM 'final_only'
       AND to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN$new$);
 INSERT INTO private.collection_progress_rollback_v1 VALUES(identity::text,pg_get_functiondef(identity),body,metadata);EXECUTE body;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) FROM pg_proc WHERE oid=identity)<>metadata THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_METADATA_CHANGED';END IF;
END;$ingress$;
DO $immediate$
DECLARE identity regprocedure:='public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)'::regprocedure;
 body text:=pg_get_functiondef(identity);saved record;metadata jsonb;
 declaration text:=$n$ previous_wake text:=coalesce(current_setting('acprod.collection_v3_wake_decision',true),'');$n$;
 setup text:=$n$ PERFORM set_config('acprod.collection_v3_wake_decision','sent',true);$n$;
 restore text:=$n$ PERFORM set_config('acprod.collection_v3_wake_decision',previous_wake,true);$n$;
BEGIN
 SELECT * INTO saved FROM private.collection_progress_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN RETURN;END IF;
 IF FOUND OR md5(body)<>'f8b3cda1775339baf99be28a235b4cef' THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_IMMEDIATE_BASELINE_CHANGED';END IF;
 IF strpos(body,declaration)=0 OR strpos(body,setup)=0 OR (length(body)-length(replace(body,restore,'')))/length(restore)<>2 THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_IMMEDIATE_SHAPE_CHANGED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 body:=replace(body,declaration,$n$ previous_progress_mode text:=coalesce(current_setting('acprod.collection_v3_progress_mode',true),'');$n$||chr(10)||declaration);
 body:=replace(body,setup,$n$ PERFORM set_config('acprod.collection_v3_progress_mode','final_only',true);$n$||chr(10)||setup);
 body:=replace(body,restore,$n$ PERFORM set_config('acprod.collection_v3_progress_mode',previous_progress_mode,true);$n$||chr(10)||restore);
 INSERT INTO private.collection_progress_rollback_v1 VALUES(identity::text,pg_get_functiondef(identity),body,metadata);EXECUTE body;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) FROM pg_proc WHERE oid=identity)<>metadata THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_METADATA_CHANGED';END IF;
END;$immediate$;
-- Additive journal for exact deferred-final function rollback.
CREATE TABLE IF NOT EXISTS private.collection_final_deferred_rollback_v1(
 signature text PRIMARY KEY,original_definition text NOT NULL,optimized_definition text NOT NULL,
 original_metadata jsonb NOT NULL
);
ALTER TABLE private.collection_final_deferred_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.collection_final_deferred_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;


DO $defer_decision$
DECLARE identity regprocedure:='private.process_collection_batch_v3(text,jsonb)'::regprocedure;
 body text:=pg_get_functiondef(identity);original_body text:=body;saved record;metadata jsonb;
BEGIN
 IF md5(pg_get_functiondef('private.collection_immediate_context_active_v3()'::regprocedure))<>'2794fb5ae19c50d223ec84e1247b26a4' THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_CONTEXT_CHANGED';END IF;
 SELECT * INTO saved FROM private.collection_final_deferred_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN RETURN;END IF;
 IF FOUND OR md5(body)<>'f451aca92368bc126c5bcd34c1661226' THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_BASELINE_CHANGED: decision';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO metadata FROM pg_proc WHERE oid=identity;
 IF strpos(body,$old0$  v_broadcast_enabled boolean := false;$old0$)=0 THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_SHAPE_CHANGED: decision';END IF;
 body:=replace(body,$old0$  v_broadcast_enabled boolean := false;$old0$,$new0$  v_broadcast_enabled boolean := false;
  v_defer_final_broadcast boolean := false;$new0$);
 IF strpos(body,$old1$  WHERE flag.flag_name = 'collection_pipeline_v3_broadcast';$old1$)=0 THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_SHAPE_CHANGED: decision';END IF;
 body:=replace(body,$old1$  WHERE flag.flag_name = 'collection_pipeline_v3_broadcast';$old1$,$new1$  WHERE flag.flag_name = 'collection_pipeline_v3_broadcast';

  -- Eligibility is captured with the canonical decision; it is not a grant.
  v_defer_final_broadcast := coalesce(v_broadcast_enabled, false)
    AND private.collection_immediate_context_active_v3()
    AND to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL;$new1$);
 IF strpos(body,$old2$          'committed_at', v_finished_at
        ))
      );$old2$)=0 THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_SHAPE_CHANGED: decision';END IF;
 body:=replace(body,$old2$          'committed_at', v_finished_at
        ))
      );$old2$,$new2$          'committed_at', v_finished_at
        )) || CASE WHEN v_defer_final_broadcast
          THEN jsonb_build_object('deferred_final_broadcast', true)
          ELSE '{}'::jsonb END
      );$new2$);
 IF strpos(body,$old3$      IF v_broadcast_enabled
         AND to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN$old3$)=0 THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_SHAPE_CHANGED: decision';END IF;
 body:=replace(body,$old3$      IF v_broadcast_enabled
         AND to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN$old3$,$new3$      IF v_broadcast_enabled
         AND NOT v_defer_final_broadcast
         AND to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN$new3$);

 INSERT INTO private.collection_final_deferred_rollback_v1 VALUES(identity::text,original_body,'',metadata);
 EXECUTE body;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity)<>metadata THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_METADATA_CHANGED: decision';END IF;
 UPDATE private.collection_final_deferred_rollback_v1 SET optimized_definition=pg_get_functiondef(identity) WHERE signature=identity::text;
END;$defer_decision$;

DO $defer_projection$
DECLARE identity regprocedure:='private.process_collection_projection_batch_v3(text,jsonb)'::regprocedure;
 body text:=pg_get_functiondef(identity);original_body text:=body;saved record;metadata jsonb;
BEGIN
 IF md5(pg_get_functiondef('private.collection_immediate_context_active_v3()'::regprocedure))<>'2794fb5ae19c50d223ec84e1247b26a4' THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_CONTEXT_CHANGED';END IF;
 SELECT * INTO saved FROM private.collection_final_deferred_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN RETURN;END IF;
 IF FOUND OR md5(body)<>'3919f1b962477910753e15fdd8d7a341' THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_BASELINE_CHANGED: projection';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO metadata FROM pg_proc WHERE oid=identity;
 IF strpos(body,$old0$  v_broadcast_enabled boolean := false;$old0$)=0 THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_SHAPE_CHANGED: projection';END IF;
 body:=replace(body,$old0$  v_broadcast_enabled boolean := false;$old0$,$new0$  v_broadcast_enabled boolean := false;
  v_final_broadcast_payload jsonb;
  v_final_receipt record;$new0$);
 IF strpos(body,$old1$  -- Enqueue broadcasts only after all snapshots and lifecycle state agree.$old1$)=0 THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_SHAPE_CHANGED: projection';END IF;
 body:=replace(body,$old1$  -- Enqueue broadcasts only after all snapshots and lifecycle state agree.$old1$,$new1$  -- The decision was committed before this projector transaction. Send only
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

  -- Enqueue broadcasts only after all snapshots and lifecycle state agree.$new1$);

 INSERT INTO private.collection_final_deferred_rollback_v1 VALUES(identity::text,original_body,'',metadata);
 EXECUTE body;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity)<>metadata THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_METADATA_CHANGED: projection';END IF;
 UPDATE private.collection_final_deferred_rollback_v1 SET optimized_definition=pg_get_functiondef(identity) WHERE signature=identity::text;
END;$defer_projection$;

DO $audit$
DECLARE identity regprocedure:='private.audit_collection_immediate_release_v1()'::regprocedure;
 body text:=pg_get_functiondef(identity);saved record;metadata jsonb;rpc_hash text;processor_hash text;worker_clause text;
BEGIN
 SELECT * INTO saved FROM private.collection_progress_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN RETURN;END IF;
 IF FOUND OR md5(body)<>'9d65f641d29748760d13c0820ea9629a' OR NOT EXISTS(SELECT 1 FROM private.collection_immediate_release_snapshot_v1 WHERE singleton AND expected_audit_function_hash=md5(body)) THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_AUDIT_BASELINE_CHANGED';END IF;
 IF NOT EXISTS(SELECT 1 FROM private.collection_progress_rollback_v1 WHERE signature='ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)' AND optimized_definition=pg_get_functiondef('public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)'::regprocedure)) THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_RPC_NOT_PATCHED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 rpc_hash:=md5(pg_get_functiondef('public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)'::regprocedure));
 body:=replace(body,'f8b3cda1775339baf99be28a235b4cef',rpc_hash);
 IF NOT EXISTS(SELECT 1 FROM private.collection_final_deferred_rollback_v1 WHERE signature='private.process_collection_batch_v3(text,jsonb)' AND optimized_definition=pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure))
 OR NOT EXISTS(SELECT 1 FROM private.collection_final_deferred_rollback_v1 WHERE signature='private.process_collection_projection_batch_v3(text,jsonb)' AND optimized_definition=pg_get_functiondef('private.process_collection_projection_batch_v3(text,jsonb)'::regprocedure)) THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_DEFERRED_FUNCTIONS_NOT_PATCHED';END IF;
 processor_hash:=md5(pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure));
 worker_clause:=$worker$        AND position('decision_committed_at' IN definitions.immediate_rpc) > 0,$worker$;
 IF strpos(body,worker_clause)=0 THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_WORKER_AUDIT_SHAPE_CHANGED';END IF;
 body:=replace(body,worker_clause,substring(worker_clause FROM 1 FOR length(worker_clause)-1)||chr(10)||'        AND md5(pg_get_functiondef(''private.process_collection_batch_v3(text,jsonb)''::regprocedure)) = '||quote_literal(processor_hash)||',');

 INSERT INTO private.collection_progress_rollback_v1 VALUES(identity::text,pg_get_functiondef(identity),body,metadata);EXECUTE body;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) FROM pg_proc WHERE oid=identity)<>metadata THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_METADATA_CHANGED';END IF;
 UPDATE private.collection_immediate_release_snapshot_v1 SET expected_audit_function_hash=md5(pg_get_functiondef(identity)) WHERE singleton;
 IF NOT coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_RELEASE_AUDIT_FAILED';END IF;
END;$audit$;
