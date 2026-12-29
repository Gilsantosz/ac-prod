-- Ensaio do carregamento concluído. Termina em erro de propósito ("ENSAIO_OK ..."): nada é gravado.
DO $ensaio$
DECLARE v_batch uuid; v_sector uuid; v_admin uuid; v_load text; r jsonb:='{}'; x jsonb; y jsonb; v_count integer; v_denied boolean:=false; t0 timestamptz; v_ids uuid[];
BEGIN
 SELECT b.id,own.sector_id INTO v_batch,v_sector FROM public.promob_import_batches b
 JOIN private.ws_ownership own ON own.relation_name='promob_import_batches' AND own.resource_id=b.id::text
 WHERE lower(b.status)='processed' AND (coalesce(current_setting('ensaio.lote',true),'')='' OR b.general_lot_code=current_setting('ensaio.lote',true))
  AND EXISTS(SELECT 1 FROM public.pcp_order_load_assignments a WHERE a.batch_id=b.id) ORDER BY b.imported_at DESC LIMIT 1;
 SELECT id INTO v_admin FROM public.profiles WHERE role='admin' AND active LIMIT 1;
 IF v_batch IS NULL THEN RAISE EXCEPTION 'ENSAIO_SEM_DADOS'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
 PERFORM set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||v_sector)::text,true);
 SET LOCAL ROLE authenticated;
 t0:=clock_timestamp(); x:=public.get_packaging_load_lots_v1(NULL,40); r:=r||jsonb_build_object('lotes',jsonb_array_length(x),'lotes_ms',round(extract(epoch from clock_timestamp()-t0)*1000));
 t0:=clock_timestamp(); x:=public.get_packaging_loads_v1(v_batch); r:=r||jsonb_build_object('cargas',jsonb_array_length(x->'loads'),'cargas_ms',round(extract(epoch from clock_timestamp()-t0)*1000),'primeira',x->'loads'->0);
 RESET ROLE;
 SELECT l->>'load_code' INTO v_load FROM jsonb_array_elements(x->'loads') l WHERE l->>'load_code' IS NOT NULL ORDER BY (l->>'pieces')::int LIMIT 1;
 -- Simula a embalagem de parte da carga (só dentro deste ensaio).
 SELECT array_agg(piece_id) INTO v_ids FROM (SELECT piece_id FROM private.packaging_load_pieces_v1(v_batch) WHERE load_code=v_load AND NOT packed LIMIT 5) z;
 UPDATE public.production_pieces SET packaging_status='packed' WHERE id=ANY(v_ids);
 SELECT count(*) FILTER (WHERE packed) INTO v_count FROM private.packaging_load_pieces_v1(v_batch) WHERE load_code=v_load;
 SET LOCAL ROLE authenticated;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(x->'loads') l WHERE l->>'load_code'=v_load AND (l->>'pieces')::int>v_count) THEN
  BEGIN PERFORM public.complete_packaging_load_v1(v_batch,v_load,'{}'); EXCEPTION WHEN invalid_parameter_value THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'ENSAIO_PARCIAL_SEM_CONFIRMAR'; END IF;
 END IF;
 t0:=clock_timestamp();
 y:=public.complete_packaging_load_v1(v_batch,v_load,'{"allow_partial":true,"driver":"Motorista","plate":"abc1d23","volumes":"12","weight_kg":"350,5"}');
 r:=r||jsonb_build_object('concluir_ms',round(extract(epoch from clock_timestamp()-t0)*1000),'totais',y->'totals','situacao',y->>'status','placa',y->>'plate');
 IF (y->'totals'->>'loaded')::int<>v_count OR (SELECT sum(jsonb_array_length(o->'items')) FROM jsonb_array_elements(y->'orders') o)<>v_count THEN RAISE EXCEPTION 'ENSAIO_TOTAIS %',y->'totals'; END IF;
 v_denied:=false;
 BEGIN PERFORM public.complete_packaging_load_v1(v_batch,v_load,'{"allow_partial":true}'); EXCEPTION WHEN invalid_parameter_value THEN v_denied:=true; END;
 IF NOT v_denied THEN RAISE EXCEPTION 'ENSAIO_CARREGOU_DUAS_VEZES'; END IF;
 -- A foto não muda com o que acontece depois.
 RESET ROLE;
 UPDATE public.production_pieces SET packaging_status='packed' WHERE id IN (SELECT piece_id FROM private.packaging_load_pieces_v1(v_batch) WHERE load_code=v_load);
 SET LOCAL ROLE authenticated;
 x:=public.get_packaging_load_report_v1(v_batch,NULL,(y->>'shipment_id')::uuid);
 IF x->'totals'->>'loaded'<>y->'totals'->>'loaded' OR x->'totals'->>'missing'<>y->'totals'->>'missing' THEN RAISE EXCEPTION 'ENSAIO_FOTO'; END IF;
 IF (y->'totals'->>'missing')::int>0 THEN
  x:=public.complete_packaging_load_v1(v_batch,v_load,'{}');
  IF (x->>'trip')::int<>2 OR (x->'totals'->>'loaded')::int<>(y->'totals'->>'missing')::int OR x->>'status'<>'concluido' THEN RAISE EXCEPTION 'ENSAIO_SEGUNDA_VIAGEM %',x->'totals'; END IF;
  r:=r||jsonb_build_object('viagem2',x->'totals');
 END IF;
 PERFORM public.reopen_packaging_load_v1((y->>'shipment_id')::uuid,'ensaio de reabertura');
 x:=public.get_packaging_load_report_v1(v_batch,v_load,NULL);
 IF (x->'totals'->>'loaded')::int<>v_count THEN RAISE EXCEPTION 'ENSAIO_REABERTURA %',x->'totals'; END IF;
 RESET ROLE;
 RAISE EXCEPTION 'ENSAIO_OK %',r::text;
END $ensaio$;
