-- Reversão de 20261206170000_pcp_batch_delete_full_purge_v1: volta à versão
-- 20261029010344 (lote com produção é só cancelado, histórico preservado).
-- Não recria nada que já tenha sido apagado: exclusões feitas são definitivas.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $guard$
DECLARE h text:=md5(pg_get_functiondef('public.delete_promob_import_batch(uuid)'::regprocedure));
BEGIN
 IF h NOT IN('b4bd6cdc86adee5b8f769e440909a5dc','507b0a06514db50cf25fbbd354554921') THEN
  RAISE EXCEPTION 'PCP_DELETE_FULL_PURGE_ROLLBACK_DRIFT: %',h;
 END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.delete_promob_import_batch(p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
 SET lock_timeout TO '3s'
 SET statement_timeout TO '60s'
AS $function$
DECLARE
 v_actor uuid:=auth.uid();v_sector uuid:=private.ws_requested_sector();
 v_batch public.promob_import_batches%ROWTYPE;v_receipt private.pcp_import_deletion_receipts%ROWTYPE;
 v_lot_ids uuid[]:='{}';v_piece_ids uuid[]:='{}';v_order_ids uuid[]:='{}';v_exclusive_orders uuid[]:='{}';
 v_has_production boolean;v_readings integer;v_events integer;v_deleted_pieces integer;v_deleted_lots integer;v_deleted_orders integer;
 v_cleanup jsonb:='[]';v_result jsonb;v_header_hash text;v_idempotent boolean:=false;
BEGIN
 IF p_batch_id IS NULL THEN RAISE EXCEPTION 'ID da importação não pode ser nulo.';END IF;
 IF v_actor IS NULL OR v_sector IS NULL OR NOT private.sector_can_read(v_sector)
 OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=v_actor AND active IS TRUE AND role IN('admin','manager')
  AND coalesce((permissions->>'manage_pcp')::boolean,role='admin')
  AND coalesce((permissions->>'view_pcp')::boolean,role='admin'))
 OR NOT public.has_permission('manage_pcp') OR NOT public.has_permission('view_pcp') THEN
  RAISE EXCEPTION 'Somente administradores ou gestores autorizados no PCP e no setor podem excluir/cancelar importações.' USING errcode='42501';
 END IF;
 -- Use the same batch mutex as external reconciliation; each mutation remains atomic.
 PERFORM pg_advisory_xact_lock(hashtextextended('external_packaging/'||p_batch_id::text,0));
 SELECT * INTO v_receipt FROM private.pcp_import_deletion_receipts WHERE batch_id=p_batch_id FOR UPDATE;
 SELECT * INTO v_batch FROM public.promob_import_batches WHERE id=p_batch_id FOR UPDATE;
 IF NOT FOUND THEN
  IF v_receipt.batch_id IS NULL OR v_receipt.actor_id<>v_actor OR v_receipt.sector_id<>v_sector
    OR v_receipt.outcome->>'success' IS DISTINCT FROM 'true'
    OR v_receipt.outcome->>'mode' IS DISTINCT FROM 'hard_deleted'
    OR v_receipt.outcome->>'batch_header_hash' IS DISTINCT FROM v_receipt.header_hash
    OR md5(v_receipt.batch_header::text)IS DISTINCT FROM v_receipt.header_hash
    OR v_receipt.batch_header->>'id'IS DISTINCT FROM p_batch_id::text THEN
   RAISE EXCEPTION 'Importação PCP não encontrada ou recibo indisponível neste acesso.' USING errcode='42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('bucket',object.bucket,'path',object.path)ORDER BY object.bucket,object.path),'[]')INTO v_cleanup
  FROM private.pcp_import_deletion_objects object JOIN storage.objects stored
    ON stored.id=object.object_id AND stored.bucket_id=object.bucket AND stored.name=object.path
  WHERE object.batch_id=p_batch_id;
  RETURN v_receipt.outcome||jsonb_build_object('idempotent',true,'storage_cleanup',v_cleanup);
 END IF;
 IF v_receipt.batch_id IS NOT NULL THEN RAISE EXCEPTION 'O identificador de uma importação já excluída foi reutilizado; revise o cadastro.';END IF;
 IF NOT private.ws_matches_in_sector(v_sector,'promob_import_batches',to_jsonb(v_batch)) THEN
  RAISE EXCEPTION 'Importação PCP indisponível neste setor.' USING errcode='42501';END IF;
 IF lower(coalesce(v_batch.status,'')) IN('processing','uploading','importing','validating')THEN
  RAISE EXCEPTION 'A importação ainda está em andamento. Aguarde a conclusão ou interrompa a importação antes de excluí-la.';END IF;
 v_header_hash:=md5(to_jsonb(v_batch)::text);
 SELECT coalesce(array_agg(l.id ORDER BY l.id),'{}')INTO v_lot_ids FROM public.production_lots l
 WHERE l.pcp_import_batch_id=p_batch_id OR(v_batch.generated_op_id IS NOT NULL AND l.pcp_import_batch_id IS NULL
   AND(l.order_id=v_batch.generated_op_id OR l.production_order_id=v_batch.generated_op_id));
 SELECT coalesce(array_agg(p.id ORDER BY p.id),'{}')INTO v_piece_ids FROM public.production_pieces p
 WHERE p.pcp_import_batch_id=p_batch_id OR p.lot_id=ANY(v_lot_ids)
   OR(v_batch.generated_op_id IS NOT NULL AND p.pcp_import_batch_id IS NULL AND p.lot_id IS NULL AND p.production_order_id=v_batch.generated_op_id);
 IF EXISTS(SELECT 1 FROM public.production_pieces WHERE id=ANY(v_piece_ids)AND pcp_import_batch_id IS NOT NULL AND pcp_import_batch_id<>p_batch_id)THEN
  RAISE EXCEPTION 'Há peças de outra importação vinculadas ao lote. Nenhum dado foi alterado.';END IF;
 SELECT coalesce(array_agg(DISTINCT item),'{}')INTO v_order_ids FROM(
  SELECT v_batch.generated_op_id item WHERE v_batch.generated_op_id IS NOT NULL
  UNION SELECT order_id FROM public.production_lots WHERE id=ANY(v_lot_ids)AND order_id IS NOT NULL
  UNION SELECT production_order_id FROM public.production_lots WHERE id=ANY(v_lot_ids)AND production_order_id IS NOT NULL
  UNION SELECT production_order_id FROM public.production_pieces WHERE id=ANY(v_piece_ids)AND production_order_id IS NOT NULL)orders;
 IF EXISTS(
  SELECT 1 FROM(
   SELECT 'production_lots' relation_name,l.id FROM public.production_lots l WHERE l.id=ANY(v_lot_ids)
   UNION ALL SELECT 'production_pieces',p.id FROM public.production_pieces p WHERE p.id=ANY(v_piece_ids)
   UNION ALL SELECT 'production_orders',o.id FROM public.production_orders o WHERE o.id=ANY(v_order_ids)
  )target LEFT JOIN private.ws_ownership owner ON owner.relation_name=target.relation_name AND owner.resource_id=target.id::text
  WHERE owner.sector_id IS DISTINCT FROM v_sector
 )THEN RAISE EXCEPTION 'A composição da importação contém vínculos de setor ausentes ou conflitantes.' USING errcode='42501';END IF;
 PERFORM 1 FROM public.production_lots WHERE id=ANY(v_lot_ids)ORDER BY id FOR UPDATE;
 -- Match CSV/collector parent-before-piece locking; retain the same row locks.
 PERFORM 1 FROM public.production_orders WHERE id=ANY(v_order_ids)ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public.production_pieces WHERE id=ANY(v_piece_ids)ORDER BY id FOR UPDATE;
 SELECT coalesce(array_agg(o.id),'{}')INTO v_exclusive_orders FROM public.production_orders o WHERE o.id=ANY(v_order_ids)
  AND NOT EXISTS(SELECT 1 FROM public.production_lots l WHERE(l.order_id=o.id OR l.production_order_id=o.id)AND NOT(l.id=ANY(v_lot_ids)))
  AND NOT EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.production_order_id=o.id AND NOT(p.id=ANY(v_piece_ids)))
  AND NOT EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id<>p_batch_id AND b.generated_op_id=o.id);
 SELECT count(*)INTO v_readings FROM public.production_stage_readings r WHERE r.piece_id=ANY(v_piece_ids)OR r.lot_id=ANY(v_lot_ids)OR r.production_order_id=ANY(v_order_ids);
 SELECT count(*)INTO v_events FROM public.production_collection_events e WHERE e.pcp_import_batch_id=p_batch_id OR e.piece_id=ANY(v_piece_ids)OR e.lot_id=ANY(v_lot_ids)OR e.production_order_id=ANY(v_order_ids);
 v_has_production:=v_readings>0 OR v_events>0
 OR EXISTS(SELECT 1 FROM public.production_entries e WHERE e.pcp_import_batch_id=p_batch_id OR e.lot_id=ANY(v_lot_ids)OR e.production_order_id=ANY(v_order_ids)OR e.order_id=ANY(v_order_ids))
 OR EXISTS(SELECT 1 FROM public.production_events e WHERE e.event_type IS DISTINCT FROM 'note'AND(e.piece_id=ANY(v_piece_ids)OR e.lot_id=ANY(v_lot_ids)OR e.production_order_id=ANY(v_order_ids)))
 OR EXISTS(SELECT 1 FROM public.manual_production_records WHERE pcp_import_batch_id=p_batch_id)
 OR EXISTS(SELECT 1 FROM private.external_packaging_imports i WHERE i.batch_id=p_batch_id AND(i.state IN('applying','completed')OR EXISTS(SELECT 1 FROM private.external_packaging_decisions d WHERE d.import_id=i.id AND d.processed)))
 OR EXISTS(SELECT 1 FROM private.external_packaging_evidence WHERE piece_id=ANY(v_piece_ids))
 OR EXISTS(SELECT 1 FROM public.collection_projection_outbox WHERE piece_id=ANY(v_piece_ids)OR lot_id=ANY(v_lot_ids))
 OR EXISTS(SELECT 1 FROM public.production_archive_manifests WHERE lot_id=ANY(v_lot_ids))
 OR EXISTS(SELECT 1 FROM public.rastreabilidade_pecas WHERE ordem_producao_id=ANY(v_order_ids))
 OR EXISTS(SELECT 1 FROM public.replacement_orders WHERE original_piece_id=ANY(v_piece_ids)OR replacement_piece_id=ANY(v_piece_ids))
 OR EXISTS(SELECT 1 FROM public.rework_orders WHERE original_piece_id=ANY(v_piece_ids)OR replacement_piece_id=ANY(v_piece_ids))
 OR EXISTS(SELECT 1 FROM public.packing_volume_items WHERE piece_id=ANY(v_piece_ids))
 OR EXISTS(SELECT 1 FROM public.shipment_items WHERE piece_id=ANY(v_piece_ids))
 OR EXISTS(SELECT 1 FROM public.production_pieces WHERE original_piece_id=ANY(v_piece_ids)AND NOT(id=ANY(v_piece_ids)))
 OR EXISTS(SELECT 1 FROM public.production_pieces WHERE id=ANY(v_piece_ids)AND(cardinality(completed_steps)>0 OR packaging_status='packed'OR status IN('completed','shipped')));
 IF v_has_production THEN
  v_idempotent:=v_batch.status='cancelled'
    AND NOT EXISTS(SELECT 1 FROM public.production_pieces WHERE id=ANY(v_piece_ids)AND is_active IS TRUE)
    AND NOT EXISTS(SELECT 1 FROM public.production_lots WHERE id=ANY(v_lot_ids)AND(status IS DISTINCT FROM 'cancelled'OR current_status IS DISTINCT FROM 'cancelled'))
    AND NOT EXISTS(SELECT 1 FROM public.production_orders WHERE id=ANY(v_exclusive_orders)AND status IS DISTINCT FROM 'cancelled')
    AND NOT EXISTS(SELECT 1 FROM public.production_tags WHERE(lot_id=ANY(v_lot_ids)OR piece_id=ANY(v_piece_ids))AND active IS TRUE);
  IF NOT v_idempotent THEN
   INSERT INTO private.pcp_batch_deletion_progress_context_v1(txid,actor_id,batch_id,sector_id)
   VALUES(txid_current(),v_actor,p_batch_id,v_sector);
   UPDATE public.promob_import_batches SET status='cancelled',notes=CASE WHEN status='cancelled'THEN notes ELSE concat_ws(E'\n',nullif(notes,''),'[CANCELAMENTO] Produção iniciada; histórico preservado em '||now()::text)END WHERE id=p_batch_id;
   UPDATE public.production_lots SET status='cancelled',current_status='cancelled',updated_at=now()WHERE id=ANY(v_lot_ids)AND(status IS DISTINCT FROM 'cancelled'OR current_status IS DISTINCT FROM 'cancelled');
   UPDATE public.production_orders SET status='cancelled',updated_at=now()WHERE id=ANY(v_exclusive_orders)AND status IS DISTINCT FROM 'cancelled';
   UPDATE public.production_pieces p SET status=CASE WHEN EXISTS(SELECT 1 FROM public.production_stage_readings r WHERE r.piece_id=p.id)
      OR EXISTS(SELECT 1 FROM public.production_collection_events e WHERE e.piece_id=p.id)
      OR EXISTS(SELECT 1 FROM private.external_packaging_evidence e WHERE e.piece_id=p.id)THEN p.status ELSE 'cancelled'END,
      is_active=false,updated_at=now()WHERE p.id=ANY(v_piece_ids)AND p.is_active IS DISTINCT FROM false;
   UPDATE public.production_lot_items SET status='cancelled',updated_at=now()WHERE lot_id=ANY(v_lot_ids)AND status NOT IN('completed','cancelled');
   UPDATE public.production_tags SET active=false,updated_at=now()WHERE(lot_id=ANY(v_lot_ids)OR piece_id=ANY(v_piece_ids))AND active IS DISTINCT FROM false;
   DELETE FROM public.production_realtime_counters WHERE lot_id=ANY(v_lot_ids);
   UPDATE private.external_packaging_imports SET state='stopped'WHERE batch_id=p_batch_id AND state='applying';
   -- Recompute once after all audited piece changes, preserving canonical totals.
   PERFORM public.refresh_pcp_batch_progress(p_batch_id);
   DELETE FROM private.pcp_batch_deletion_progress_context_v1
   WHERE txid=txid_current() AND actor_id=v_actor AND batch_id=p_batch_id AND sector_id=v_sector;
  END IF;
  v_result:=jsonb_build_object('success',true,'mode','cancelled_preserving_history','had_production',true,'batch_id',p_batch_id,
   'idempotent',v_idempotent,'cancelled_lots',cardinality(v_lot_ids),'preserved_pieces',cardinality(v_piece_ids),
   'preserved_readings',v_readings,'preserved_collection_events',v_events,'storage_cleanup','[]'::jsonb);
  IF NOT v_idempotent THEN INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
   VALUES(v_actor,'pcp_import.cancelled_preserving_history','promob_import_batches',p_batch_id::text,v_result,true);END IF;
  RETURN v_result;
 END IF;
 -- Persist exact storage object identities before deleting the source metadata.
 INSERT INTO private.pcp_import_deletion_receipts(batch_id,sector_id,actor_id,header_hash,batch_header,outcome)
 VALUES(p_batch_id,v_sector,v_actor,v_header_hash,to_jsonb(v_batch),'{}');
 INSERT INTO private.pcp_import_deletion_objects(batch_id,bucket,path,object_id)
 SELECT DISTINCT p_batch_id,stored.bucket_id,stored.name,stored.id FROM storage.objects stored
 WHERE(stored.bucket_id='pcp-piece-images'AND EXISTS(SELECT 1 FROM public.pcp_piece_images image
  WHERE image.batch_id=p_batch_id AND image.storage_path=stored.name AND stored.owner_id=image.uploaded_by::text))
 OR(stored.bucket_id='productive-backups'AND stored.owner_id IN(v_actor::text,v_batch.imported_by::text)
  AND stored.name IN(v_batch.raw_xml_storage_path,v_batch.original_storage_path,v_batch.raw_json_storage_path,v_batch.manifest_storage_path));
 DELETE FROM public.quality_nonconformities WHERE piece_id=ANY(v_piece_ids)OR lot_id=ANY(v_lot_ids)OR production_order_id=ANY(v_exclusive_orders);
 DELETE FROM public.occurrences WHERE piece_id=ANY(v_piece_ids)OR lot_id=ANY(v_lot_ids)OR production_order_id=ANY(v_exclusive_orders)OR order_id=ANY(v_exclusive_orders);
 -- All productive sources were checked under the parent and piece locks. Only
 -- import notes can remain; operational ledgers/outboxes are never deleted here.
 DELETE FROM public.production_events WHERE event_type='note'AND(piece_id=ANY(v_piece_ids)OR lot_id=ANY(v_lot_ids)OR production_order_id=ANY(v_exclusive_orders));
 DELETE FROM public.production_search_index WHERE entity_id=ANY(v_piece_ids)OR entity_id=ANY(v_lot_ids)OR entity_id=ANY(v_exclusive_orders);
 DELETE FROM public.backup_files WHERE import_batch_id=p_batch_id OR lot_id=ANY(v_lot_ids)OR order_id=ANY(v_exclusive_orders);
 DELETE FROM public.production_tags WHERE piece_id=ANY(v_piece_ids)OR lot_id=ANY(v_lot_ids);
 DELETE FROM public.production_lot_stage_counter_shards WHERE lot_id=ANY(v_lot_ids);
 DELETE FROM public.production_pieces WHERE id=ANY(v_piece_ids);GET DIAGNOSTICS v_deleted_pieces=ROW_COUNT;
 DELETE FROM public.production_lots WHERE id=ANY(v_lot_ids);GET DIAGNOSTICS v_deleted_lots=ROW_COUNT;
 DELETE FROM public.production_orders WHERE id=ANY(v_exclusive_orders);GET DIAGNOSTICS v_deleted_orders=ROW_COUNT;
 DELETE FROM public.promob_import_batches WHERE id=p_batch_id;
 v_result:=jsonb_build_object('success',true,'mode','hard_deleted','had_production',false,'batch_id',p_batch_id,'idempotent',false,
  'deleted_pieces',v_deleted_pieces,'deleted_lots',v_deleted_lots,'deleted_orders',v_deleted_orders,'retained_shared_orders',cardinality(v_order_ids)-cardinality(v_exclusive_orders),
  'batch_header_hash',v_header_hash);
 UPDATE private.pcp_import_deletion_receipts SET outcome=v_result WHERE batch_id=p_batch_id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('bucket',bucket,'path',path)ORDER BY bucket,path),'[]')INTO v_cleanup
 FROM private.pcp_import_deletion_objects WHERE batch_id=p_batch_id;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
 VALUES(v_actor,'pcp_import.hard_deleted','promob_import_batches',p_batch_id::text,v_result||jsonb_build_object('storage_cleanup_count',jsonb_array_length(v_cleanup)),true);
 RETURN v_result||jsonb_build_object('storage_cleanup',v_cleanup);
END;
$function$
;
NOTIFY pgrst,'reload schema';
COMMIT;
