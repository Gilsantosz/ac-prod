-- Restore the exact previous functions, retaining all industrial history.
DO $patch$
DECLARE definition text:=pg_get_functiondef('public.delete_promob_import_batch(uuid)'::regprocedure);
BEGIN
 IF md5(definition)='18d9b740c58e066cfb23839439a85b39' THEN RETURN; END IF;
 IF md5(definition)<>'b4bd6cdc86adee5b8f769e440909a5dc' THEN RAISE EXCEPTION 'PCP_DELETE_CONCURRENCY_DRIFT: delete_batch_rollback'; END IF;
 definition:=replace(definition,$old0$   UPDATE private.external_packaging_imports SET state='stopped'WHERE batch_id=p_batch_id AND state='applying';
   -- Recompute once after all audited piece changes, preserving canonical totals.
   PERFORM public.refresh_pcp_batch_progress(p_batch_id);
   DELETE FROM private.pcp_batch_deletion_progress_context_v1
   WHERE txid=txid_current() AND actor_id=v_actor AND batch_id=p_batch_id AND sector_id=v_sector;
  END IF;$old0$,$new0$   UPDATE private.external_packaging_imports SET state='stopped'WHERE batch_id=p_batch_id AND state='applying';
  END IF;$new0$);
 definition:=replace(definition,$old1$  IF NOT v_idempotent THEN
   INSERT INTO private.pcp_batch_deletion_progress_context_v1(txid,actor_id,batch_id,sector_id)
   VALUES(txid_current(),v_actor,p_batch_id,v_sector);
   UPDATE public.promob_import_batches SET status='cancelled'$old1$,$new1$  IF NOT v_idempotent THEN
   UPDATE public.promob_import_batches SET status='cancelled'$new1$);
 definition:=replace(definition,$old2$ -- Match CSV/collector parent-before-piece locking; retain the same row locks.
 PERFORM 1 FROM public.production_orders WHERE id=ANY(v_order_ids)ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public.production_pieces WHERE id=ANY(v_piece_ids)ORDER BY id FOR UPDATE;$old2$,$new2$ PERFORM 1 FROM public.production_pieces WHERE id=ANY(v_piece_ids)ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public.production_orders WHERE id=ANY(v_order_ids)ORDER BY id FOR UPDATE;$new2$);
 IF md5(definition)<>'18d9b740c58e066cfb23839439a85b39' THEN RAISE EXCEPTION 'PCP_DELETE_CONCURRENCY_INCOMPLETE: delete_batch_rollback'; END IF;
 EXECUTE definition;
END $patch$;

DO $patch$
DECLARE definition text:=pg_get_functiondef('public.sync_pcp_batch_progress_from_piece()'::regprocedure);
BEGIN
 IF md5(definition)='b52b845037d5ddeaa98548f32ba0eb92' THEN RETURN; END IF;
 IF md5(definition)<>'8f158b5fd51ebf37aac763b932ce3405' THEN RAISE EXCEPTION 'PCP_DELETE_CONCURRENCY_DRIFT: piece_progress_rollback'; END IF;
 definition:=replace(definition,$old0$  -- Only the authorized deletion transaction can defer its own batch refresh.
  -- This context grants no collection, routing or external-evidence authority.
  -- Existing CSV, collector and import early returns stay on their hot paths.
  IF EXISTS(SELECT 1 FROM private.pcp_batch_deletion_progress_context_v1 c
    WHERE c.txid=txid_current() AND c.actor_id=auth.uid()
      AND c.batch_id=NEW.pcp_import_batch_id AND c.sector_id=private.ws_requested_sector()) THEN RETURN NEW; END IF;
  IF OLD.pcp_import_batch_id IS DISTINCT FROM NEW.pcp_import_batch_id$old0$,$new0$  IF OLD.pcp_import_batch_id IS DISTINCT FROM NEW.pcp_import_batch_id$new0$);
 IF md5(definition)<>'b52b845037d5ddeaa98548f32ba0eb92' THEN RAISE EXCEPTION 'PCP_DELETE_CONCURRENCY_INCOMPLETE: piece_progress_rollback'; END IF;
 EXECUTE definition;
END $patch$;

DROP TABLE IF EXISTS private.pcp_batch_deletion_progress_context_v1;
