BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $guard$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.annual_lot_fingerprints_v1(uuid[])'::regprocedure) IS DISTINCT FROM '7137158536e6add02ec2f0d27ae9ecf5' THEN RAISE EXCEPTION 'ANNUAL_HISTORY_ROW_VERSION_SOURCE_DRIFT'; END IF; END $guard$;
-- Fingerprints track complete row versions (xmin + ctid), without serializing TOAST audit bodies.
-- Inserts, updates, deletes and same-transaction updates change the source signature.
-- A physical rewrite/restore can invalidate signatures safely: reconsolidation is then required.
CREATE OR REPLACE FUNCTION private.annual_lot_fingerprints_v1(p_lots uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 WITH lots AS MATERIALIZED(SELECT id,pcp_import_batch_id FROM public.production_lots WHERE id=ANY(p_lots)),
 pieces AS MATERIALIZED(SELECT p.*,p.xmin::text row_xmin,p.ctid::text row_ctid FROM public.production_pieces p JOIN lots l ON l.id=p.lot_id),
 globals AS MATERIALIZED(SELECT jsonb_build_object(
  'metric_definition',(SELECT md5(prosrc) FROM pg_proc WHERE oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure),
  'routing',(SELECT coalesce(jsonb_agg((r.xmin::text||':'||r.ctid::text) ORDER BY id),'[]') FROM public.routing_steps r),
  'cells',(SELECT coalesce(jsonb_agg((c.xmin::text||':'||c.ctid::text) ORDER BY id),'[]') FROM public.cells c)) value),
 fragments AS(
 SELECT p.lot_id,'pieces' source,p.id::text row_key,p.row_xmin||':'||p.row_ctid row_hash FROM pieces p
 UNION ALL SELECT e.lot_id,'entries',e.id::text,(e.xmin::text||':'||e.ctid::text) FROM public.production_entries e JOIN lots l ON l.id=e.lot_id
 UNION ALL SELECT i.lot_id,'items',i.id::text,(i.xmin::text||':'||i.ctid::text) FROM public.production_lot_items i JOIN lots l ON l.id=i.lot_id
 UNION ALL SELECT l.id,'images',i.id::text,(i.xmin::text||':'||i.ctid::text) FROM public.pcp_piece_images i JOIN lots l ON l.pcp_import_batch_id=i.batch_id
 UNION ALL SELECT l.id,'rows',r.id::text,(r.xmin::text||':'||r.ctid::text) FROM public.pcp_import_rows r JOIN lots l ON l.pcp_import_batch_id=r.batch_id
 UNION ALL SELECT r.lot_id,'readings',r.id::text,(r.xmin::text||':'||r.ctid::text) FROM public.production_stage_readings r JOIN lots l ON l.id=r.lot_id
 UNION ALL SELECT r.lot_id,'steps',r.id::text,(r.xmin::text||':'||r.ctid::text) FROM public.lot_step_events r JOIN lots l ON l.id=r.lot_id
 UNION ALL SELECT p.lot_id,'decisions',d.id::text,(d.xmin::text||':'||d.ctid::text) FROM private.external_packaging_decisions d JOIN pieces p ON p.id=d.piece_id
 UNION ALL SELECT l.id,'imports',i.id::text,(i.xmin::text||':'||i.ctid::text) FROM private.external_packaging_imports i JOIN lots l ON l.pcp_import_batch_id=i.batch_id
 UNION ALL SELECT p.lot_id,'evidence',jsonb_build_array(e.import_id,e.piece_id,e.step_code)::text,(e.xmin::text||':'||e.ctid::text) FROM private.external_packaging_evidence e JOIN pieces p ON p.id=e.piece_id
 UNION ALL SELECT p.lot_id,'projections',c.decision_id::text,(c.xmin::text||':'||c.ctid::text) FROM private.external_completion_decision_projections c JOIN private.external_packaging_decisions d ON d.id=c.decision_id JOIN pieces p ON p.id=d.piece_id
 UNION ALL SELECT l.id,'batch',b.id::text,(b.xmin::text||':'||b.ctid::text) FROM public.promob_import_batches b JOIN lots l ON l.pcp_import_batch_id=b.id
 UNION ALL SELECT l.id,'ownership-lot',o.resource_id::text,(o.xmin::text||':'||o.ctid::text) FROM private.ws_ownership o JOIN lots l ON o.relation_name='production_lots' AND o.resource_id::text=l.id::text
 UNION ALL SELECT p.lot_id,'ownership-piece',o.resource_id::text,(o.xmin::text||':'||o.ctid::text) FROM private.ws_ownership o JOIN pieces p ON o.relation_name='production_pieces' AND o.resource_id::text=p.id::text
 UNION ALL SELECT l.id,'ownership-batch',o.resource_id::text,(o.xmin::text||':'||o.ctid::text) FROM private.ws_ownership o JOIN lots l ON o.relation_name='promob_import_batches' AND o.resource_id::text=l.pcp_import_batch_id::text
 ), grouped AS(SELECT lot_id,md5(string_agg(jsonb_build_array(source,row_key,row_hash)::text,E'\n' ORDER BY source COLLATE "C",row_key COLLATE "C")) value FROM fragments GROUP BY lot_id)
 SELECT coalesce(jsonb_object_agg(l.id::text,md5(jsonb_build_array(globals.value,coalesce(g.value,''))::text)),'{}') FROM lots l CROSS JOIN globals LEFT JOIN grouped g ON g.lot_id=l.id
$fn$;
COMMIT;
