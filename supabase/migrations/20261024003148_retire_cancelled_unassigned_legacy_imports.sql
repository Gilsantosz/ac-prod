CREATE OR REPLACE FUNCTION private.ws_unassigned_imports()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 IF auth.uid() IS NULL OR NOT private.sector_is_admin() THEN RAISE EXCEPTION 'SECTOR_ADMIN_REQUIRED' USING errcode='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'file_name',b.file_name,
   'code',coalesce(to_jsonb(b)->>'general_lot_code',b.id::text),'created_at',to_jsonb(b)->>'created_at',
   'total_parts',to_jsonb(b)->'total_parts','revision',md5(to_jsonb(b)::text)) ORDER BY b.id),'[]')
 FROM public.promob_import_batches b WHERE b.status IS DISTINCT FROM 'cancelled' AND NOT EXISTS(SELECT 1 FROM private.ws_ownership o
 WHERE o.relation_name='promob_import_batches' AND o.resource_id=b.id::text));
END; $function$;

-- Retire only the requested pre-sector import headers. Every industrial fact,
-- manual entry, image and original CSV remains unchanged and recoverable.
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $retire$
DECLARE target record; batch public.promob_import_batches; lots uuid[]; pieces uuid[]; orders uuid[];
BEGIN
 FOR target IN SELECT * FROM (VALUES
 ('15803','20260910_12-15-14_15803_A_15803 CORTE.csv','362bc3ec9f4d059b1a46b653549a1288'),
 ('15808','20260911_11-00-30_15808_A_15808 CORTE.csv','41ed58307b530e650734a2382f0d04c0'),
 ('15815','20260915_10-34-44_15815_A_15815 CORTE.csv','4bb1939a62bc037ae20f336e8c9947f9')
 ) expected(code,file_name,revision) LOOP
 SELECT * INTO batch FROM public.promob_import_batches b WHERE b.general_lot_code=target.code AND b.file_name=target.file_name FOR UPDATE;
 IF NOT FOUND THEN CONTINUE; END IF;
 IF batch.status='cancelled' AND EXISTS(SELECT 1 FROM public.system_audit_logs WHERE action='legacy_import.retired_preserving_history' AND entity_id=batch.id::text) THEN CONTINUE; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('external_packaging/'||batch.id::text,0));
 IF batch.status<>'processed' OR md5(to_jsonb(batch)::text)<>target.revision THEN RAISE EXCEPTION 'Import % changed; review before retirement.',target.code; END IF;
 SELECT coalesce(array_agg(id),'{}') INTO lots FROM public.production_lots WHERE pcp_import_batch_id=batch.id;
 SELECT coalesce(array_agg(id),'{}') INTO pieces FROM public.production_pieces WHERE pcp_import_batch_id=batch.id;
 SELECT coalesce(array_agg(DISTINCT id),'{}') INTO orders FROM(
 SELECT order_id id FROM public.production_lots WHERE id=ANY(lots)
 UNION SELECT production_order_id FROM public.production_lots WHERE id=ANY(lots)
 UNION SELECT production_order_id FROM public.production_pieces WHERE id=ANY(pieces)) ids WHERE id IS NOT NULL;
 IF EXISTS(SELECT 1 FROM private.ws_ownership WHERE
 (relation_name='promob_import_batches' AND resource_id=batch.id::text)
 OR(relation_name='production_lots' AND resource_id=ANY(lots::text[]))
 OR(relation_name='production_pieces' AND resource_id=ANY(pieces::text[]))
 OR(relation_name='production_orders' AND resource_id=ANY(orders::text[]))) THEN RAISE EXCEPTION 'Import % has sector ownership; nothing changed.',target.code; END IF;
 INSERT INTO public.system_audit_logs(action,entity,entity_id,entity_label,method,old_value,new_value,metadata,success)
 VALUES('legacy_import.retired_preserving_history','promob_import_batches',batch.id::text,target.code,'supabase_maintenance',to_jsonb(batch),
 jsonb_build_object('status','cancelled'),jsonb_build_object('authorization','Remova as importações antigas sem setores por favor!',
 'file_name',target.file_name,'preserved_pieces',cardinality(pieces),'preserved_lots',cardinality(lots),
 'history_preserved',true,'storage_preserved',true,'sector_assigned',false),true);
 UPDATE public.promob_import_batches SET status='cancelled',notes=concat_ws(E'\n',nullif(notes,''),
 '[RETIRADA DAS PENDÊNCIAS] Importação antiga sem setor, a pedido do administrador. Histórico, apontamentos e arquivos originais preservados.') WHERE id=batch.id;
 END LOOP;
END $retire$;
