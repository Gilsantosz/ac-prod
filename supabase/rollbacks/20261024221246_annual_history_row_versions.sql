BEGIN;
CREATE OR REPLACE FUNCTION private.annual_lot_fingerprints_v1(p_lots uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 WITH lots AS MATERIALIZED(SELECT id,pcp_import_batch_id FROM public.production_lots WHERE id=ANY(p_lots)),
 pieces AS MATERIALIZED(SELECT p.* FROM public.production_pieces p JOIN lots l ON l.id=p.lot_id),
 globals AS MATERIALIZED(SELECT jsonb_build_object(
  'metric_definition',(SELECT md5(prosrc) FROM pg_proc WHERE oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure),
  'routing',(SELECT coalesce(jsonb_agg(md5(to_jsonb(r)::text) ORDER BY id),'[]') FROM public.routing_steps r),
  'cells',(SELECT coalesce(jsonb_agg(md5(to_jsonb(c)::text) ORDER BY id),'[]') FROM public.cells c)) value),
 fragments AS(
 SELECT p.lot_id,'pieces' source,p.id::text row_key,md5(to_jsonb(p)::text) row_hash FROM pieces p
 UNION ALL SELECT e.lot_id,'entries',e.id::text,md5(to_jsonb(e)::text) FROM public.production_entries e JOIN lots l ON l.id=e.lot_id
 UNION ALL SELECT i.lot_id,'items',i.id::text,md5(to_jsonb(i)::text) FROM public.production_lot_items i JOIN lots l ON l.id=i.lot_id
 UNION ALL SELECT l.id,'images',i.id::text,md5(to_jsonb(i)::text) FROM public.pcp_piece_images i JOIN lots l ON l.pcp_import_batch_id=i.batch_id
 UNION ALL SELECT l.id,'rows',r.id::text,md5(to_jsonb(r)::text) FROM public.pcp_import_rows r JOIN lots l ON l.pcp_import_batch_id=r.batch_id
 UNION ALL SELECT r.lot_id,'readings',r.id::text,md5(to_jsonb(r)::text) FROM public.production_stage_readings r JOIN lots l ON l.id=r.lot_id
 UNION ALL SELECT r.lot_id,'steps',r.id::text,md5(to_jsonb(r)::text) FROM public.lot_step_events r JOIN lots l ON l.id=r.lot_id
 UNION ALL SELECT p.lot_id,'decisions',d.id::text,md5(to_jsonb(d)::text) FROM private.external_packaging_decisions d JOIN pieces p ON p.id=d.piece_id
 UNION ALL SELECT l.id,'imports',i.id::text,md5(to_jsonb(i)::text) FROM private.external_packaging_imports i JOIN lots l ON l.pcp_import_batch_id=i.batch_id
 UNION ALL SELECT p.lot_id,'evidence',jsonb_build_array(e.import_id,e.piece_id,e.step_code)::text,md5(to_jsonb(e)::text) FROM private.external_packaging_evidence e JOIN pieces p ON p.id=e.piece_id
 UNION ALL SELECT p.lot_id,'projections',c.decision_id::text,md5(to_jsonb(c)::text) FROM private.external_completion_decision_projections c JOIN private.external_packaging_decisions d ON d.id=c.decision_id JOIN pieces p ON p.id=d.piece_id
 UNION ALL SELECT l.id,'batch',b.id::text,md5((to_jsonb(b)-'retention_until')::text) FROM public.promob_import_batches b JOIN lots l ON l.pcp_import_batch_id=b.id
 ), grouped AS(SELECT lot_id,md5(string_agg(jsonb_build_array(source,row_key,row_hash)::text,E'\n' ORDER BY source COLLATE "C",row_key COLLATE "C")) value FROM fragments GROUP BY lot_id)
 SELECT coalesce(jsonb_object_agg(l.id::text,md5(jsonb_build_array(globals.value,coalesce(g.value,''))::text)),'{}') FROM lots l CROSS JOIN globals LEFT JOIN grouped g ON g.lot_id=l.id
$fn$;
COMMIT;
