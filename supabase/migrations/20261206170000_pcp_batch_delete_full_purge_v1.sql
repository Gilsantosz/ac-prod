-- Exclusão de importação PCP (Retaguarda) passa a apagar TUDO do banco.
--
-- Antes: se o lote já tinha qualquer produção (bipagem, coleta, apontamento,
-- embalagem...), delete_promob_import_batch só marcava importação, lotes,
-- peças e ordens como 'cancelled' e guardava todo o histórico. O lote
-- continuava no banco e aparecia como "Cancelado".
--
-- Agora (decisão do administrador, 06/12/2026): excluir é excluir. Importação,
-- lotes, peças, ordens exclusivas, etiquetas, leituras, eventos de coleta,
-- apontamentos, outbox de projeção, embalagem, expedição, reposições,
-- retrabalhos, ocorrências e não conformidades ligados ao lote
-- são apagados na mesma transação. Ficam somente:
--   * o recibo privado (private.pcp_import_deletion_receipts) e o
--     system_audit_logs, com quem excluiu, quando e os totais apagados;
--   * ordens de produção compartilhadas com outros lotes (não são deste lote).
-- O contrato de retorno continua 'hard_deleted' (had_production informa se
-- havia produção), então a limpeza de arquivos e o recibo seguem iguais.
--
-- Importações que ficaram 'cancelled' pela regra antiga podem ser excluídas de
-- novo pela tela: agora elas também são apagadas.
--
-- Reversão: supabase/rollbacks/20261206170000_pcp_batch_delete_full_purge_v1.sql
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';
DO $guard$
DECLARE h text:=md5(pg_get_functiondef('public.delete_promob_import_batch(uuid)'::regprocedure));
BEGIN
 -- b4bd...: versão de 20261029010344 (cancelamento preservando histórico).
 -- 507b...: esta versão (reaplicação idempotente).
 IF h NOT IN('b4bd6cdc86adee5b8f769e440909a5dc','507b0a06514db50cf25fbbd354554921') THEN
  RAISE EXCEPTION 'PCP_DELETE_FULL_PURGE_BASELINE_CHANGED: %',h;
 END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.delete_promob_import_batch(p_batch_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path='pg_catalog','public','pg_temp'
SET lock_timeout='3s'
SET statement_timeout='120s'
AS $function$
DECLARE
 v_actor uuid:=auth.uid();v_sector uuid:=private.ws_requested_sector();
 v_batch public.promob_import_batches%ROWTYPE;v_receipt private.pcp_import_deletion_receipts%ROWTYPE;
 v_lot_ids uuid[]:='{}';v_piece_ids uuid[]:='{}';v_order_ids uuid[]:='{}';v_exclusive_orders uuid[]:='{}';
 v_reading_ids uuid[]:='{}';v_event_ids uuid[]:='{}';v_entry_ids uuid[]:='{}';v_outbox_ids uuid[]:='{}';
 v_volume_ids uuid[]:='{}';v_shipment_ids uuid[]:='{}';
 v_has_production boolean;v_deleted_pieces integer;v_deleted_lots integer;v_deleted_orders integer;
 v_cleanup jsonb:='[]';v_result jsonb;v_header_hash text;
BEGIN
 IF p_batch_id IS NULL THEN RAISE EXCEPTION 'ID da importação não pode ser nulo.';END IF;
 IF v_actor IS NULL OR v_sector IS NULL OR NOT private.sector_can_read(v_sector)
 OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=v_actor AND active IS TRUE AND role IN('admin','manager')
  AND coalesce((permissions->>'manage_pcp')::boolean,role='admin')
  AND coalesce((permissions->>'view_pcp')::boolean,role='admin'))
 OR NOT public.has_permission('manage_pcp') OR NOT public.has_permission('view_pcp') THEN
  RAISE EXCEPTION 'Somente administradores ou gestores autorizados no PCP e no setor podem excluir importações.' USING errcode='42501';
 END IF;
 -- Mesmo mutex da conciliação externa; toda a exclusão é uma única transação.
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
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE batch_id=p_batch_id AND state='applying')THEN
  RAISE EXCEPTION 'Há conciliação por CSV em andamento para esta importação. Aguarde a conclusão e tente de novo.';END IF;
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
 IF EXISTS(SELECT 1 FROM public.production_pieces WHERE original_piece_id=ANY(v_piece_ids)AND NOT(id=ANY(v_piece_ids)))THEN
  RAISE EXCEPTION 'Uma peça de reposição de outra importação aponta para este lote. Exclua ou ajuste a reposição antes.';END IF;
 PERFORM 1 FROM public.production_lots WHERE id=ANY(v_lot_ids)ORDER BY id FOR UPDATE;
 -- Mesma ordem de bloqueio da coleta/CSV: pais antes das peças.
 PERFORM 1 FROM public.production_orders WHERE id=ANY(v_order_ids)ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public.production_pieces WHERE id=ANY(v_piece_ids)ORDER BY id FOR UPDATE;
 SELECT coalesce(array_agg(o.id),'{}')INTO v_exclusive_orders FROM public.production_orders o WHERE o.id=ANY(v_order_ids)
  AND NOT EXISTS(SELECT 1 FROM public.production_lots l WHERE(l.order_id=o.id OR l.production_order_id=o.id)AND NOT(l.id=ANY(v_lot_ids)))
  AND NOT EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.production_order_id=o.id AND NOT(p.id=ANY(v_piece_ids)))
  AND NOT EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id<>p_batch_id AND b.generated_op_id=o.id);

 -- Fatos produtivos deste lote (mesmo recorte do reset escopado do PCP).
 SELECT coalesce(array_agg(r.id ORDER BY r.id),'{}')INTO v_reading_ids FROM public.production_stage_readings r
 WHERE r.piece_id=ANY(v_piece_ids)OR r.lot_id=ANY(v_lot_ids)OR r.production_order_id=ANY(v_exclusive_orders)
  OR r.item_id IN(SELECT id FROM public.production_lot_items WHERE lot_id=ANY(v_lot_ids))
  OR r.order_item_id IN(SELECT id FROM public.production_order_items WHERE lot_id=ANY(v_lot_ids))
  OR r.tag_id IN(SELECT id FROM public.production_tags WHERE piece_id=ANY(v_piece_ids)OR lot_id=ANY(v_lot_ids));
 SELECT coalesce(array_agg(e.id ORDER BY e.id),'{}')INTO v_event_ids FROM public.production_collection_events e
 WHERE e.pcp_import_batch_id=p_batch_id OR e.piece_id=ANY(v_piece_ids)OR e.lot_id=ANY(v_lot_ids)OR e.production_order_id=ANY(v_exclusive_orders)
  OR e.reading_id=ANY(v_reading_ids)
  OR e.order_item_id IN(SELECT id FROM public.production_order_items WHERE lot_id=ANY(v_lot_ids));
 SELECT coalesce(array_agg(DISTINCT q.id),'{}')INTO v_entry_ids FROM(
  SELECT id FROM public.production_entries WHERE pcp_import_batch_id=p_batch_id OR lot_id=ANY(v_lot_ids)
   OR production_order_id=ANY(v_exclusive_orders)OR order_id=ANY(v_exclusive_orders)
   OR order_item_id IN(SELECT id FROM public.production_order_items WHERE lot_id=ANY(v_lot_ids))
  UNION SELECT production_entry_id FROM public.production_stage_readings WHERE id=ANY(v_reading_ids)
  UNION SELECT production_entry_id FROM public.production_collection_events WHERE id=ANY(v_event_ids)
  UNION SELECT production_entry_id FROM public.manual_production_records WHERE pcp_import_batch_id=p_batch_id)q WHERE q.id IS NOT NULL;
 SELECT coalesce(array_agg(o.id ORDER BY o.id),'{}')INTO v_outbox_ids FROM public.collection_projection_outbox o
 WHERE o.piece_id=ANY(v_piece_ids)OR o.lot_id=ANY(v_lot_ids)OR o.reading_id=ANY(v_reading_ids);
 -- Uma coleta recém-feita ainda sendo projetada nos contadores: esperar evita
 -- que o projetor aplique depois um evento cujo lote já não existe.
 IF EXISTS(SELECT 1 FROM public.collection_projection_outbox WHERE id=ANY(v_outbox_ids)
   AND projected_at IS NULL AND dead_lettered_at IS NULL AND created_at>now()-interval '10 minutes')THEN
  RAISE EXCEPTION 'Há bipagens deste lote ainda sendo processadas. Aguarde alguns segundos e tente excluir de novo.';END IF;
 SELECT coalesce(array_agg(v.id ORDER BY v.id),'{}')INTO v_volume_ids FROM public.packing_volumes v
 WHERE v.lot_id=ANY(v_lot_ids)OR v.production_order_id=ANY(v_exclusive_orders);
 -- Volume com peça de outro lote (capa de cliente compartilhada): apagar o
 -- volume levaria embora a embalagem do outro lote.
 IF EXISTS(SELECT 1 FROM public.packing_volume_items WHERE volume_id=ANY(v_volume_ids)AND piece_id IS NOT NULL AND NOT(piece_id=ANY(v_piece_ids)))
 OR EXISTS(SELECT 1 FROM public.production_pieces WHERE volume_id=ANY(v_volume_ids)AND NOT(id=ANY(v_piece_ids)))THEN
  RAISE EXCEPTION 'Há volume de embalagem compartilhado com peças de outro lote. Retire essas peças do volume antes de excluir.';END IF;
 -- O arquivo do arquivamento fica no Storage e só é achado (retenção, bloqueio
 -- legal) pelo manifesto: não apagar o manifesto deixando o arquivo órfão.
 IF EXISTS(SELECT 1 FROM public.production_archive_manifests WHERE lot_id=ANY(v_lot_ids))
 OR EXISTS(SELECT 1 FROM public.production_archive_jobs WHERE lot_id=ANY(v_lot_ids))THEN
  RAISE EXCEPTION 'Este lote tem arquivamento de produção. Remova o arquivamento antes de excluir a importação.';END IF;
 SELECT coalesce(array_agg(s.id ORDER BY s.id),'{}')INTO v_shipment_ids FROM public.shipments s
 WHERE(s.lot_id=ANY(v_lot_ids)OR s.order_id=ANY(v_exclusive_orders))
  AND NOT EXISTS(SELECT 1 FROM public.shipment_items i WHERE i.shipment_id=s.id
   AND((i.piece_id IS NOT NULL AND NOT(i.piece_id=ANY(v_piece_ids)))OR(i.volume_id IS NOT NULL AND NOT(i.volume_id=ANY(v_volume_ids)))));
 v_has_production:=cardinality(v_reading_ids)>0 OR cardinality(v_event_ids)>0 OR cardinality(v_entry_ids)>0 OR cardinality(v_outbox_ids)>0
  OR EXISTS(SELECT 1 FROM public.production_events e WHERE e.event_type IS DISTINCT FROM 'note'AND(e.piece_id=ANY(v_piece_ids)OR e.lot_id=ANY(v_lot_ids)OR e.production_order_id=ANY(v_exclusive_orders)))
  OR EXISTS(SELECT 1 FROM public.manual_production_records WHERE pcp_import_batch_id=p_batch_id)
  OR EXISTS(SELECT 1 FROM private.external_packaging_evidence WHERE piece_id=ANY(v_piece_ids))
  OR EXISTS(SELECT 1 FROM public.packing_volume_items WHERE piece_id=ANY(v_piece_ids))
  OR EXISTS(SELECT 1 FROM public.shipment_items WHERE piece_id=ANY(v_piece_ids))
  OR EXISTS(SELECT 1 FROM public.rastreabilidade_pecas WHERE ordem_producao_id=ANY(v_exclusive_orders))
  OR EXISTS(SELECT 1 FROM public.production_pieces WHERE id=ANY(v_piece_ids)AND(cardinality(completed_steps)>0 OR packaging_status='packed'OR status IN('completed','shipped')));

 -- Recibo com a identidade exata dos arquivos antes de apagar os metadados.
 INSERT INTO private.pcp_import_deletion_receipts(batch_id,sector_id,actor_id,header_hash,batch_header,outcome)
 VALUES(p_batch_id,v_sector,v_actor,v_header_hash,to_jsonb(v_batch),'{}');
 INSERT INTO private.pcp_import_deletion_objects(batch_id,bucket,path,object_id)
 SELECT DISTINCT p_batch_id,stored.bucket_id,stored.name,stored.id FROM storage.objects stored
 WHERE(stored.bucket_id='pcp-piece-images'AND EXISTS(SELECT 1 FROM public.pcp_piece_images image
  WHERE image.batch_id=p_batch_id AND image.storage_path=stored.name AND stored.owner_id=image.uploaded_by::text))
 OR(stored.bucket_id='productive-backups'AND stored.owner_id IN(v_actor::text,v_batch.imported_by::text)
  AND stored.name IN(v_batch.raw_xml_storage_path,v_batch.original_storage_path,v_batch.raw_json_storage_path,v_batch.manifest_storage_path));

 -- Projeções (FKs RESTRICT) primeiro.
 DELETE FROM public.collection_projection_applied WHERE outbox_id=ANY(v_outbox_ids);
 DELETE FROM public.collection_projection_outbox WHERE id=ANY(v_outbox_ids);
 -- Qualidade, reposição e retrabalho.
 DELETE FROM public.quality_nonconformities WHERE piece_id=ANY(v_piece_ids)OR lot_id=ANY(v_lot_ids)OR production_order_id=ANY(v_exclusive_orders);
 DELETE FROM public.occurrences WHERE piece_id=ANY(v_piece_ids)OR lot_id=ANY(v_lot_ids)OR production_order_id=ANY(v_exclusive_orders)OR order_id=ANY(v_exclusive_orders)
  OR stage_reading_id=ANY(v_reading_ids)OR collection_event_id=ANY(v_event_ids);
 DELETE FROM public.replacement_orders WHERE original_piece_id=ANY(v_piece_ids)OR replacement_piece_id=ANY(v_piece_ids)OR lot_id=ANY(v_lot_ids)OR production_order_id=ANY(v_exclusive_orders);
 DELETE FROM public.rework_orders WHERE original_piece_id=ANY(v_piece_ids)OR replacement_piece_id=ANY(v_piece_ids);
 -- Coletas, leituras e apontamentos.
 DELETE FROM public.manual_production_records WHERE pcp_import_batch_id=p_batch_id OR production_entry_id=ANY(v_entry_ids);
 DELETE FROM public.production_collection_events WHERE id=ANY(v_event_ids);
 DELETE FROM public.production_events WHERE piece_id=ANY(v_piece_ids)OR lot_id=ANY(v_lot_ids)OR production_order_id=ANY(v_exclusive_orders)OR legacy_stage_reading_id=ANY(v_reading_ids);
 DELETE FROM public.production_stage_readings WHERE id=ANY(v_reading_ids);
 DELETE FROM private.manual_daily_report_entries WHERE entry_id=ANY(v_entry_ids);
 DELETE FROM public.production_entries WHERE id=ANY(v_entry_ids);
 DELETE FROM private.external_packaging_evidence WHERE piece_id=ANY(v_piece_ids);
 -- Embalagem e expedição.
 DELETE FROM public.packing_scans WHERE piece_id=ANY(v_piece_ids)OR volume_id=ANY(v_volume_ids);
 DELETE FROM public.shipment_scans WHERE piece_id=ANY(v_piece_ids)OR volume_id=ANY(v_volume_ids)OR shipment_id=ANY(v_shipment_ids);
 DELETE FROM public.shipment_exceptions WHERE piece_id=ANY(v_piece_ids)OR volume_id=ANY(v_volume_ids)OR shipment_id=ANY(v_shipment_ids);
 DELETE FROM public.shipment_items WHERE piece_id=ANY(v_piece_ids)OR volume_id=ANY(v_volume_ids)OR shipment_id=ANY(v_shipment_ids);
 DELETE FROM public.customer_cover_events WHERE piece_id=ANY(v_piece_ids)OR lot_id=ANY(v_lot_ids)OR volume_id=ANY(v_volume_ids)OR shipment_id=ANY(v_shipment_ids);
 DELETE FROM public.packing_volume_items WHERE piece_id=ANY(v_piece_ids)OR volume_id=ANY(v_volume_ids);
 UPDATE public.production_pieces SET volume_id=NULL WHERE volume_id=ANY(v_volume_ids)AND NOT(id=ANY(v_piece_ids));
 DELETE FROM public.shipments WHERE id=ANY(v_shipment_ids);
 DELETE FROM public.packing_volumes WHERE id=ANY(v_volume_ids);
 DELETE FROM public.packages WHERE lot_id=ANY(v_lot_ids)OR order_id=ANY(v_exclusive_orders);
 DELETE FROM public.rastreabilidade_pecas WHERE ordem_producao_id=ANY(v_exclusive_orders);
 -- Cadastro do lote.
 DELETE FROM public.production_search_index WHERE entity_id=ANY(v_piece_ids)OR entity_id=ANY(v_lot_ids)OR entity_id=ANY(v_exclusive_orders);
 DELETE FROM public.backup_files WHERE import_batch_id=p_batch_id OR lot_id=ANY(v_lot_ids)OR order_id=ANY(v_exclusive_orders);
 DELETE FROM public.production_order_items WHERE lot_id=ANY(v_lot_ids);
 DELETE FROM public.production_tags WHERE piece_id=ANY(v_piece_ids)OR lot_id=ANY(v_lot_ids);
 DELETE FROM public.production_lot_stage_counter_shards WHERE lot_id=ANY(v_lot_ids);
 DELETE FROM public.production_realtime_counters WHERE lot_id=ANY(v_lot_ids);
 DELETE FROM public.production_pieces WHERE id=ANY(v_piece_ids);GET DIAGNOSTICS v_deleted_pieces=ROW_COUNT;
 DELETE FROM public.production_lots WHERE id=ANY(v_lot_ids);GET DIAGNOSTICS v_deleted_lots=ROW_COUNT;
 DELETE FROM public.production_orders WHERE id=ANY(v_exclusive_orders);GET DIAGNOSTICS v_deleted_orders=ROW_COUNT;
 DELETE FROM public.promob_import_batches WHERE id=p_batch_id;
 IF EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=p_batch_id)
 OR EXISTS(SELECT 1 FROM public.production_lots WHERE id=ANY(v_lot_ids))
 OR EXISTS(SELECT 1 FROM public.production_pieces WHERE id=ANY(v_piece_ids))THEN
  RAISE EXCEPTION 'A exclusão não foi concluída. Nenhum dado foi alterado.';END IF;
 v_result:=jsonb_build_object('success',true,'mode','hard_deleted','had_production',v_has_production,'batch_id',p_batch_id,'idempotent',false,
  'deleted_pieces',v_deleted_pieces,'deleted_lots',v_deleted_lots,'deleted_orders',v_deleted_orders,'retained_shared_orders',cardinality(v_order_ids)-cardinality(v_exclusive_orders),
  'deleted_readings',cardinality(v_reading_ids),'deleted_collection_events',cardinality(v_event_ids),'deleted_entries',cardinality(v_entry_ids),
  'deleted_volumes',cardinality(v_volume_ids),'deleted_shipments',cardinality(v_shipment_ids),
  'batch_header_hash',v_header_hash);
 UPDATE private.pcp_import_deletion_receipts SET outcome=v_result WHERE batch_id=p_batch_id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('bucket',bucket,'path',path)ORDER BY bucket,path),'[]')INTO v_cleanup
 FROM private.pcp_import_deletion_objects WHERE batch_id=p_batch_id;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
 VALUES(v_actor,'pcp_import.hard_deleted','promob_import_batches',p_batch_id::text,v_result||jsonb_build_object('storage_cleanup_count',jsonb_array_length(v_cleanup)),true);
 RETURN v_result||jsonb_build_object('storage_cleanup',v_cleanup);
END;
$function$;
REVOKE ALL ON FUNCTION public.delete_promob_import_batch(uuid)FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.delete_promob_import_batch(uuid)TO authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
