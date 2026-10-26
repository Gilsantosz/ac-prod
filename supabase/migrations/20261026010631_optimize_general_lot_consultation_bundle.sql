BEGIN;
DO $guard$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.get_general_lot_consultation_v1(uuid)') AND md5(prosrc)='c1b592e5b71bb2fd59181d856e48b41a' AND NOT prosecdef AND provolatile='s' AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND proacl::text='{postgres=X/postgres,authenticated=X/postgres}') THEN RAISE EXCEPTION 'CONSULTATION_BUNDLE_SOURCE_DRIFT'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.get_general_lot_consultation_v1(p_batch_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $bundle$
DECLARE result jsonb;
BEGIN
 IF NOT public.can_view_order_consultation() OR private.ws_requested_sector() IS NULL THEN RAISE EXCEPTION 'ORDER_CONSULTATION_ACCESS_DENIED' USING errcode='42501'; END IF;
 IF p_batch_id IS NULL THEN RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 -- Share authorized headers in one statement; all tables still apply their RLS.
WITH batch AS MATERIALIZED (
 SELECT b.id,b.general_lot_code,b.file_name,b.created_at,b.production_archived,b.production_closed_at FROM public.promob_import_batches b WHERE b.id=p_batch_id
), allowed_lots AS MATERIALIZED (
 SELECT l.id,l.lot_code,l.order_number,l.production_order_id,l.order_id,l.pcp_import_batch_id,l.general_lot_code,l.customer_name,l.created_at,l.detail_archived_at,l.status,l.current_status FROM public.production_lots l WHERE EXISTS(SELECT 1 FROM batch)
), initial_lots AS MATERIALIZED (
 SELECT * FROM allowed_lots WHERE pcp_import_batch_id=p_batch_id
), pieces AS MATERIALIZED (
 SELECT p.id,p.traceability_code,p.piece_code,p.machining_code,p.machining_side_a,p.machining_side_b,p.machining_source,p.piece_name,p.description,p.material,p.color,p.length,p.width,p.thickness,p.height,p.quantity,p.lot_id,p.production_order_id,p.pcp_import_batch_id,p.is_active,p.is_rework,p.is_replacement,p.is_blocked,p.block_reason,p.status,p.current_stage,p.updated_at,p.route_steps,p.completed_steps,p.manual_joinery,p.manual_joinery_reason,p.requires_joinery,p.environment,p.environment_name,p.order_number,p.lot_code,p.general_lot_code,p.customer_name,p.module_name,p.grain_direction,p.edge_front,p.edge_back,p.edge_left,p.edge_right,p.sequence_number,p.total_in_lot,CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END pcp_item
 FROM public.production_pieces p LEFT JOIN public.production_lot_items item ON item.id=p.legacy_production_lot_item_id
 WHERE p.is_active IS TRUE AND EXISTS(SELECT 1 FROM batch)
  AND(p.pcp_import_batch_id=p_batch_id OR(p.pcp_import_batch_id IS NULL AND p.lot_id IN(SELECT id FROM initial_lots)))
 ORDER BY p.id LIMIT 50001
), lots AS MATERIALIZED (
 SELECT * FROM allowed_lots WHERE id IN(SELECT id FROM initial_lots) OR id IN(SELECT lot_id FROM pieces)
), orders AS MATERIALIZED (
 SELECT o.id,o.order_code,o.order_number,o.customer_order_number,o.system_order_number,o.customer_name,o.created_at FROM public.production_orders o WHERE o.id IN(
 SELECT coalesce(p.production_order_id,l.production_order_id,l.order_id) FROM pieces p LEFT JOIN lots l ON l.id=p.lot_id)
)
SELECT jsonb_build_object('version',1,'complete',true,'found',EXISTS(SELECT 1 FROM batch),'sector_id',private.ws_requested_sector(),'batch_id',p_batch_id,
 'as_of',statement_timestamp(),'record',(SELECT to_jsonb(b) FROM batch b),'lots',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM lots l),'[]'::jsonb),
 'pieces',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM pieces p),'[]'::jsonb),'piece_count',(SELECT count(*) FROM pieces),
 'orders',coalesce((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM orders o),'[]'::jsonb),'batches',coalesce((SELECT jsonb_agg(to_jsonb(b)) FROM batch b),'[]'::jsonb)) INTO result;
 IF (result->>'piece_count')::integer>50000 OR jsonb_array_length(result->'lots')>50000 THEN RAISE EXCEPTION 'Consulta muito grande. Selecione um pedido menor. Nenhum total parcial foi exibido.' USING errcode='54000'; END IF;
 RETURN result;
END $bundle$;
NOTIFY pgrst,'reload schema';
COMMIT;
