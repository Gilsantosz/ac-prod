-- Atomic requests reuse the canonical replacement workflow and its sector guards.
CREATE OR REPLACE FUNCTION public.can_request_consultation_replacements_v1()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $$ SELECT auth.uid() IS NOT NULL
 AND private.ws_requested_sector() IS NOT NULL
 AND private.sector_can_read(private.ws_requested_sector())
 AND EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE)
 AND public.can_view_order_consultation()
 AND (public.can_register_production() OR public.can_manage_quality()) $$;
REVOKE ALL ON FUNCTION public.can_request_consultation_replacements_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_request_consultation_replacements_v1() TO authenticated;

CREATE OR REPLACE FUNCTION public.request_consultation_replacements_v1(
 p_sector_id uuid, p_kind text, p_target_id uuid, p_piece_ids uuid[], p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
 SET lock_timeout TO '3s' SET statement_timeout TO '25s'
AS $$
DECLARE selected uuid:=private.ws_requested_sector(); ids uuid[]; batch uuid; root public.production_pieces;
 leaf_id uuid; canonical_root_id uuid; existing public.replacement_orders; result jsonb; results jsonb:='[]'; created integer:=0; reused integer:=0;
BEGIN
 IF selected IS DISTINCT FROM p_sector_id OR public.can_request_consultation_replacements_v1() IS NOT TRUE THEN
  RAISE EXCEPTION 'Sem permissão para solicitar reposição neste setor.' USING errcode='42501'; END IF;
 IF p_kind NOT IN('general_lot','order','lot','piece') OR p_target_id IS NULL OR p_kind IS NULL THEN
  RAISE EXCEPTION 'Consulta inválida. Atualize antes de solicitar reposição.'; END IF;
 SELECT array_agg(DISTINCT x ORDER BY x) INTO ids FROM unnest(p_piece_ids) x;
 IF coalesce(cardinality(ids),0)=0 OR cardinality(ids)>200 OR array_position(ids,NULL) IS NOT NULL THEN
  RAISE EXCEPTION 'Selecione de 1 a 200 peças por solicitação.'; END IF;
 IF nullif(btrim(p_reason),'') IS NULL OR length(p_reason)>1000 THEN
  RAISE EXCEPTION 'Informe um motivo com até 1.000 caracteres.'; END IF;
 -- Acquire the same per-batch lock as CSV confirmation/application, before piece locks.
 FOR batch IN SELECT DISTINCT p.pcp_import_batch_id FROM sector_workspace.production_pieces p
  WHERE p.id=ANY(ids) AND p.pcp_import_batch_id IS NOT NULL ORDER BY p.pcp_import_batch_id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('external_packaging/'||batch::text,0));
  IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE batch_id=batch AND state='applying') THEN
   RAISE EXCEPTION 'Há uma conciliação em processamento. Conclua ou interrompa o processamento antes de solicitar reposição.'; END IF;
 END LOOP;
 FOR root IN SELECT p.* FROM public.production_pieces p WHERE p.id=ANY(ids)
  AND p.id IN(SELECT id FROM sector_workspace.production_pieces) ORDER BY p.id FOR UPDATE LOOP
  IF coalesce(root.is_active,true)=false OR root.status='cancelled'
   OR coalesce(root.quantity,1)<>1 OR NOT coalesce((
    p_kind='piece' AND root.id=p_target_id OR p_kind='general_lot' AND root.pcp_import_batch_id=p_target_id
    OR p_kind='lot' AND root.lot_id=p_target_id OR p_kind='order' AND (
     root.production_order_id=p_target_id OR EXISTS(SELECT 1 FROM sector_workspace.production_lots l
      WHERE l.id=root.lot_id AND coalesce(l.production_order_id,l.order_id)=p_target_id))),false)
   OR EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=root.lot_id AND l.status IN('cancelled','closed','shipped','blocked','blocked_for_shipping'))
   OR EXISTS(SELECT 1 FROM public.production_orders o WHERE o.id=coalesce(root.production_order_id,(SELECT coalesce(l.production_order_id,l.order_id) FROM public.production_lots l WHERE l.id=root.lot_id)) AND o.status IN('cancelled','closed','shipped','blocked')) THEN
   RAISE EXCEPTION 'A peça % não está disponível para reposição nesta consulta. Atualize e revise a seleção.',root.traceability_code; END IF;
  -- A previous approved replacement may be the current physical leaf of this original.
  SELECT a.leaf_piece_id,a.root_piece_id INTO leaf_id,canonical_root_id FROM public.production_piece_accounting_for_scope(root.pcp_import_batch_id,root.lot_id) a WHERE a.root_piece_id=root.id OR a.leaf_piece_id=root.id;
  IF leaf_id IS NULL THEN RAISE EXCEPTION 'Não foi possível confirmar a peça atual da reposição.'; END IF;
  SELECT r.* INTO existing FROM public.replacement_orders r
   WHERE r.id IN(SELECT id FROM sector_workspace.replacement_orders) AND
   (r.original_piece_id=leaf_id OR r.replacement_piece_id=leaf_id)
    AND r.status NOT IN('completed','cancelled','Finalizada','Cancelada') ORDER BY r.created_at DESC,r.id LIMIT 1;
  IF existing.id IS NOT NULL THEN
   result:=jsonb_build_object('success',true,'idempotent',true,'replacement_order_id',existing.id,'replacement_code',existing.replacement_code);
  ELSE
   result:=public.request_piece_replacement_impl(jsonb_build_object('original_piece_id',leaf_id,'reason',btrim(p_reason),'priority','normal',
    'notes','Solicitada na Consulta de Lotes e Pedidos. Origem: '||root.id::text));
  END IF;
  IF result->>'success' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'O servidor não confirmou a solicitação.'; END IF;
  IF coalesce((result->>'idempotent')::boolean,false) THEN reused:=reused+1; ELSE created:=created+1; END IF;
  results:=results||jsonb_build_array(result||jsonb_build_object('piece_id',root.id,'current_piece_id',leaf_id,'root_piece_id',canonical_root_id));
  IF coalesce((result->>'idempotent')::boolean,false)=false THEN
   INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
   VALUES(auth.uid(),'replacement.consultation_requested','replacement_orders',result->>'replacement_order_id',
    jsonb_build_object('origin','order_consultation','kind',p_kind,'target_id',p_target_id,'root_piece_id',canonical_root_id,'selected_piece_id',root.id,'piece_id',leaf_id,'reason',btrim(p_reason)),true);
  END IF;
 END LOOP;
 IF jsonb_array_length(results)<>cardinality(ids) THEN
  RAISE EXCEPTION 'Uma ou mais peças não estão disponíveis neste setor. Nenhuma solicitação foi salva.' USING errcode='42501'; END IF;
 RETURN jsonb_build_object('success',true,'requested_count',created,'existing_count',reused,'results',results);
