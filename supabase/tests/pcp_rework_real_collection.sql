-- Coleta real (mesma função que o leitor chama) de uma assistência no posto Embalagem. Precisa de um
-- operador vinculado a uma célula cuja etapa é "packaging". Termina em erro de propósito: nada é gravado.
DO $ensaio$
DECLARE v_admin uuid; v_sector uuid; v_origin uuid; v_lot text; v_order text; v_batch uuid:=gen_random_uuid(); v_codes text[]; v_rows jsonb; x jsonb; r jsonb:='{}';
 v_cell uuid; v_cell_name text; v_machine uuid; v_operator uuid; v_session uuid:=gen_random_uuid(); v_device uuid:=gen_random_uuid(); v_seq integer:=0; v_ms numeric; t0 timestamptz; v_code text; v_piece record;
BEGIN
 SELECT b.id,b.general_lot_code,own.sector_id INTO v_origin,v_lot,v_sector FROM public.promob_import_batches b
 JOIN private.ws_ownership own ON own.relation_name='promob_import_batches' AND own.resource_id=b.id::text
 WHERE lower(b.status)='processed' AND b.general_lot_code=current_setting('ensaio.lote',true) LIMIT 1;
 SELECT id INTO v_admin FROM public.profiles WHERE role='admin' AND active LIMIT 1;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
 PERFORM set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||v_sector)::text,true);
 SELECT c.id,c.name,m.id,a.operator_id INTO v_cell,v_cell_name,v_machine,v_operator FROM sector_workspace.cells c
 JOIN sector_workspace.production_machines m ON m.active AND public.normalize_production_name(m.cell_name)=public.normalize_production_name(c.name)
 LEFT JOIN sector_workspace.operator_cell_assignments a ON a.cell_id=c.id AND a.active AND EXISTS(SELECT 1 FROM sector_workspace.operators o WHERE o.id=a.operator_id AND o.active)
 WHERE c.active AND public.normalize_production_name(c.name)='embalagem' ORDER BY a.operator_id NULLS LAST LIMIT 1;
 IF v_cell IS NULL OR v_origin IS NULL THEN RAISE EXCEPTION 'ENSAIO_SEM_DADOS celula=% lote=%',v_cell,v_origin; END IF;
 SELECT array_agg(z.code),min(z.ord) INTO v_codes,v_order FROM (
  SELECT i.barcode_normalized code,i.normalized_payload->>'orderCode' ord FROM public.pcp_import_rows i
  JOIN public.production_pieces p ON p.piece_uid=i.barcode_normalized AND p.pcp_import_batch_id=v_origin
  WHERE i.batch_id=v_origin AND i.barcode_normalized ~ '^[0-9]{8}$' AND NOT ('packaging'=ANY(coalesce(p.completed_steps,'{}')))
   AND i.normalized_payload->>'orderCode'=(SELECT i2.normalized_payload->>'orderCode' FROM public.pcp_import_rows i2 WHERE i2.batch_id=v_origin AND i2.barcode_normalized ~ '^[0-9]{8}$' ORDER BY i2.row_number LIMIT 1)
  ORDER BY i.row_number LIMIT 3) z;
 IF v_operator IS NULL THEN
  SELECT o.id INTO v_operator FROM sector_workspace.operators o WHERE o.active LIMIT 1;
  INSERT INTO public.operator_cell_assignments(operator_id,cell_id,active) VALUES(v_operator,v_cell,true);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.operator_machine_assignments a WHERE a.operator_id=v_operator AND a.machine_id=v_machine AND a.active) THEN
  INSERT INTO public.operator_machine_assignments(operator_id,machine_id,active) VALUES(v_operator,v_machine,true);
 END IF;
 -- Lote de assistência com as duas primeiras peças.
 INSERT INTO public.promob_import_batches(id,file_name,general_lot_code,status,source_type,total_lines,valid_lines,imported_by,imported_at)
 VALUES(v_batch,'ensaio.csv',v_lot||'-AT1','pending','xml_upload',2,2,v_admin,now());
 PERFORM public.register_pcp_rework_batch_v1(v_batch,'assistencia','AT1',v_lot,'ensaio');
 SELECT jsonb_agg(i.normalized_payload||jsonb_build_object('raw_cells',i.raw_cells,'barcode',i.barcode_normalized||'-AT1',
   'checkBarcode',CASE WHEN coalesce(i.normalized_payload->>'checkBarcode','')='' THEN '' ELSE (i.normalized_payload->>'checkBarcode')||'-AT1' END,
   'orderCode',v_order||'-AT1','clientLotCode',v_order||'-AT1','generalLotCode',v_lot||'-AT1'))
 INTO v_rows FROM public.pcp_import_rows i WHERE i.batch_id=v_origin AND i.barcode_normalized=ANY(v_codes[1:2]);
 x:=public.commit_pcp_import(v_batch,v_order||'-AT1',v_lot||'-AT1','c','p','pcp_promob_semicolon_v2',2,v_rows,true);
 IF (x->>'success')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'ENSAIO_GRAVACAO %',x; END IF;
 INSERT INTO public.operator_sessions(id,operator_id,token_hash,cell_id,machine_id,cell_name_snapshot,device_id,started_at,last_seen_at,expires_at,sync_grace_until,auth_user_id,timezone_snapshot)
 VALUES(v_session,v_operator,md5(v_session::text),v_cell,v_machine,v_cell_name,v_device::text,now()-interval '1 minute',now(),now()+interval '8 hours',now()+interval '1 day',v_admin,'America/Sao_Paulo');
 -- Leituras: etiqueta original da assistência, a mesma de novo, o código completo da segunda peça
 -- e uma peça do lote normal (esta tem de continuar bloqueada).
 FOREACH v_code IN ARRAY ARRAY[v_codes[1],v_codes[1],v_codes[2]||'-AT1',v_codes[3]] LOOP
  v_seq:=v_seq+1; t0:=clock_timestamp();
  EXECUTE 'SET LOCAL ROLE authenticated';
  x:=public.ingest_collection_batch_immediate_v3(gen_random_uuid(),v_device,jsonb_build_object('operator_session_id',v_session,'source_mode','live','app_version','ensaio',
   'events',jsonb_build_array(jsonb_build_object('client_event_id','ensaio-'||v_session||'-'||v_seq,'raw_value',v_code,'tag_lida',v_code,'reader_type','keyboard_barcode','captured_at_client',clock_timestamp(),'device_sequence',v_seq,'quantity',1))));
  EXECUTE 'RESET ROLE';
  v_ms:=round(extract(epoch from clock_timestamp()-t0)*1000);
  r:=r||jsonb_build_object('leitura_'||v_seq,jsonb_build_object('ms',v_ms,'codigo',v_code,'resposta',x));
 END LOOP;
 FOR v_piece IN SELECT piece_uid,status,current_stage,completed_steps,route_steps FROM public.production_pieces WHERE pcp_import_batch_id=v_batch OR piece_uid=ANY(v_codes) ORDER BY piece_uid LOOP
  r:=r||jsonb_build_object(v_piece.piece_uid,jsonb_build_array(v_piece.status,v_piece.current_stage,v_piece.completed_steps));
 END LOOP;
 r:=r||jsonb_build_object('lote',(SELECT jsonb_build_object('feitas',completed_parts,'total',total_parts,'fechado',production_closed_at) FROM public.promob_import_batches WHERE id=v_batch));
 RAISE EXCEPTION 'ENSAIO_OK %',r::text;
END $ensaio$;
