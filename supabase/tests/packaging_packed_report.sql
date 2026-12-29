-- Ensaio do relatório de embalagem. Termina em erro de propósito ("ENSAIO_OK ..."): nada é gravado.
DO $ensaio$
DECLARE v_batch uuid; v_sector uuid; v_admin uuid; v_load text; r jsonb:='{}'; x jsonb; y jsonb; v_ids uuid[]; v_total integer; v_denied boolean:=false; t0 timestamptz;
BEGIN
 SELECT b.id,own.sector_id INTO v_batch,v_sector FROM public.promob_import_batches b
 JOIN private.ws_ownership own ON own.relation_name='promob_import_batches' AND own.resource_id=b.id::text
 WHERE lower(b.status)='processed' AND (coalesce(current_setting('ensaio.lote',true),'')='' OR b.general_lot_code=current_setting('ensaio.lote',true))
  AND EXISTS(SELECT 1 FROM public.pcp_order_load_assignments a WHERE a.batch_id=b.id) ORDER BY b.imported_at DESC LIMIT 1;
 SELECT id INTO v_admin FROM public.profiles WHERE role='admin' AND active LIMIT 1;
 IF v_batch IS NULL THEN RAISE EXCEPTION 'ENSAIO_SEM_DADOS'; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_admin,'role','authenticated')::text,true);
 PERFORM set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||v_sector)::text,true);
 SELECT load_code,count(*) INTO v_load,v_total FROM private.packaging_load_pieces_v1(v_batch) WHERE load_code IS NOT NULL GROUP BY 1 HAVING count(*) FILTER (WHERE NOT packed)>=5 ORDER BY 2 LIMIT 1;
 IF v_load IS NULL THEN RAISE EXCEPTION 'ENSAIO_SEM_CARGA_ABERTA'; END IF;
 -- 3 embaladas e carregadas, depois mais 2 só embaladas: o relatório tem de trazer as 5 a mais.
 SELECT count(*) FILTER (WHERE packed) INTO v_total FROM private.packaging_load_pieces_v1(v_batch) WHERE load_code=v_load;
 SELECT array_agg(piece_id) INTO v_ids FROM (SELECT piece_id FROM private.packaging_load_pieces_v1(v_batch) WHERE load_code=v_load AND NOT packed ORDER BY piece_id LIMIT 5) z;
 UPDATE public.production_pieces SET packaging_status='packed' WHERE id=ANY(v_ids[1:3]);
 SET LOCAL ROLE authenticated;
 PERFORM public.complete_packaging_load_v1(v_batch,v_load,'{"allow_partial":true}');
 RESET ROLE;
 UPDATE public.production_pieces SET packaging_status='packed' WHERE id=ANY(v_ids[4:5]);
 SET LOCAL ROLE authenticated;
 t0:=clock_timestamp(); x:=public.get_packaging_packed_report_v1(v_batch,v_load,false);
 r:=r||jsonb_build_object('carga_ms',round(extract(epoch from clock_timestamp()-t0)*1000),'carga',x->'totals','faltam',x->'missing_stages');
 IF (x->'totals'->>'packed')::int<>v_total+5 OR (x->'totals'->>'loaded')::int<>v_total+3 THEN RAISE EXCEPTION 'ENSAIO_TOTAIS %',x->'totals'; END IF;
 IF (SELECT sum(jsonb_array_length(o->'items')) FROM jsonb_array_elements(x->'orders') o)<>v_total+5 THEN RAISE EXCEPTION 'ENSAIO_ITENS'; END IF;
 IF (SELECT coalesce(sum((s->>'pieces')::int),0) FROM jsonb_array_elements(x->'missing_stages') s)<>(x->'totals'->>'pieces')::int-(x->'totals'->>'packed')::int THEN RAISE EXCEPTION 'ENSAIO_FALTANTES'; END IF;
 t0:=clock_timestamp(); y:=public.get_packaging_packed_report_v1(v_batch,NULL,true);
 r:=r||jsonb_build_object('lote_ms',round(extract(epoch from clock_timestamp()-t0)*1000),'lote',y->'totals');
 x:=public.get_packaging_loads_v1(v_batch);
 IF (SELECT sum((l->>'packed')::int) FROM jsonb_array_elements(x->'loads') l)<>(y->'totals'->>'packed')::int
  OR (SELECT sum((l->>'pieces')::int) FROM jsonb_array_elements(x->'loads') l)<>(y->'totals'->>'pieces')::int THEN RAISE EXCEPTION 'ENSAIO_LOTE_DIVERGE'; END IF;
 BEGIN PERFORM public.get_packaging_packed_report_v1(v_batch,'CARGA-INEXISTENTE',false); EXCEPTION WHEN invalid_parameter_value THEN v_denied:=true; END;
 IF NOT v_denied THEN RAISE EXCEPTION 'ENSAIO_CARGA_INEXISTENTE'; END IF;
 RESET ROLE; v_denied:=false;
 PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000000","role":"authenticated"}',true);
 SET LOCAL ROLE authenticated;
 BEGIN PERFORM public.get_packaging_packed_report_v1(v_batch,NULL,true); EXCEPTION WHEN insufficient_privilege THEN v_denied:=true; END;
 IF NOT v_denied THEN RAISE EXCEPTION 'ENSAIO_SEM_PERMISSAO'; END IF;
 RESET ROLE;
 RAISE EXCEPTION 'ENSAIO_OK %',r::text;
END $ensaio$;
