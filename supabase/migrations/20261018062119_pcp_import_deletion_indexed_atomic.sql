BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';
DO $guard$
DECLARE retained record;
BEGIN
 IF md5(pg_get_functiondef('public.delete_promob_import_batch(uuid)'::regprocedure)) IS DISTINCT FROM 'b494c624962c10bf192b9c7558c1ac7b'
 OR NOT coalesce((SELECT pg_get_userbyid(proowner)='postgres' AND prosecdef AND provolatile='v' AND proacl::text='{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}' AND proconfig=ARRAY['search_path=public']::text[] FROM pg_proc WHERE oid='public.delete_promob_import_batch(uuid)'::regprocedure),false)
 THEN RAISE EXCEPTION 'PCP_DELETE_BASELINE_CHANGED';END IF;
 IF to_regclass('private.pcp_import_deletion_receipts')IS NOT NULL AND obj_description(to_regclass('private.pcp_import_deletion_receipts'),'pg_class')IS DISTINCT FROM 'LeoFlow PCP deletion receipt v1; retained audit without a parent batch FK' THEN RAISE EXCEPTION 'PCP_DELETE_RECEIPT_SCHEMA_CHANGED';END IF;
 IF to_regclass('private.pcp_import_deletion_objects')IS NOT NULL AND obj_description(to_regclass('private.pcp_import_deletion_objects'),'pg_class')IS DISTINCT FROM 'LeoFlow PCP deletion storage identities v1; exact objects after committed hard deletion' THEN RAISE EXCEPTION 'PCP_DELETE_OBJECT_SCHEMA_CHANGED';END IF;
 IF to_regprocedure('private.can_cleanup_deleted_pcp_object(text,text,uuid)')IS NOT NULL
 AND(md5(pg_get_functiondef(to_regprocedure('private.can_cleanup_deleted_pcp_object(text,text,uuid)'))) IS DISTINCT FROM 'baee0af422d163b7985a74c0831b18f1'
 OR(SELECT pg_get_userbyid(proowner)FROM pg_proc WHERE oid=to_regprocedure('private.can_cleanup_deleted_pcp_object(text,text,uuid)'))IS DISTINCT FROM 'postgres')
 THEN RAISE EXCEPTION 'PCP_DELETE_CLEANUP_SOURCE_CHANGED';END IF;
 FOR retained IN SELECT * FROM(VALUES
  ('private.resume_deleted_pcp_cleanup_v1(uuid)','290f141c79f144c92738a9ade0a91ae1'),
  ('public.resume_deleted_pcp_cleanup_v1(uuid)','e0d64875e84578bdf0edce1c8e55084e')
 )expected(signature,body_hash)LOOP
  IF to_regprocedure(retained.signature)IS NOT NULL AND NOT coalesce((
   SELECT md5(pg_get_functiondef(p.oid))=retained.body_hash AND pg_get_userbyid(p.proowner)='postgres'
   FROM pg_proc p WHERE p.oid=to_regprocedure(retained.signature)),false)
  THEN RAISE EXCEPTION 'PCP_DELETE_RESUME_SOURCE_CHANGED';END IF;
 END LOOP;
END $guard$;
CREATE TABLE IF NOT EXISTS private.pcp_import_deletion_receipts(
 batch_id uuid PRIMARY KEY,sector_id uuid NOT NULL,actor_id uuid NOT NULL,header_hash text NOT NULL,
 batch_header jsonb NOT NULL,outcome jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
COMMENT ON TABLE private.pcp_import_deletion_receipts IS 'LeoFlow PCP deletion receipt v1; retained audit without a parent batch FK';
CREATE TABLE IF NOT EXISTS private.pcp_import_deletion_objects(
 batch_id uuid NOT NULL REFERENCES private.pcp_import_deletion_receipts(batch_id)ON DELETE RESTRICT,
 bucket text NOT NULL CHECK(bucket IN('pcp-piece-images','productive-backups')),
 path text NOT NULL,object_id uuid NOT NULL,PRIMARY KEY(batch_id,bucket,path));
COMMENT ON TABLE private.pcp_import_deletion_objects IS 'LeoFlow PCP deletion storage identities v1; exact objects after committed hard deletion';
CREATE INDEX IF NOT EXISTS pcp_import_deletion_object_identity ON private.pcp_import_deletion_objects(bucket,path,object_id);
ALTER TABLE private.pcp_import_deletion_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.pcp_import_deletion_objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.pcp_import_deletion_receipts,private.pcp_import_deletion_objects FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX IF NOT EXISTS idx_pcp_delete_tags_piece ON public.production_tags(piece_id)WHERE piece_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pcp_delete_tags_lot ON public.production_tags(lot_id)WHERE lot_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pcp_delete_piece_original ON public.production_pieces(original_piece_id)WHERE original_piece_id IS NOT NULL;

CREATE OR REPLACE FUNCTION private.can_cleanup_deleted_pcp_object(p_bucket text,p_path text,p_object_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='pg_catalog'
AS $function$
 SELECT auth.uid() IS NOT NULL AND public.has_permission('manage_pcp') AND public.has_permission('view_pcp')
 AND EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid()AND active IS TRUE AND role IN('admin','manager')
  AND coalesce((permissions->>'manage_pcp')::boolean,role='admin')
  AND coalesce((permissions->>'view_pcp')::boolean,role='admin'))
 AND EXISTS(
  SELECT 1 FROM private.pcp_import_deletion_objects object
  JOIN private.pcp_import_deletion_receipts receipt ON receipt.batch_id=object.batch_id
  WHERE object.bucket=p_bucket AND object.path=p_path AND object.object_id=p_object_id
    AND receipt.actor_id=auth.uid()AND private.sector_can_read(receipt.sector_id)
    AND private.ws_requested_sector()=receipt.sector_id
    AND receipt.outcome->>'success'='true'AND receipt.outcome->>'mode'='hard_deleted'
    AND receipt.outcome->>'batch_header_hash'=receipt.header_hash
    AND md5(receipt.batch_header::text)=receipt.header_hash
    AND receipt.batch_header->>'id'=receipt.batch_id::text
    AND NOT EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=receipt.batch_id)
    AND NOT EXISTS(SELECT 1 FROM public.pcp_piece_images WHERE storage_path=p_path)
    AND NOT EXISTS(SELECT 1 FROM public.promob_import_batches other
      WHERE p_path IN(other.raw_xml_storage_path,other.original_storage_path,other.raw_json_storage_path,other.manifest_storage_path))
 );
