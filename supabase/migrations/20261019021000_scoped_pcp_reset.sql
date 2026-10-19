BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';
DO $$BEGIN
 IF md5(pg_get_functiondef('public.reset_production_data()'::regprocedure)) IS DISTINCT FROM '930b10de0683848696a87a3346ffcce3' THEN RAISE EXCEPTION 'SCOPED_RESET_BASELINE_CHANGED'; END IF;
END $$;
-- A reset is a separate, explicit administrative operation. Import-history
-- deletion continues to preserve started production under its existing contract.
CREATE TABLE private.pcp_reset_receipts(
 id uuid PRIMARY KEY, actor_id uuid NOT NULL, sector_id uuid NOT NULL,
 batch_ids uuid[] NOT NULL, fingerprint text NOT NULL, outcome jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE private.pcp_reset_objects(
 receipt_id uuid NOT NULL REFERENCES private.pcp_reset_receipts(id) ON DELETE RESTRICT,
 bucket text NOT NULL CHECK(bucket IN('productive-backups','pcp-piece-images')),
 path text NOT NULL, object_id uuid NOT NULL, PRIMARY KEY(receipt_id,bucket,path));
CREATE INDEX pcp_reset_object_identity ON private.pcp_reset_objects(bucket,path,object_id);
ALTER TABLE private.pcp_reset_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.pcp_reset_objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.pcp_reset_receipts,private.pcp_reset_objects FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.pcp_reset_authorized() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='pg_catalog' AS $$
 SELECT auth.uid() IS NOT NULL AND auth.role()='authenticated'
 AND private.ws_requested_sector() IS NOT NULL
 AND coalesce(private.sector_can_read(private.ws_requested_sector()),false)
 AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE AND p.role='admin'
   AND coalesce((p.permissions->>'view_backups')::boolean,true)
   AND coalesce((p.permissions->>'manage_backups')::boolean,true)
   AND coalesce((p.permissions->>'view_pcp')::boolean,true)
   AND coalesce((p.permissions->>'manage_pcp')::boolean,true));
