-- Relatório de embalagem: tudo o que já foi embalado em uma carga ou no lote inteiro, tenha saído ou
-- não no caminhão. Só leitura. O relatório de carregamento (20261229181000) continua como está.
BEGIN;
SET LOCAL lock_timeout='8s';

CREATE OR REPLACE FUNCTION public.get_packaging_packed_report_v1(p_batch_id uuid,p_load_code text DEFAULT NULL,p_whole_lot boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid:=private.packaging_load_authorize_v1(false); v_lot text:=private.packaging_load_batch_v1(p_batch_id,v_sector);
 v_whole boolean:=coalesce(p_whole_lot,false); v_load text:=nullif(btrim(p_load_code),''); v_result jsonb;
BEGIN
 WITH chosen AS MATERIALIZED (
  SELECT x.piece_id,x.load_code,x.order_number,x.packed,x.shipment_id IS NOT NULL loaded FROM private.packaging_load_pieces_v1(p_batch_id) x
  WHERE v_whole OR x.load_code IS NOT DISTINCT FROM v_load
 ), packed AS MATERIALIZED (SELECT piece_id FROM chosen WHERE packed
 ), readings AS MATERIALIZED (
  SELECT DISTINCT ON (r.piece_id) r.piece_id,r.created_at,coalesce(nullif(btrim(r.operator),''),op.name) operator
  FROM public.production_stage_readings r LEFT JOIN public.operators op ON op.id=r.operator_id
  WHERE r.piece_id IN (SELECT piece_id FROM packed) AND r.status='approved' AND public.normalize_route_step_code(r.step_name)='packaging'
  ORDER BY r.piece_id,r.created_at DESC
 ), externals AS MATERIALIZED (
  SELECT DISTINCT ON (e.piece_id) e.piece_id,e.created_at,i.source_kind
  FROM private.external_packaging_evidence e JOIN private.external_packaging_imports i ON i.id=e.import_id
  WHERE e.piece_id IN (SELECT piece_id FROM packed) AND e.step_code='packaging' ORDER BY e.piece_id,e.created_at DESC
 ), rows AS MATERIALIZED (
  SELECT c.load_code,c.order_number,c.packed,c.loaded,
   coalesce(nullif(btrim(o.customer_name),''),nullif(btrim(p.customer_name),''),'Cliente não informado') customer,
   p.traceability_code code,coalesce(nullif(btrim(p.piece_name),''),p.description,'Sem descrição') piece_name,
   nullif(btrim(coalesce(p.environment_name,p.environment)),'') environment,nullif(btrim(p.module_name),'') module,
   nullif(btrim(p.material),'') material,coalesce(nullif(p.length,0),p.height) len,p.width wid,p.thickness thi,greatest(coalesce(p.quantity,1),1) quantity,
   coalesce(r.created_at,e.created_at) packed_at,r.operator packed_by,
   CASE WHEN r.piece_id IS NOT NULL THEN 'coleta' WHEN e.source_kind='official_csv' THEN 'promob' WHEN e.piece_id IS NOT NULL THEN 'encerramento' END source,
   coalesce(nullif(btrim(p.current_stage),''),'') stage
  FROM chosen c JOIN public.production_pieces p ON p.id=c.piece_id
  JOIN public.production_lots l ON l.id=p.lot_id
  LEFT JOIN public.production_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
  LEFT JOIN readings r ON r.piece_id=c.piece_id LEFT JOIN externals e ON e.piece_id=c.piece_id
 ), orders AS (
  SELECT load_code,order_number,min(customer) customer,count(*) pieces,count(*) FILTER (WHERE packed) packed,count(*) FILTER (WHERE packed AND loaded) loaded,
   round(coalesce(sum(len*wid/1000000.0*quantity) FILTER (WHERE packed),0),2) area_m2,
   jsonb_agg(jsonb_build_object('code',code,'name',piece_name,'environment',environment,'module',module,'material',material,'length',len,'width',wid,
    'thickness',thi,'quantity',quantity,'packed',true,'packed_at',packed_at,'packed_by',packed_by,'source',source)
    ORDER BY environment NULLS LAST,module NULLS LAST,code) FILTER (WHERE packed) items
  FROM rows GROUP BY load_code,order_number
 ), stages AS (SELECT stage,count(*) pieces FROM rows WHERE NOT packed AND NOT loaded GROUP BY stage)
 SELECT jsonb_build_object('batch_id',p_batch_id,'lot',v_lot,'load_code',CASE WHEN v_whole THEN NULL ELSE v_load END,'whole_lot',v_whole,
  'kind',coalesce((SELECT w.kind FROM private.pcp_rework_batches_v1 w WHERE w.batch_id=p_batch_id),'normal'),
  'original_lot',(SELECT w.original_lot_code FROM private.pcp_rework_batches_v1 w WHERE w.batch_id=p_batch_id),
  'totals',jsonb_build_object('orders',count(*),'customers',count(DISTINCT customer),'pieces',coalesce(sum(pieces),0),'packed',coalesce(sum(packed),0),
    'loaded',coalesce(sum(loaded),0),'loaded_unpacked',(SELECT count(*) FROM rows WHERE loaded AND NOT packed),'area_m2',coalesce(sum(area_m2),0)),
  'missing_stages',coalesce((SELECT jsonb_agg(jsonb_build_object('stage',stage,'pieces',pieces) ORDER BY pieces DESC,stage) FROM stages),'[]'::jsonb),
  'orders',coalesce(jsonb_agg(jsonb_build_object('load_code',load_code,'order',order_number,'customer',customer,'pieces',pieces,'packed',packed,'loaded',loaded,
    'area_m2',area_m2,'items',coalesce(items,'[]'::jsonb)) ORDER BY load_code NULLS LAST,order_number),'[]'::jsonb)) INTO v_result
 FROM orders;
 IF (v_result->'totals'->>'pieces')::integer=0 THEN RAISE EXCEPTION 'Carga sem peças neste lote.' USING ERRCODE='22023'; END IF;
 RETURN v_result;
END $fn$;

REVOKE ALL ON FUNCTION public.get_packaging_packed_report_v1(uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_packaging_packed_report_v1(uuid,text,boolean) TO authenticated;
COMMIT;
