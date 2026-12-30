-- Ensaio da assistência/complemento e da trava por lote. Tudo é desfeito: o bloco termina em erro
-- de propósito ("ENSAIO_OK ..."), então nada fica gravado. Usa um lote qualquer já importado.
-- Parâmetros opcionais: set_config('ensaio.lote', '<general_lot_code>', true).
DO $ensaio$
DECLARE r jsonb:='{}'; x jsonb; rows jsonb; v_admin uuid; v_sector uuid; v_origin uuid; v_lot text; v_order text; v_batch uuid:=gen_random_uuid();
 v_codes text[]; v_piece uuid; v_other uuid; v_state jsonb; v_denied boolean:=false;
BEGIN
 SELECT b.id,b.general_lot_code,own.sector_id INTO v_origin,v_lot,v_sector FROM public.promob_import_batches b
 JOIN private.ws_ownership own ON own.relation_name='promob_import_batches' AND own.resource_id=b.id::text
 WHERE lower(b.status)='processed' AND b.general_lot_code !~ '-(AT|CP)[0-9]+$'
  AND (coalesce(current_setting('ensaio.lote',true),'')='' OR b.general_lot_code=current_setting('ensaio.lote',true))
  AND EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.pcp_import_batch_id=b.id AND p.piece_uid ~ '^[0-9]{8}$' AND NOT ('packaging'=ANY(coalesce(p.completed_steps,'{}'))))
 ORDER BY b.imported_at DESC LIMIT 1;
 SELECT id INTO v_admin FROM public.profiles WHERE role='admin' AND active LIMIT 1;
 IF v_origin IS NULL OR v_admin IS NULL THEN RAISE EXCEPTION 'ENSAIO_SEM_DADOS'; END IF;
 SELECT array_agg(z.code),min(z.ord) INTO v_codes,v_order FROM (
  SELECT i.barcode_normalized code,i.normalized_payload->>'orderCode' ord FROM public.pcp_import_rows i
  JOIN public.production_pieces p ON p.piece_uid=i.barcode_normalized AND p.pcp_import_batch_id=v_origin
  WHERE i.batch_id=v_origin AND i.barcode_normalized ~ '^[0-9]{8}$' AND 'packaging'=ANY(p.route_steps) AND NOT ('packaging'=ANY(coalesce(p.completed_steps,'{}')))
   AND i.normalized_payload->>'orderCode'=(SELECT i2.normalized_payload->>'orderCode' FROM public.pcp_import_rows i2 WHERE i2.batch_id=v_origin AND i2.barcode_normalized ~ '^[0-9]{8}$' ORDER BY i2.row_number LIMIT 1)
  ORDER BY i.row_number LIMIT 4) z;
 IF cardinality(v_codes)<4 THEN RAISE EXCEPTION 'ENSAIO_POUCAS_PECAS %',v_lot; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
 PERFORM set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||v_sector)::text,true);

 -- 1) Preparação: número livre e códigos já conhecidos.
 SET LOCAL ROLE authenticated;
 x:=public.prepare_pcp_rework_v1('assistencia',v_lot,ARRAY[v_order],v_codes[1:3]||ARRAY['99999999']);
 IF x->>'suffix' !~ '^AT[0-9]+$' OR (x->>'known')::int<>3 OR jsonb_array_length(x->'open')<>0 THEN RAISE EXCEPTION 'ENSAIO_PREPARO %',x; END IF;
 RESET ROLE;
 r:=r||jsonb_build_object('preparo',x);
 -- 2) Registro e gravação das peças pela mesma função do plano de corte.
 INSERT INTO public.promob_import_batches(id,file_name,general_lot_code,status,source_type,total_lines,valid_lines,imported_by,imported_at)
 VALUES(v_batch,'ensaio.csv',v_lot||'-'||(x->>'suffix'),'pending','xml_upload',3,3,v_admin,now());
 SET LOCAL ROLE authenticated;
 PERFORM public.register_pcp_rework_batch_v1(v_batch,'assistencia',x->>'suffix',v_lot,'ensaio');
 PERFORM public.register_pcp_rework_batch_v1(v_batch,'assistencia',x->>'suffix',v_lot,'ensaio');
 RESET ROLE;
 SELECT jsonb_agg(i.normalized_payload||jsonb_build_object('raw_cells',i.raw_cells,'barcode',i.barcode_normalized||'-'||(x->>'suffix'),
   'checkBarcode',CASE WHEN coalesce(i.normalized_payload->>'checkBarcode','')='' THEN '' ELSE (i.normalized_payload->>'checkBarcode')||'-'||(x->>'suffix') END,
   'orderCode',v_order||'-'||(x->>'suffix'),'clientLotCode',v_order||'-'||(x->>'suffix'),'generalLotCode',v_lot||'-'||(x->>'suffix')))
 INTO rows FROM public.pcp_import_rows i WHERE i.batch_id=v_origin AND i.barcode_normalized=ANY(v_codes[1:3]);
 SET LOCAL ROLE authenticated;
 x:=public.commit_pcp_import(v_batch,v_order||'-'||(x->>'suffix'),v_lot||'-'||(x->>'suffix'),'c','p','pcp_promob_semicolon_v2',2,rows,true);
 RESET ROLE;
 IF (x->>'success')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'ENSAIO_GRAVACAO %',x; END IF;
 -- 3) A etiqueta original passa a responder pela peça nova; as demais seguem na original.
 v_piece:=private.pcp_rework_piece_for_scan_v1(v_codes[1]);
 IF NOT EXISTS(SELECT 1 FROM public.production_pieces WHERE id=v_piece AND pcp_import_batch_id=v_batch)
  OR private.pcp_rework_piece_for_scan_v1(v_codes[4]) IS NOT NULL
  OR (public.resolve_piece_by_identifier(v_codes[1])).id<>v_piece
  OR (public.resolve_piece_by_identifier(v_codes[4])).piece_uid<>v_codes[4] THEN RAISE EXCEPTION 'ENSAIO_ETIQUETA'; END IF;
 IF public.normalize_collection_scan_code(' '||v_codes[1]||'-at1 ')<>v_codes[1]||'-AT1' OR public.normalize_collection_scan_code(v_codes[1])<>v_codes[1]
  OR public.normalize_collection_scan_code(v_codes[1]||'-XX1') IS NOT NULL OR public.normalize_collection_scan_code(left(v_codes[1],7)||'-AT1') IS NOT NULL THEN RAISE EXCEPTION 'ENSAIO_CODIGO'; END IF;
 -- 4) Embalagem aceita e dá baixa nas anteriores; estornar a leitura desfaz a baixa.
 x:=public.validar_fluxo_da_peca(v_piece,'packaging');
 IF x->>'status'<>'approved' OR (x->>'flow_released')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'ENSAIO_EMBALAGEM %',x; END IF;
 r:=r||jsonb_build_object('embalagem',x);
 INSERT INTO public.production_stage_readings(client_event_id,tag_value,tag_type,reader_type,cell_name,date,hour,piece_id,lot_id,production_order_id,step_name,quantity,status,event_type,piece_code,production_cycle)
 SELECT 'ensaio-'||v_batch,piece_uid,'barcode','manual','Embalagem',current_date,'10:00',id,lot_id,production_order_id,'packaging',1,'approved','approved_scan',traceability_code,1
 FROM public.production_pieces WHERE id=v_piece;
 UPDATE public.production_pieces SET completed_steps=array_append(completed_steps,'packaging'),current_stage='Concluída',status='completed' WHERE id=v_piece;
 SELECT jsonb_build_object('status',status,'etapa',current_stage,'feitas',completed_steps,'roteiro',route_steps) INTO v_state FROM public.production_pieces WHERE id=v_piece;
 IF v_state->>'status'<>'completed' OR v_state->'feitas'<>v_state->'roteiro' THEN RAISE EXCEPTION 'ENSAIO_BAIXA %',v_state; END IF;
 IF (SELECT count(*) FROM public.production_stage_readings WHERE piece_id=v_piece)<>1 THEN RAISE EXCEPTION 'ENSAIO_PRODUCAO_INVENTADA'; END IF;
 r:=r||jsonb_build_object('baixa',v_state,'repetida',public.validar_fluxo_da_peca(v_piece,v_state->'roteiro'->>0),
  'lote',(SELECT jsonb_build_object('feitas',completed_parts,'total',total_parts) FROM public.promob_import_batches WHERE id=v_batch));
 UPDATE public.production_stage_readings SET status='rejected' WHERE client_event_id='ensaio-'||v_batch;
 UPDATE public.production_pieces SET completed_steps='{}',status='in_progress' WHERE id=v_piece;
 IF EXISTS(SELECT 1 FROM private.production_auto_release_evidence_v1 WHERE piece_id=v_piece)
  OR (SELECT cardinality(completed_steps) FROM public.production_pieces WHERE id=v_piece)<>0 THEN RAISE EXCEPTION 'ENSAIO_ESTORNO'; END IF;
 -- 5) Lote normal: bloqueia por padrão, libera quando o lote é destravado e volta a bloquear.
 SELECT id INTO v_other FROM public.production_pieces WHERE piece_uid=v_codes[4];
 IF NOT private.lot_flow_released_v1(v_origin) AND public.validar_fluxo_da_peca(v_other,'packaging')->>'status'<>'wrong_step' THEN RAISE EXCEPTION 'ENSAIO_TRAVA'; END IF;
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.set_lot_flow_mode_v1(v_origin,'livre',''); EXCEPTION WHEN invalid_parameter_value THEN v_denied:=true; END;
 IF NOT v_denied THEN RAISE EXCEPTION 'ENSAIO_MOTIVO'; END IF;
 PERFORM public.set_lot_flow_mode_v1(v_origin,'livre','ensaio de liberação');
 IF public.validar_fluxo_da_peca(v_other,'packaging')->>'status'<>'approved' THEN RAISE EXCEPTION 'ENSAIO_LIBERACAO'; END IF;
 r:=r||jsonb_build_object('lista',public.get_lot_flow_modes_v1(v_lot,'all',3));
 PERFORM public.set_lot_flow_mode_v1(v_origin,'obrigatorio',NULL);
 IF public.validar_fluxo_da_peca(v_other,'packaging')->>'status'<>'wrong_step' THEN RAISE EXCEPTION 'ENSAIO_TRAVA_DE_VOLTA'; END IF;
 -- 6) A mesma peça não entra em duas assistências abertas, e o próximo número é outro.
 x:=public.prepare_pcp_rework_v1('assistencia',v_lot,ARRAY[v_order],v_codes[1:2]);
 IF jsonb_array_length(x->'open')<>2 THEN RAISE EXCEPTION 'ENSAIO_ABERTAS %',x; END IF;
 RESET ROLE;
 r:=r||jsonb_build_object('proximo',x->>'suffix','coleta_pronta',private.refresh_collection_immediate_release_snapshot_v1()->>'ready',
  'versoes',jsonb_build_object('coleta',md5(pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure)),
   'auditoria',md5(pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure)),
   'fluxo',md5(pg_get_functiondef('public.validar_fluxo_da_peca(uuid,text)'::regprocedure)),
   'roteiro',md5(pg_get_functiondef('public.enforce_piece_route_state()'::regprocedure)),
   'identificador',md5(pg_get_functiondef('public.resolve_piece_by_identifier(text)'::regprocedure)),
   'csv',md5(pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure))));
 -- 7) Excluir a importação leva junto o registro e devolve a etiqueta para a peça original.
 DELETE FROM public.production_pieces WHERE pcp_import_batch_id=v_batch;
 IF private.pcp_rework_piece_for_scan_v1(v_codes[1]) IS NOT NULL THEN RAISE EXCEPTION 'ENSAIO_EXCLUSAO'; END IF;
 RAISE EXCEPTION 'ENSAIO_OK %',r::text;
END $ensaio$;