$$;
REVOKE ALL ON FUNCTION private.pcp_reset_authorized() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.pcp_reset_plan(p_batch_ids uuid[],p_lock boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog' SET lock_timeout='3s' AS $$
DECLARE
 selected uuid:=private.ws_requested_sector(); v_batches uuid[]; v_lots uuid[]; v_pieces uuid[]; v_orders uuid[]; v_exclusive_orders uuid[];
 v_readings uuid[]; v_entries uuid[]; v_events uuid[]; v_volumes uuid[]; v_shipments uuid[]; v_covers uuid[];
 result jsonb; counts jsonb; headers jsonb; fingerprint text; blockers text[]:='{}'; key uuid;
BEGIN
 IF NOT coalesce(private.pcp_reset_authorized(),false) THEN RAISE EXCEPTION 'Administrador ativo com acesso ao PCP e backups deste setor é obrigatório.' USING errcode='42501'; END IF;
 IF p_batch_ids IS NULL OR cardinality(p_batch_ids) NOT BETWEEN 1 AND 20
 OR EXISTS(SELECT 1 FROM unnest(p_batch_ids) x WHERE x IS NULL)
 OR (SELECT count(DISTINCT x) FROM unnest(p_batch_ids) x)<>cardinality(p_batch_ids)
 THEN RAISE EXCEPTION 'Selecione de 1 a 20 lotes distintos.' USING errcode='22023'; END IF;
 SELECT array_agg(x ORDER BY x) INTO v_batches FROM unnest(p_batch_ids) x;
 IF p_lock THEN
  FOREACH key IN ARRAY v_batches LOOP PERFORM pg_advisory_xact_lock(hashtextextended('external_packaging/'||key::text,0)); END LOOP;
  PERFORM id FROM public.promob_import_batches WHERE id=ANY(v_batches) ORDER BY id FOR UPDATE;
 END IF;
 IF (SELECT count(*) FROM public.promob_import_batches b WHERE b.id=ANY(v_batches)
  AND private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b)))<>cardinality(v_batches)
 THEN RAISE EXCEPTION 'Um dos lotes está indisponível neste setor. Atualize a seleção.' USING errcode='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=ANY(v_batches) AND status NOT IN('processed','duplicated','cancelled','error','failed_validation'))
 THEN blockers:=array_append(blockers,'Há importação em andamento. Aguarde a conclusão.'); END IF;
 SELECT coalesce(array_agg(l.id ORDER BY l.id),'{}') INTO v_lots FROM public.production_lots l
 WHERE l.pcp_import_batch_id=ANY(v_batches) OR(l.pcp_import_batch_id IS NULL AND EXISTS(
  SELECT 1 FROM public.promob_import_batches b WHERE b.id=ANY(v_batches) AND b.generated_op_id IN(l.production_order_id,l.order_id)));
 SELECT coalesce(array_agg(p.id ORDER BY p.id),'{}') INTO v_pieces FROM public.production_pieces p
 WHERE p.pcp_import_batch_id=ANY(v_batches) OR p.lot_id=ANY(v_lots)
 OR(p.pcp_import_batch_id IS NULL AND p.lot_id IS NULL AND EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id=ANY(v_batches) AND b.generated_op_id=p.production_order_id));
 IF EXISTS(SELECT 1 FROM public.production_pieces WHERE original_piece_id=ANY(v_pieces) AND NOT(id=ANY(v_pieces)))
 THEN blockers:=array_append(blockers,'Uma reposição está vinculada a outro lote. Inclua o lote relacionado na seleção.'); END IF;
 SELECT coalesce(array_agg(DISTINCT id ORDER BY id),'{}') INTO v_orders FROM(
  SELECT generated_op_id id FROM public.promob_import_batches WHERE id=ANY(v_batches)
  UNION SELECT production_order_id FROM public.production_lots WHERE id=ANY(v_lots)
  UNION SELECT order_id FROM public.production_lots WHERE id=ANY(v_lots)
  UNION SELECT production_order_id FROM public.production_pieces WHERE id=ANY(v_pieces)) q WHERE id IS NOT NULL;
 IF EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=ANY(v_lots) AND NOT private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l)))
 OR EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.id=ANY(v_pieces) AND(NOT private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(p)) OR(p.pcp_import_batch_id IS NOT NULL AND NOT(p.pcp_import_batch_id=ANY(v_batches)))))
 OR EXISTS(SELECT 1 FROM public.production_orders o WHERE o.id=ANY(v_orders) AND NOT private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o)))
 THEN RAISE EXCEPTION 'Vínculo de setor ou lote inconsistente. Nenhum registro foi excluído.' USING errcode='42501'; END IF;
 IF p_lock THEN
  PERFORM id FROM public.production_orders WHERE id=ANY(v_orders) ORDER BY id FOR UPDATE;
  PERFORM id FROM public.production_lots WHERE id=ANY(v_lots) ORDER BY id FOR UPDATE;
  PERFORM id FROM public.production_pieces WHERE id=ANY(v_pieces) ORDER BY id FOR UPDATE;
 END IF;
 SELECT coalesce(array_agg(o ORDER BY o),'{}') INTO v_exclusive_orders FROM unnest(v_orders) o
 WHERE NOT EXISTS(SELECT 1 FROM public.production_lots l WHERE o IN(l.order_id,l.production_order_id) AND NOT(l.id=ANY(v_lots)))
 AND NOT EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.production_order_id=o AND NOT(p.id=ANY(v_pieces)))
 AND NOT EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.generated_op_id=o AND NOT(b.id=ANY(v_batches)));
 SELECT coalesce(array_agg(id ORDER BY id),'{}') INTO v_readings FROM public.production_stage_readings
 WHERE piece_id=ANY(v_pieces) OR lot_id=ANY(v_lots) OR production_order_id=ANY(v_exclusive_orders)
 OR item_id IN(SELECT id FROM public.production_lot_items WHERE lot_id=ANY(v_lots))
 OR order_item_id IN(SELECT id FROM public.production_order_items WHERE lot_id=ANY(v_lots))
 OR tag_id IN(SELECT id FROM public.production_tags WHERE piece_id=ANY(v_pieces) OR lot_id=ANY(v_lots));
 SELECT coalesce(array_agg(id ORDER BY id),'{}') INTO v_events FROM public.production_collection_events
 WHERE piece_id=ANY(v_pieces) OR lot_id=ANY(v_lots) OR pcp_import_batch_id=ANY(v_batches) OR production_order_id=ANY(v_exclusive_orders)
 OR order_item_id IN(SELECT id FROM public.production_order_items WHERE lot_id=ANY(v_lots));
 SELECT coalesce(array_agg(DISTINCT id ORDER BY id),'{}') INTO v_entries FROM(
  SELECT id FROM public.production_entries WHERE lot_id=ANY(v_lots) OR pcp_import_batch_id=ANY(v_batches) OR production_order_id=ANY(v_exclusive_orders) OR order_id=ANY(v_exclusive_orders)
  OR lot_item_id IN(SELECT id FROM public.lot_items WHERE lot_id=ANY(v_lots))
  OR order_item_id IN(SELECT id FROM public.production_order_items WHERE lot_id=ANY(v_lots))
  UNION SELECT production_entry_id FROM public.production_stage_readings WHERE id=ANY(v_readings)
  UNION SELECT production_entry_id FROM public.production_collection_events WHERE id=ANY(v_events)
  UNION SELECT production_entry_id FROM public.manual_production_records WHERE pcp_import_batch_id=ANY(v_batches)) q WHERE id IS NOT NULL;
 IF EXISTS(SELECT 1 FROM public.production_entries WHERE id=ANY(v_entries) AND lot_id IS NOT NULL AND NOT(lot_id=ANY(v_lots)))
 OR EXISTS(SELECT 1 FROM public.production_stage_readings WHERE id=ANY(v_readings) AND lot_id IS NOT NULL AND NOT(lot_id=ANY(v_lots)))
 OR EXISTS(SELECT 1 FROM public.production_collection_events WHERE id=ANY(v_events) AND lot_id IS NOT NULL AND NOT(lot_id=ANY(v_lots)))
 THEN blockers:=array_append(blockers,'Há apontamentos compartilhados com um lote não selecionado.'); END IF;
 SELECT coalesce(array_agg(id ORDER BY id),'{}') INTO v_volumes FROM public.packing_volumes WHERE lot_id=ANY(v_lots) OR production_order_id=ANY(v_exclusive_orders);
 SELECT coalesce(array_agg(id ORDER BY id),'{}') INTO v_shipments FROM public.shipments WHERE lot_id=ANY(v_lots) OR order_id=ANY(v_exclusive_orders);
 SELECT coalesce(array_agg(id ORDER BY id),'{}') INTO v_covers FROM public.customer_covers WHERE pcp_import_batch_id=ANY(v_batches);
 IF EXISTS(SELECT 1 FROM public.packing_volume_items WHERE volume_id=ANY(v_volumes) AND piece_id IS NOT NULL AND NOT(piece_id=ANY(v_pieces)))
 OR EXISTS(SELECT 1 FROM public.production_pieces WHERE volume_id=ANY(v_volumes) AND NOT(id=ANY(v_pieces)))
 OR EXISTS(SELECT 1 FROM public.shipment_items WHERE shipment_id=ANY(v_shipments) AND((piece_id IS NOT NULL AND NOT(piece_id=ANY(v_pieces)))OR(volume_id IS NOT NULL AND NOT(volume_id=ANY(v_volumes)))))
 OR EXISTS(SELECT 1 FROM public.production_lots WHERE customer_cover_id=ANY(v_covers) AND NOT(id=ANY(v_lots)))
 OR EXISTS(SELECT 1 FROM public.packing_volumes WHERE customer_cover_id=ANY(v_covers) AND NOT(id=ANY(v_volumes)))
 OR EXISTS(SELECT 1 FROM public.shipments WHERE customer_cover_id=ANY(v_covers) AND NOT(id=ANY(v_shipments)))
 THEN blockers:=array_append(blockers,'Há embalagem, expedição ou capa compartilhada com outro lote.'); END IF;
 IF EXISTS(SELECT 1 FROM public.collection_projection_outbox WHERE(piece_id=ANY(v_pieces) OR lot_id=ANY(v_lots) OR reading_id=ANY(v_readings)) AND projected_at IS NULL)
 THEN blockers:=array_append(blockers,'Há coletas aguardando processamento. Aguarde a sincronização.'); END IF;
 IF EXISTS(SELECT 1 FROM public.production_archive_manifests WHERE lot_id=ANY(v_lots))
 OR EXISTS(SELECT 1 FROM public.production_archive_jobs WHERE lot_id=ANY(v_lots) AND status='processing')
 THEN blockers:=array_append(blockers,'O lote possui arquivo de produção protegido ou arquivamento em andamento.'); END IF;
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE batch_id=ANY(v_batches) AND state='applying')
 THEN blockers:=array_append(blockers,'Há conciliação por CSV em andamento. Aguarde a conclusão.'); END IF;
 SELECT jsonb_agg(jsonb_build_object('id',b.id,'lot',b.general_lot_code,'file_name',b.file_name,'status',b.status) ORDER BY b.id) INTO headers FROM public.promob_import_batches b WHERE b.id=ANY(v_batches);
 counts:=jsonb_build_object('imports',cardinality(v_batches),'lots',cardinality(v_lots),'pieces',cardinality(v_pieces),'orders',cardinality(v_exclusive_orders),
  'shared_orders_preserved',cardinality(v_orders)-cardinality(v_exclusive_orders),'readings',cardinality(v_readings),'collection_events',cardinality(v_events),'entries',cardinality(v_entries),
  'replacements',(SELECT count(*) FROM public.replacement_orders WHERE original_piece_id=ANY(v_pieces) OR replacement_piece_id=ANY(v_pieces) OR lot_id=ANY(v_lots)),
  'csv_reports',(SELECT count(*) FROM private.external_packaging_imports WHERE batch_id=ANY(v_batches)),
  'images',(SELECT count(*) FROM public.pcp_piece_images WHERE batch_id=ANY(v_batches)));
 -- Bind confirmation to exact identities and productive state, not a browser count.
 fingerprint:=md5(jsonb_build_object('batches',headers,'counts',counts,'lots',v_lots,'pieces',v_pieces,'orders',v_exclusive_orders,
  'readings',v_readings,'events',v_events,'entries',v_entries,'volumes',v_volumes,'shipments',v_shipments,'covers',v_covers,
  'entry_state',(SELECT md5(coalesce(jsonb_agg(to_jsonb(e) ORDER BY id)::text,'')) FROM public.production_entries e WHERE id=ANY(v_entries)),
  'reading_state',(SELECT md5(coalesce(jsonb_agg(to_jsonb(r) ORDER BY id)::text,'')) FROM public.production_stage_readings r WHERE id=ANY(v_readings)),
  'piece_state',(SELECT md5(coalesce(jsonb_agg(to_jsonb(p) ORDER BY id)::text,'')) FROM public.production_pieces p WHERE id=ANY(v_pieces)),
  'batch_state',(SELECT md5(jsonb_agg(to_jsonb(b) ORDER BY id)::text) FROM public.promob_import_batches b WHERE id=ANY(v_batches)))::text);
 result:=jsonb_build_object('batch_ids',v_batches,'lot_ids',v_lots,'piece_ids',v_pieces,'order_ids',v_exclusive_orders,'reading_ids',v_readings,'event_ids',v_events,'entry_ids',v_entries,
  'volume_ids',v_volumes,'shipment_ids',v_shipments,'cover_ids',v_covers,'lots',headers,'counts',counts,'fingerprint',fingerprint,'blockers',to_jsonb(blockers),'can_apply',cardinality(blockers)=0);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION private.pcp_reset_plan(uuid[],boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.preview_pcp_lot_reset_v1(p_batch_ids uuid[]) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='pg_catalog' SET statement_timeout='20s' AS $$
 SELECT private.pcp_reset_plan(p_batch_ids,false)-ARRAY['lot_ids','piece_ids','order_ids','reading_ids','event_ids','entry_ids','volume_ids','shipment_ids','cover_ids'];
$$;
REVOKE ALL ON FUNCTION public.preview_pcp_lot_reset_v1(uuid[]) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.preview_pcp_lot_reset_v1(uuid[]) TO authenticated;

CREATE FUNCTION public.apply_pcp_lot_reset_v1(p_batch_ids uuid[],p_fingerprint text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog' SET lock_timeout='3s' SET statement_timeout='60s' AS $$
DECLARE
 plan jsonb; previous private.pcp_reset_receipts%ROWTYPE;
 v_batches uuid[]; v_lots uuid[]; v_pieces uuid[]; v_orders uuid[]; v_readings uuid[]; v_events uuid[]; v_entries uuid[]; v_volumes uuid[]; v_shipments uuid[]; v_covers uuid[];
 result jsonb;
BEGIN
 IF NOT coalesce(private.pcp_reset_authorized(),false) THEN RAISE EXCEPTION 'Sem autorização para excluir lotes neste setor.' USING errcode='42501'; END IF;
 IF p_batch_ids IS NULL OR cardinality(p_batch_ids) NOT BETWEEN 1 AND 20 OR EXISTS(SELECT 1 FROM unnest(p_batch_ids) x WHERE x IS NULL) OR (SELECT count(DISTINCT x) FROM unnest(p_batch_ids) x)<>cardinality(p_batch_ids) THEN RAISE EXCEPTION 'Selecione de 1 a 20 lotes distintos.'; END IF;
 IF p_request_id IS NULL OR p_fingerprint IS NULL OR length(p_fingerprint)<>32 THEN RAISE EXCEPTION 'Gere uma prévia antes de confirmar.'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('pcp_reset/'||p_request_id::text,0));
 SELECT * INTO previous FROM private.pcp_reset_receipts WHERE id=p_request_id;
 IF FOUND THEN
  IF previous.actor_id IS DISTINCT FROM auth.uid() OR previous.sector_id IS DISTINCT FROM private.ws_requested_sector()
   OR previous.fingerprint IS DISTINCT FROM p_fingerprint OR NOT(previous.batch_ids @> p_batch_ids AND previous.batch_ids <@ p_batch_ids)
  THEN RAISE EXCEPTION 'Recibo indisponível para esta seleção.' USING errcode='42501'; END IF;
  RETURN previous.outcome||jsonb_build_object('idempotent',true);
 END IF;
 plan:=private.pcp_reset_plan(p_batch_ids,true);
 IF plan->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'Os dados dos lotes mudaram. Gere uma nova prévia antes de excluir.' USING errcode='40001'; END IF;
 IF plan->>'can_apply' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '%',plan->'blockers'->>0; END IF;
 SELECT array_agg(x::uuid) INTO v_batches FROM jsonb_array_elements_text(plan->'batch_ids') x;
 SELECT coalesce(array_agg(x::uuid),'{}') INTO v_lots FROM jsonb_array_elements_text(plan->'lot_ids') x;
 SELECT coalesce(array_agg(x::uuid),'{}') INTO v_pieces FROM jsonb_array_elements_text(plan->'piece_ids') x;
 SELECT coalesce(array_agg(x::uuid),'{}') INTO v_orders FROM jsonb_array_elements_text(plan->'order_ids') x;
 SELECT coalesce(array_agg(x::uuid),'{}') INTO v_readings FROM jsonb_array_elements_text(plan->'reading_ids') x;
 SELECT coalesce(array_agg(x::uuid),'{}') INTO v_events FROM jsonb_array_elements_text(plan->'event_ids') x;
 SELECT coalesce(array_agg(x::uuid),'{}') INTO v_entries FROM jsonb_array_elements_text(plan->'entry_ids') x;
 SELECT coalesce(array_agg(x::uuid),'{}') INTO v_volumes FROM jsonb_array_elements_text(plan->'volume_ids') x;
 SELECT coalesce(array_agg(x::uuid),'{}') INTO v_shipments FROM jsonb_array_elements_text(plan->'shipment_ids') x;
 SELECT coalesce(array_agg(x::uuid),'{}') INTO v_covers FROM jsonb_array_elements_text(plan->'cover_ids') x;
 INSERT INTO private.pcp_reset_receipts(id,actor_id,sector_id,batch_ids,fingerprint,outcome)
 VALUES(p_request_id,auth.uid(),private.ws_requested_sector(),v_batches,p_fingerprint,'{}');
 -- Files are removed through Storage only AFTER this entire transaction commits.
 INSERT INTO private.pcp_reset_objects(receipt_id,bucket,path,object_id)
 SELECT DISTINCT p_request_id,s.bucket_id,s.name,s.id FROM storage.objects s
 WHERE(s.bucket_id='pcp-piece-images' AND EXISTS(SELECT 1 FROM public.pcp_piece_images i WHERE i.batch_id=ANY(v_batches) AND i.storage_path=s.name AND s.owner_id=i.uploaded_by::text))
 OR(s.bucket_id='productive-backups' AND(
  EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id=ANY(v_batches) AND s.owner_id IN(auth.uid()::text,b.imported_by::text) AND s.name IN(b.raw_xml_storage_path,b.original_storage_path,b.raw_json_storage_path,b.manifest_storage_path))
  OR EXISTS(SELECT 1 FROM public.pcp_import_chunks c WHERE c.batch_id=ANY(v_batches) AND c.normalized_storage_path=s.name AND s.owner_id IN(auth.uid()::text,c.created_by::text))
  OR EXISTS(SELECT 1 FROM public.pcp_import_manifests m WHERE m.batch_id=ANY(v_batches) AND s.name IN(m.original_storage_path,m.manifest_storage_path) AND s.owner_id IN(auth.uid()::text,m.created_by::text))
  OR EXISTS(SELECT 1 FROM public.backup_files f WHERE f.storage_path=s.name AND(f.import_batch_id=ANY(v_batches) OR f.lot_id=ANY(v_lots) OR f.order_id=ANY(v_orders)))));
 -- Completed projections belong to this scope; pending work was refused above.
 -- Durable security/audit receipts remain available after the operational reset.
 DELETE FROM public.collection_projection_applied WHERE outbox_id IN(SELECT id FROM public.collection_projection_outbox WHERE piece_id=ANY(v_pieces) OR lot_id=ANY(v_lots) OR reading_id=ANY(v_readings));
 DELETE FROM public.collection_projection_outbox WHERE piece_id=ANY(v_pieces) OR lot_id=ANY(v_lots) OR reading_id=ANY(v_readings);
 DELETE FROM public.quality_nonconformities WHERE piece_id=ANY(v_pieces) OR lot_id=ANY(v_lots) OR production_order_id=ANY(v_orders);
 DELETE FROM public.occurrences WHERE piece_id=ANY(v_pieces) OR lot_id=ANY(v_lots) OR production_order_id=ANY(v_orders) OR order_id=ANY(v_orders);
 DELETE FROM public.replacement_orders WHERE original_piece_id=ANY(v_pieces) OR replacement_piece_id=ANY(v_pieces) OR lot_id=ANY(v_lots) OR production_order_id=ANY(v_orders);
 DELETE FROM public.rework_orders WHERE original_piece_id=ANY(v_pieces) OR replacement_piece_id=ANY(v_pieces);
 DELETE FROM public.manual_production_records WHERE pcp_import_batch_id=ANY(v_batches) OR production_entry_id=ANY(v_entries);
 DELETE FROM public.production_collection_events WHERE id=ANY(v_events);
 DELETE FROM public.production_events WHERE piece_id=ANY(v_pieces) OR lot_id=ANY(v_lots) OR production_order_id=ANY(v_orders) OR legacy_stage_reading_id=ANY(v_readings);
 DELETE FROM public.production_stage_readings WHERE id=ANY(v_readings);
 DELETE FROM public.production_entries WHERE id=ANY(v_entries);
 DELETE FROM public.packing_scans WHERE piece_id=ANY(v_pieces) OR volume_id=ANY(v_volumes);
 DELETE FROM public.shipment_scans WHERE piece_id=ANY(v_pieces) OR volume_id=ANY(v_volumes) OR shipment_id=ANY(v_shipments);
 DELETE FROM public.shipment_exceptions WHERE piece_id=ANY(v_pieces) OR volume_id=ANY(v_volumes) OR shipment_id=ANY(v_shipments);
 DELETE FROM public.shipment_items WHERE piece_id=ANY(v_pieces) OR volume_id=ANY(v_volumes) OR shipment_id=ANY(v_shipments);
 DELETE FROM public.customer_cover_events WHERE piece_id=ANY(v_pieces) OR lot_id=ANY(v_lots) OR volume_id=ANY(v_volumes) OR shipment_id=ANY(v_shipments) OR cover_id=ANY(v_covers);
 DELETE FROM public.shipments WHERE id=ANY(v_shipments);
 DELETE FROM public.packing_volumes WHERE id=ANY(v_volumes);
 DELETE FROM public.packages WHERE lot_id=ANY(v_lots) OR order_id=ANY(v_orders);
 DELETE FROM public.customer_covers WHERE id=ANY(v_covers);
 DELETE FROM public.rastreabilidade_pecas WHERE ordem_producao_id=ANY(v_orders);
 DELETE FROM public.production_search_index WHERE entity_id=ANY(v_pieces) OR entity_id=ANY(v_lots) OR entity_id=ANY(v_orders);
 DELETE FROM public.backup_files WHERE import_batch_id=ANY(v_batches) OR lot_id=ANY(v_lots) OR order_id=ANY(v_orders);
 DELETE FROM public.production_order_items WHERE lot_id=ANY(v_lots);
 DELETE FROM public.production_tags WHERE piece_id=ANY(v_pieces) OR lot_id=ANY(v_lots);
 DELETE FROM public.production_lot_stage_counter_shards WHERE lot_id=ANY(v_lots);
 DELETE FROM public.production_pieces WHERE id=ANY(v_pieces);
 DELETE FROM public.production_lots WHERE id=ANY(v_lots);
 DELETE FROM public.production_orders WHERE id=ANY(v_orders);
 DELETE FROM public.promob_import_batches WHERE id=ANY(v_batches);
 IF EXISTS(SELECT 1 FROM public.production_pieces WHERE id=ANY(v_pieces)) OR EXISTS(SELECT 1 FROM public.production_lots WHERE id=ANY(v_lots))
 OR EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=ANY(v_batches)) THEN RAISE EXCEPTION 'A limpeza não foi concluída. A transação foi desfeita.'; END IF;
 result:=jsonb_build_object('success',true,'mode','scoped_reset','request_id',p_request_id,'batch_ids',v_batches,'counts',plan->'counts','lots',plan->'lots','idempotent',false);
 UPDATE private.pcp_reset_receipts SET outcome=result WHERE id=p_request_id;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
 VALUES(auth.uid(),'pcp_lots.scoped_reset','pcp_reset_receipt',p_request_id::text,result,true);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.apply_pcp_lot_reset_v1(uuid[],text,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.apply_pcp_lot_reset_v1(uuid[],text,uuid) TO authenticated;

CREATE FUNCTION private.can_cleanup_pcp_reset_object(p_bucket text,p_path text,p_object_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='pg_catalog' AS $$
 SELECT coalesce(private.pcp_reset_authorized(),false) AND EXISTS(
  SELECT 1 FROM private.pcp_reset_objects o JOIN private.pcp_reset_receipts r ON r.id=o.receipt_id
  WHERE o.bucket=p_bucket AND o.path=p_path AND o.object_id=p_object_id AND r.actor_id=auth.uid()
  AND r.sector_id=private.ws_requested_sector() AND r.outcome->>'success'='true' AND r.outcome->>'mode'='scoped_reset'
  AND NOT EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id=ANY(r.batch_ids))
  AND NOT EXISTS(SELECT 1 FROM public.pcp_piece_images i WHERE i.storage_path=p_path)
  AND NOT EXISTS(SELECT 1 FROM public.backup_files f WHERE f.storage_path=p_path)
  AND NOT EXISTS(SELECT 1 FROM public.pcp_import_chunks c WHERE c.normalized_storage_path=p_path)
  AND NOT EXISTS(SELECT 1 FROM public.pcp_import_manifests m WHERE p_path IN(m.original_storage_path,m.manifest_storage_path))
  AND NOT EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE p_path IN(b.raw_xml_storage_path,b.original_storage_path,b.raw_json_storage_path,b.manifest_storage_path)));
