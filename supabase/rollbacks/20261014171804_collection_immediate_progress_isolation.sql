DO $pending$
BEGIN
 IF EXISTS(SELECT 1 FROM public.collection_projection_outbox outbox JOIN public.coletas_producao receipt ON receipt.client_event_id=outbox.client_event_id AND receipt.pipeline_version=3 WHERE outbox.projection_revision=0 AND outbox.projection_kind='decision' AND outbox.payload @> '{"deferred_final_broadcast":true}'::jsonb AND receipt.decision_committed_at IS NOT NULL AND receipt.broadcasted_at IS NULL) THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_ROLLBACK_PENDING_DELIVERIES';END IF;
END;$pending$;
DO $rollback$
DECLARE saved record;identity regprocedure;metadata jsonb;
BEGIN
 FOR saved IN SELECT * FROM private.collection_final_deferred_rollback_v1 ORDER BY signature LOOP
 identity:=saved.signature::regprocedure;
 IF pg_get_functiondef(identity)<>saved.optimized_definition THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_ROLLBACK_DRIFT';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO metadata FROM pg_proc WHERE oid=identity;
 IF metadata<>saved.original_metadata THEN RAISE EXCEPTION 'COLLECTION_FINAL_DEFERRED_ROLLBACK_METADATA_DRIFT';END IF;
 EXECUTE saved.original_definition;
 END LOOP;
END;$rollback$;

DO $rollback$
DECLARE saved record;identity regprocedure;metadata jsonb;
BEGIN
 FOR saved IN SELECT * FROM private.collection_progress_rollback_v1 LOOP
 identity:=saved.signature::regprocedure;
 IF pg_get_functiondef(identity)<>saved.optimized_definition THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_ROLLBACK_DRIFT';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 IF metadata<>saved.original_metadata THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_ROLLBACK_METADATA_DRIFT';END IF;
 EXECUTE saved.original_definition;
 IF saved.signature='private.audit_collection_immediate_release_v1()' THEN UPDATE private.collection_immediate_release_snapshot_v1 SET expected_audit_function_hash=md5(pg_get_functiondef(identity)) WHERE singleton;END IF;
 END LOOP;
 IF NOT coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) THEN RAISE EXCEPTION 'COLLECTION_PROGRESS_ROLLBACK_AUDIT_FAILED';END IF;
END;$rollback$;
