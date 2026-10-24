BEGIN;
CREATE OR REPLACE FUNCTION private.annual_lot_fingerprint_v1(p_lot uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT md5(jsonb_build_object(
 'metric_definition',(SELECT md5(prosrc) FROM pg_proc WHERE oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure),
 'routing',(SELECT coalesce(jsonb_agg(md5(to_jsonb(r)::text) ORDER BY id),'[]') FROM public.routing_steps r),
 'cells',(SELECT coalesce(jsonb_agg(md5(to_jsonb(c)::text) ORDER BY id),'[]') FROM public.cells c),
 'batch',(SELECT md5((to_jsonb(b)-'retention_until')::text) FROM public.promob_import_batches b WHERE id=(SELECT pcp_import_batch_id FROM public.production_lots WHERE id=p_lot)),
 'imports',(SELECT coalesce(jsonb_agg(md5(to_jsonb(i)::text) ORDER BY id),'[]') FROM private.external_packaging_imports i WHERE batch_id=(SELECT pcp_import_batch_id FROM public.production_lots WHERE id=p_lot)),
 'evidence',(SELECT coalesce(jsonb_agg(md5(to_jsonb(e)::text) ORDER BY e.import_id,e.piece_id,e.step_code),'[]') FROM private.external_packaging_evidence e JOIN public.production_pieces p ON p.id=e.piece_id WHERE p.lot_id=p_lot),
 'projections',(SELECT coalesce(jsonb_agg(md5(to_jsonb(c)::text) ORDER BY c.decision_id),'[]') FROM private.external_completion_decision_projections c JOIN private.external_packaging_decisions d ON d.id=c.decision_id JOIN public.production_pieces p ON p.id=d.piece_id WHERE p.lot_id=p_lot),
 'pieces',(SELECT coalesce(jsonb_agg(md5(to_jsonb(p)::text) ORDER BY id),'[]') FROM public.production_pieces p WHERE lot_id=p_lot),
 'entries',(SELECT coalesce(jsonb_agg(md5(to_jsonb(e)::text) ORDER BY id),'[]') FROM public.production_entries e WHERE lot_id=p_lot),
 'items',(SELECT coalesce(jsonb_agg(md5(to_jsonb(i)::text) ORDER BY id),'[]') FROM public.production_lot_items i WHERE lot_id=p_lot),
 'images',(SELECT coalesce(jsonb_agg(md5(to_jsonb(i)::text) ORDER BY id),'[]') FROM public.pcp_piece_images i WHERE batch_id=(SELECT pcp_import_batch_id FROM public.production_lots WHERE id=p_lot)),
 'rows',(SELECT coalesce(jsonb_agg(md5(to_jsonb(r)::text) ORDER BY id),'[]') FROM public.pcp_import_rows r WHERE batch_id=(SELECT pcp_import_batch_id FROM public.production_lots WHERE id=p_lot)),
 'readings',(SELECT coalesce(jsonb_agg(md5(to_jsonb(r)::text) ORDER BY id),'[]') FROM public.production_stage_readings r WHERE lot_id=p_lot),
 'steps',(SELECT coalesce(jsonb_agg(md5(to_jsonb(r)::text) ORDER BY id),'[]') FROM public.lot_step_events r WHERE lot_id=p_lot),
 'decisions',(SELECT coalesce(jsonb_agg(md5(to_jsonb(d)::text) ORDER BY d.id),'[]')
 FROM private.external_packaging_decisions d JOIN public.production_pieces p ON p.id=d.piece_id WHERE p.lot_id=p_lot))::text)
$fn$;
CREATE OR REPLACE FUNCTION public.consolidate_annual_production_history_v1(p_year integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog SET statement_timeout='30s' AS $fn$
DECLARE selected uuid; data jsonb; fingerprints jsonb; verified jsonb;
BEGIN
 selected:=private.annual_history_sector_v1();
 IF public.get_my_role() IS DISTINCT FROM 'admin' OR NOT coalesce(public.current_profile_has_global_cell_access(),false)
 THEN RAISE EXCEPTION 'A consolidação exige administrador com acesso completo às células do setor.' USING errcode='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('annual-summary/'||selected::text||'/'||p_year::text,0));
 SELECT coalesce(jsonb_object_agg(lot.id::text,private.annual_lot_fingerprint_v1(lot.id)),'{}') INTO fingerprints
 FROM public.production_lots lot WHERE private.ws_matches_in_sector(selected,'production_lots',to_jsonb(lot)) AND lot.detail_archived_at IS NULL;
 data:=private.read_annual_production_history_v1(p_year);
 SELECT coalesce(jsonb_object_agg(lot.id::text,private.annual_lot_fingerprint_v1(lot.id)),'{}') INTO verified
 FROM public.production_lots lot WHERE private.ws_matches_in_sector(selected,'production_lots',to_jsonb(lot)) AND lot.detail_archived_at IS NULL;
 IF fingerprints IS DISTINCT FROM verified THEN RAISE EXCEPTION 'A produção mudou durante a consolidação. Atualize e tente novamente.' USING errcode='40001'; END IF;
 INSERT INTO private.annual_production_history_v1(sector_id,report_year,payload,lot_fingerprints,captured_by)
 VALUES(selected,p_year,data,fingerprints,auth.uid()) ON CONFLICT(sector_id,report_year) DO UPDATE
 SET payload=excluded.payload,lot_fingerprints=excluded.lot_fingerprints,captured_at=now(),captured_by=excluded.captured_by;
 RETURN data||jsonb_build_object('consolidated_at',now());
END $fn$;
DROP FUNCTION private.annual_lot_fingerprints_v1(uuid[]);
COMMIT;