$$;
REVOKE ALL ON FUNCTION private.can_cleanup_pcp_reset_object(text,text,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.can_cleanup_pcp_reset_object(text,text,uuid) TO authenticated;
CREATE POLICY pcp_reset_object_read ON storage.objects FOR SELECT TO authenticated USING(private.can_cleanup_pcp_reset_object(bucket_id,name,id));
CREATE POLICY pcp_reset_object_delete ON storage.objects FOR DELETE TO authenticated USING(private.can_cleanup_pcp_reset_object(bucket_id,name,id));
CREATE FUNCTION public.get_pcp_reset_cleanup_v1(p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='pg_catalog' SET statement_timeout='10s' AS $$
DECLARE r private.pcp_reset_receipts%ROWTYPE; files jsonb;
BEGIN
 IF NOT coalesce(private.pcp_reset_authorized(),false) THEN RAISE EXCEPTION 'Sem autorização para conferir a limpeza.' USING errcode='42501'; END IF;
 SELECT * INTO r FROM private.pcp_reset_receipts WHERE id=p_request_id AND actor_id=auth.uid() AND sector_id=private.ws_requested_sector();
 IF NOT FOUND OR r.outcome->>'success' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Recibo de exclusão indisponível.' USING errcode='42501'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('bucket',o.bucket,'path',o.path) ORDER BY o.bucket,o.path),'[]') INTO files
 FROM private.pcp_reset_objects o JOIN storage.objects s ON s.id=o.object_id AND s.bucket_id=o.bucket AND s.name=o.path
 WHERE o.receipt_id=p_request_id AND private.can_cleanup_pcp_reset_object(o.bucket,o.path,o.object_id);
 RETURN r.outcome||jsonb_build_object('storage_cleanup',files);
END $$;
REVOKE ALL ON FUNCTION public.get_pcp_reset_cleanup_v1(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.get_pcp_reset_cleanup_v1(uuid) TO authenticated;
-- Older clients cannot invoke the former global wipe from this screen.
REVOKE EXECUTE ON FUNCTION public.reset_production_data() FROM PUBLIC,anon,authenticated;
-- A pre-existing broad backup deletion policy must not override the identity
-- fence of a committed reset when a path is reused by a different object.
CREATE FUNCTION private.pcp_reset_storage_fence(p_bucket text,p_path text,p_object_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='pg_catalog' AS $$
 SELECT NOT EXISTS(SELECT 1 FROM private.pcp_reset_objects WHERE bucket=p_bucket AND path=p_path)
 OR private.can_cleanup_pcp_reset_object(p_bucket,p_path,p_object_id);
$$;
REVOKE ALL ON FUNCTION private.pcp_reset_storage_fence(text,text,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.pcp_reset_storage_fence(text,text,uuid) TO authenticated;
CREATE POLICY pcp_reset_identity_fence ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
USING(private.pcp_reset_storage_fence(bucket_id,name,id));
NOTIFY pgrst,'reload schema';
COMMIT;