$function$;
REVOKE ALL ON FUNCTION private.can_cleanup_deleted_pcp_object(text,text,uuid)FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.can_cleanup_deleted_pcp_object(text,text,uuid)TO authenticated;
CREATE POLICY pcp_deleted_receipt_read ON storage.objects FOR SELECT TO authenticated
USING(private.can_cleanup_deleted_pcp_object(bucket_id,name,id));
CREATE POLICY pcp_deleted_receipt_cleanup ON storage.objects FOR DELETE TO authenticated
USING(private.can_cleanup_deleted_pcp_object(bucket_id,name,id));

CREATE OR REPLACE FUNCTION public.delete_promob_import_batch(p_batch_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path='pg_catalog','public','pg_temp'
SET lock_timeout='3s'
SET statement_timeout='60s'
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
 PERFORM 1 FROM public.production_pieces WHERE id=ANY(v_piece_ids)ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public.production_orders WHERE id=ANY(v_order_ids)ORDER BY id FOR UPDATE;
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
$function$;

-- A locally retained cleanup ID is never an instruction to delete a live batch.
-- This endpoint can only resume objects recorded by a committed deletion.
CREATE OR REPLACE FUNCTION private.resume_deleted_pcp_cleanup_v1(p_batch_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path='pg_catalog' SET lock_timeout='3s'
AS $resume$
DECLARE actor uuid:=auth.uid();selected uuid:=private.ws_requested_sector();
 receipt private.pcp_import_deletion_receipts%ROWTYPE;cleanup jsonb;
BEGIN
 IF actor IS NULL OR auth.role()IS DISTINCT FROM 'authenticated' OR selected IS NULL
 OR NOT coalesce(private.sector_can_read(selected),false)
 OR NOT public.has_permission('manage_pcp') OR NOT public.has_permission('view_pcp')
 OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=actor AND p.active IS TRUE AND p.role IN('admin','manager')
  AND coalesce((p.permissions->>'manage_pcp')::boolean,p.role='admin')
  AND coalesce((p.permissions->>'view_pcp')::boolean,p.role='admin'))
 THEN RAISE EXCEPTION 'Sem autorização para retomar a limpeza desta importação.' USING errcode='42501';END IF;
 IF p_batch_id IS NULL THEN RAISE EXCEPTION 'Recibo de exclusão indisponível.' USING errcode='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('external_packaging/'||p_batch_id::text,0));
 IF EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=p_batch_id)THEN
  RAISE EXCEPTION 'A importação ainda existe; a retomada de arquivos não exclui lotes.' USING errcode='42501';END IF;
 SELECT * INTO receipt FROM private.pcp_import_deletion_receipts WHERE batch_id=p_batch_id FOR UPDATE;
 IF NOT FOUND OR receipt.actor_id IS DISTINCT FROM actor OR receipt.sector_id IS DISTINCT FROM selected
 OR receipt.outcome->>'success'IS DISTINCT FROM 'true' OR receipt.outcome->>'mode'IS DISTINCT FROM 'hard_deleted'
 OR receipt.outcome->>'batch_header_hash'IS DISTINCT FROM receipt.header_hash
 OR md5(receipt.batch_header::text)IS DISTINCT FROM receipt.header_hash
 OR receipt.batch_header->>'id'IS DISTINCT FROM p_batch_id::text
 THEN RAISE EXCEPTION 'Recibo de exclusão indisponível neste acesso.' USING errcode='42501';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('bucket',object.bucket,'path',object.path)ORDER BY object.bucket,object.path),'[]')
 INTO cleanup FROM private.pcp_import_deletion_objects object JOIN storage.objects stored
  ON stored.id=object.object_id AND stored.bucket_id=object.bucket AND stored.name=object.path
 WHERE object.batch_id=p_batch_id AND private.can_cleanup_deleted_pcp_object(object.bucket,object.path,object.object_id);
 RETURN receipt.outcome||jsonb_build_object('idempotent',true,'storage_cleanup',cleanup);
END;
$resume$;
REVOKE ALL ON FUNCTION private.resume_deleted_pcp_cleanup_v1(uuid)FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.resume_deleted_pcp_cleanup_v1(uuid)TO authenticated;
CREATE OR REPLACE FUNCTION public.resume_deleted_pcp_cleanup_v1(p_batch_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='pg_catalog'
AS $wrapper$ SELECT private.resume_deleted_pcp_cleanup_v1(p_batch_id) $wrapper$;
REVOKE ALL ON FUNCTION public.resume_deleted_pcp_cleanup_v1(uuid)FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.resume_deleted_pcp_cleanup_v1(uuid)TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