END $$;
REVOKE ALL ON FUNCTION public.request_consultation_replacements_v1(uuid,text,uuid,uuid[],text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_consultation_replacements_v1(uuid,text,uuid,uuid[],text) TO authenticated;

-- A saved preview must not consume a replacement requested after its source file.
CREATE OR REPLACE FUNCTION private.external_packaging_validate_request_age_v1(p_import_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog'
AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports i
  JOIN private.external_packaging_decisions d ON d.import_id=i.id AND d.action='complete' AND NOT d.processed
  JOIN public.replacement_orders r ON (r.original_piece_id=d.piece_id OR r.replacement_piece_id=d.piece_id
   OR r.original_piece_id IN(SELECT value::uuid FROM jsonb_array_elements_text(d.match_context->'replacement_completion'->'piece_ids')))
  WHERE i.id=p_import_id AND r.status NOT IN('completed','cancelled','Finalizada','Cancelada') AND r.created_at>i.created_at) THEN
  RAISE EXCEPTION 'Há reposições solicitadas após este arquivo. Carregue um novo relatório de faltantes antes de concluir essas reposições.' USING errcode='40001';
 END IF;
END $$;
REVOKE ALL ON FUNCTION private.external_packaging_validate_request_age_v1(uuid) FROM PUBLIC, anon, authenticated;

DO $patch$ DECLARE definition text; anchor text; target regprocedure; BEGIN
 SELECT pg_get_functiondef('private.external_packaging_confirm(uuid,text)'::regprocedure) INTO definition;
 anchor:=' -- Rebuild against current route, quality and replacement state before committing any business effect.';
 IF position(anchor IN definition)=0 THEN RAISE EXCEPTION 'CONSULTATION_CONFIRM_SOURCE_DRIFT'; END IF;
 IF position('private.external_packaging_validate_request_age_v1' IN definition)=0 THEN
  EXECUTE replace(definition,anchor,' perform private.external_packaging_validate_request_age_v1(i.id);'||E'\n'||anchor); END IF;
 SELECT pg_get_functiondef('private.external_packaging_apply(uuid)'::regprocedure) INTO definition;
 anchor:=' update private.external_packaging_decisions set processed=true,result=''external_missing'',processed_at=now() where import_id=i.id and action=''external'' and not processed;';
 IF position(anchor IN definition)=0 THEN RAISE EXCEPTION 'CONSULTATION_APPLY_SOURCE_DRIFT'; END IF;
 IF position('private.external_packaging_validate_request_age_v1' IN definition)=0 THEN
  EXECUTE replace(definition,anchor,' perform private.external_packaging_validate_request_age_v1(i.id);'||E'\n'||anchor); END IF;
 SELECT pg_get_functiondef('public.refresh_external_packaging_preview_v1(uuid)'::regprocedure) INTO definition;
 anchor:=' return private.external_packaging_preview(i.batch_id,i.file_name,encode(i.file_bytes,''base64''),i.mapping);';
 IF position(anchor IN definition)=0 THEN RAISE EXCEPTION 'CONSULTATION_REFRESH_SOURCE_DRIFT'; END IF;
 IF position('private.external_packaging_validate_request_age_v1' IN definition)=0 THEN
  EXECUTE replace(definition,anchor,' perform private.external_packaging_validate_request_age_v1(i.id);'||E'\n'||anchor); END IF;
 FOREACH target IN ARRAY ARRAY['public.resolve_external_packaging_v1(uuid,integer,text,uuid[],text)'::regprocedure,
  'public.resolve_external_packaging_many_v1(uuid,integer[],text)'::regprocedure] LOOP
  SELECT pg_get_functiondef(target) INTO definition;
  anchor:=' return private.external_packaging_preview(i.batch_id,i.file_name,encode(i.file_bytes,''base64''),m);';
  IF position(anchor IN definition)=0 THEN RAISE EXCEPTION 'CONSULTATION_RESOLVE_SOURCE_DRIFT'; END IF;
  IF position('private.external_packaging_validate_request_age_v1' IN definition)=0 THEN
   EXECUTE replace(definition,anchor,' perform private.external_packaging_validate_request_age_v1(i.id);'||E'\n'||anchor); END IF;
 END LOOP;
END $patch$;
NOTIFY pgrst, 'reload schema';
