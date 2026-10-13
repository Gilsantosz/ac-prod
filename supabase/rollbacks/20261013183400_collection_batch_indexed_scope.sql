DO $restore$ DECLARE saved record;body text;BEGIN
 SELECT * INTO saved FROM private.collection_batch_lookup_rollback_v1 WHERE signature='private.collection_batch_stage_metrics(uuid)';
 IF NOT FOUND THEN RETURN;END IF;
 body:=pg_get_functiondef(saved.signature::regprocedure);
 IF body=saved.original_definition THEN RETURN;END IF;
 IF body<>saved.optimized_definition THEN RAISE EXCEPTION 'COLLECTION_BATCH_LOOKUP_ROLLBACK_DRIFT';END IF;
 EXECUTE saved.original_definition;
END;$restore$;
