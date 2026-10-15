DO $restore$ DECLARE saved record;live text;BEGIN
 SELECT * INTO saved FROM private.collection_materialized_input_rollback_v1 WHERE signature='private.process_collection_batch_v3(text,jsonb)';
 IF NOT FOUND THEN RETURN;END IF;
 live:=pg_get_functiondef(saved.signature::regprocedure);
 IF live=saved.original_definition THEN RETURN;END IF;
 IF live<>saved.optimized_definition THEN RAISE EXCEPTION 'COLLECTION_MATERIALIZED_INPUT_ROLLBACK_DRIFT';END IF;
 EXECUTE saved.original_definition;
END;$restore$;
