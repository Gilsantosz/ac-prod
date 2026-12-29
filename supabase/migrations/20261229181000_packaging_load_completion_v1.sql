BEGIN;
SET LOCAL lock_timeout='8s';

-- Carregamento concluído: registro do que saiu em cada carga e a base do relatório em PDF.
--   * A carga é a que o PCP vinculou aos pedidos do lote (pcp_order_load_assignments). Lote ou
--     pedido sem carga entra como "sem carga".
--   * Concluir grava a foto do momento: peças carregadas e peças que ficaram faltando. O relatório
--     reimpresso meses depois mostra a mesma coisa.
--   * Uma carga pode sair em mais de uma viagem: a próxima conclusão leva só o que não saiu antes.
-- Rollback: supabase/rollbacks/20261229181000_packaging_load_completion_v1.sql

CREATE TABLE IF NOT EXISTS private.packaging_load_shipments_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 sector_id uuid NOT NULL REFERENCES public.sectors(id),
 batch_id uuid NOT NULL REFERENCES public.promob_import_batches(id) ON DELETE CASCADE,
 load_code text CHECK (load_code IS NULL OR btrim(load_code)<>''),
 trip integer NOT NULL CHECK (trip>0),
 status text NOT NULL DEFAULT 'concluido' CHECK (status IN ('concluido','reaberto')),
 completed_by uuid,
 completed_at timestamptz NOT NULL DEFAULT now(),
 carrier text CHECK (length(carrier)<=120),
 driver text CHECK (length(driver)<=120),
 plate text CHECK (length(plate)<=20),
 seal text CHECK (length(seal)<=60),
 volumes integer CHECK (volumes BETWEEN 1 AND 100000),
 weight_kg numeric(12,3) CHECK (weight_kg>0),
 notes text CHECK (length(notes)<=1000),
 loaded_pieces integer NOT NULL CHECK (loaded_pieces>0),
 missing_pieces integer NOT NULL DEFAULT 0 CHECK (missing_pieces>=0),
 reopened_by uuid,
 reopened_at timestamptz,
 reopened_reason text CHECK (length(reopened_reason)<=500)
);
CREATE UNIQUE INDEX IF NOT EXISTS packaging_load_shipments_v1_trip ON private.packaging_load_shipments_v1(batch_id,coalesce(load_code,''),trip);
CREATE TABLE IF NOT EXISTS private.packaging_load_items_v1 (
 shipment_id uuid NOT NULL REFERENCES private.packaging_load_shipments_v1(id) ON DELETE CASCADE,
 piece_id uuid NOT NULL REFERENCES public.production_pieces(id) ON DELETE CASCADE,
 loaded boolean NOT NULL,
 packed boolean NOT NULL,
 PRIMARY KEY (shipment_id,piece_id)
);
CREATE INDEX IF NOT EXISTS packaging_load_items_v1_piece ON private.packaging_load_items_v1(piece_id) WHERE loaded;
ALTER TABLE private.packaging_load_shipments_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.packaging_load_items_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.packaging_load_shipments_v1,private.packaging_load_items_v1 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;

BEGIN;
SET LOCAL lock_timeout='8s';

CREATE OR REPLACE FUNCTION private.packaging_load_authorize_v1(p_write boolean) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid:=private.ws_requested_sector();
BEGIN
 IF auth.uid() IS NULL OR v_sector IS NULL OR NOT private.sector_can_read(v_sector)
  OR NOT coalesce(public.has_permission('manage_packaging') OR public.get_my_role() IN ('admin','manager')
   OR (NOT p_write AND public.has_permission('view_packaging')),false) THEN
  RAISE EXCEPTION '%',CASE WHEN p_write THEN 'Sem permissão para concluir carregamentos.' ELSE 'Sem permissão para consultar carregamentos.' END USING ERRCODE='42501';
 END IF;
 RETURN v_sector;
END $fn$;

CREATE OR REPLACE FUNCTION private.packaging_load_batch_v1(p_batch_id uuid,p_sector uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_lot text;
BEGIN
 SELECT b.general_lot_code INTO v_lot FROM public.promob_import_batches b
 JOIN private.ws_ownership own ON own.relation_name='promob_import_batches' AND own.resource_id=b.id::text AND own.sector_id=p_sector
 WHERE b.id=p_batch_id AND lower(btrim(b.status)) IN ('processed','imported','completed');
 IF v_lot IS NULL THEN RAISE EXCEPTION 'Lote não encontrado neste setor.' USING ERRCODE='42501'; END IF;
 RETURN v_lot;
END $fn$;

-- Peças físicas do lote com a carga do pedido. A peça trocada por reposição sai; quem conta é a
-- reposição, como na consulta de lotes.
CREATE OR REPLACE FUNCTION private.packaging_load_pieces_v1(p_batch_id uuid)
RETURNS TABLE(piece_id uuid,lot_id uuid,order_number text,load_code text,packed boolean,produced boolean,shipment_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 WITH lots AS MATERIALIZED (
  SELECT l.id,coalesce(nullif(btrim(l.order_number),''),l.lot_code) order_number,a.load_code::text load_code
  FROM public.production_lots l
  LEFT JOIN public.pcp_order_load_assignments a ON a.batch_id=l.pcp_import_batch_id AND a.order_number=l.order_number
  WHERE l.pcp_import_batch_id=p_batch_id
 ), superseded AS MATERIALIZED (
  SELECT DISTINCT rp.original_piece_id id FROM public.production_pieces rp
  WHERE rp.lot_id IN (SELECT id FROM lots) AND rp.is_replacement IS TRUE AND rp.is_active IS TRUE AND rp.original_piece_id IS NOT NULL
   AND rp.original_piece_id<>rp.id AND lower(coalesce(rp.status,''))<>'cancelled'
 ), shipped AS MATERIALIZED (
  SELECT i.piece_id,s.id FROM private.packaging_load_shipments_v1 s
  JOIN private.packaging_load_items_v1 i ON i.shipment_id=s.id AND i.loaded
  WHERE s.batch_id=p_batch_id AND s.status='concluido')
 SELECT p.id,p.lot_id,lots.order_number,lots.load_code,
  coalesce('packaging'=ANY(p.completed_steps) OR p.packaging_status='packed',false),
  private.consultation_route_state_v1(p.route_steps,p.completed_steps,coalesce(p.is_blocked,false),'required')='completed',
  shipped.id
 FROM lots JOIN public.production_pieces p ON p.lot_id=lots.id
 LEFT JOIN shipped ON shipped.piece_id=p.id
 WHERE p.is_active IS TRUE AND lower(coalesce(p.status,'')) NOT IN ('cancelled','canceled','replaced')
  AND NOT EXISTS(SELECT 1 FROM superseded s WHERE s.id=p.id);
$fn$;

CREATE OR REPLACE FUNCTION public.get_packaging_load_lots_v1(p_search text DEFAULT NULL,p_limit integer DEFAULT 40) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid:=private.packaging_load_authorize_v1(false); v_search text:=upper(nullif(btrim(coalesce(p_search,'')),'')); v_limit integer:=least(greatest(coalesce(p_limit,40),1),100);
BEGIN
 RETURN coalesce((
  SELECT jsonb_agg(to_jsonb(x) ORDER BY x.imported_at DESC NULLS LAST,x.batch_id) FROM (
   SELECT b.id batch_id,b.general_lot_code lot,b.imported_at,b.total_parts pieces,b.progress_percent progress,b.production_closed_at IS NOT NULL closed,
    coalesce(w.kind,'normal') kind,w.original_lot_code original_lot,
    (SELECT count(DISTINCT a.load_code) FROM public.pcp_order_load_assignments a WHERE a.batch_id=b.id) loads,
    (SELECT count(DISTINCT coalesce(s.load_code,'')) FROM private.packaging_load_shipments_v1 s WHERE s.batch_id=b.id AND s.status='concluido') loads_completed,
    (SELECT max(s.completed_at) FROM private.packaging_load_shipments_v1 s WHERE s.batch_id=b.id AND s.status='concluido') last_completed_at
   FROM public.promob_import_batches b
   JOIN private.ws_ownership own ON own.relation_name='promob_import_batches' AND own.resource_id=b.id::text AND own.sector_id=v_sector
   LEFT JOIN private.pcp_rework_batches_v1 w ON w.batch_id=b.id
   WHERE lower(btrim(b.status)) IN ('processed','imported','completed') AND nullif(btrim(b.general_lot_code),'') IS NOT NULL
    AND (v_search IS NULL OR strpos(upper(b.general_lot_code),v_search)>0
     OR EXISTS(SELECT 1 FROM public.pcp_order_load_assignments a WHERE a.batch_id=b.id AND (upper(a.load_code)=v_search OR upper(a.order_number)=v_search)))
   ORDER BY b.imported_at DESC NULLS LAST,b.id LIMIT v_limit) x),'[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION public.get_packaging_loads_v1(p_batch_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid:=private.packaging_load_authorize_v1(false); v_lot text:=private.packaging_load_batch_v1(p_batch_id,v_sector); v_result jsonb;
BEGIN
 WITH pieces AS MATERIALIZED (SELECT * FROM private.packaging_load_pieces_v1(p_batch_id)
 ), loads AS (
  SELECT x.load_code,count(DISTINCT x.order_number) orders,count(*) pieces,count(*) FILTER (WHERE x.packed) packed,
   count(*) FILTER (WHERE x.produced AND NOT x.packed) produced,count(*) FILTER (WHERE x.shipment_id IS NOT NULL) loaded,
   count(*) FILTER (WHERE x.packed AND x.shipment_id IS NULL) ready,
   round(coalesce(sum(p.width*coalesce(nullif(p.length,0),p.height)/1000000.0),0),2) area_m2,
   count(DISTINCT coalesce(nullif(btrim(o.customer_name),''),nullif(btrim(p.customer_name),''))) customers
  FROM pieces x JOIN public.production_pieces p ON p.id=x.piece_id
  LEFT JOIN public.production_orders o ON o.id=p.production_order_id
  GROUP BY x.load_code
 ), trips AS (
  SELECT s.load_code,jsonb_agg(jsonb_build_object('id',s.id,'trip',s.trip,'status',s.status,'completed_at',s.completed_at,'completed_by',pr.name,
   'loaded',s.loaded_pieces,'missing',s.missing_pieces,'carrier',s.carrier,'driver',s.driver,'plate',s.plate,'volumes',s.volumes,
   'reopened_at',s.reopened_at,'reopened_reason',s.reopened_reason) ORDER BY s.trip DESC) rows
  FROM private.packaging_load_shipments_v1 s LEFT JOIN public.profiles pr ON pr.id=s.completed_by WHERE s.batch_id=p_batch_id GROUP BY s.load_code)
 SELECT jsonb_build_object('batch_id',p_batch_id,'lot',v_lot,
  'can_complete',coalesce(public.has_permission('manage_packaging') OR public.get_my_role() IN ('admin','manager'),false),
  'can_reopen',coalesce(public.get_my_role() IN ('admin','manager'),false),
  'loads',coalesce(jsonb_agg(jsonb_build_object('load_code',l.load_code,'orders',l.orders,'customers',l.customers,'pieces',l.pieces,'packed',l.packed,'produced',l.produced,
   'loaded',l.loaded,'ready',l.ready,'area_m2',l.area_m2,'trips',coalesce(t.rows,'[]'::jsonb)) ORDER BY l.load_code NULLS LAST),'[]'::jsonb)) INTO v_result
 FROM loads l LEFT JOIN trips t ON t.load_code IS NOT DISTINCT FROM l.load_code;
 RETURN v_result;
END $fn$;

-- p_shipment_id nulo = prévia com a situação de agora; preenchido = foto da conclusão.
CREATE OR REPLACE FUNCTION public.get_packaging_load_report_v1(p_batch_id uuid,p_load_code text DEFAULT NULL,p_shipment_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid:=private.packaging_load_authorize_v1(false); v_lot text:=private.packaging_load_batch_v1(p_batch_id,v_sector);
 v_ship private.packaging_load_shipments_v1; v_load text:=nullif(btrim(p_load_code),''); v_result jsonb;
BEGIN
 IF p_shipment_id IS NOT NULL THEN
  SELECT * INTO v_ship FROM private.packaging_load_shipments_v1 s WHERE s.id=p_shipment_id AND s.batch_id=p_batch_id AND s.sector_id=v_sector;
  IF v_ship.id IS NULL THEN RAISE EXCEPTION 'Carregamento não encontrado.' USING ERRCODE='22023'; END IF;
  v_load:=v_ship.load_code;
 END IF;
 WITH chosen AS MATERIALIZED (
  SELECT i.piece_id,i.loaded,i.packed FROM private.packaging_load_items_v1 i WHERE p_shipment_id IS NOT NULL AND i.shipment_id=p_shipment_id
  UNION ALL
  SELECT x.piece_id,x.packed,x.packed FROM private.packaging_load_pieces_v1(p_batch_id) x
  WHERE p_shipment_id IS NULL AND x.load_code IS NOT DISTINCT FROM v_load AND x.shipment_id IS NULL
 ), readings AS MATERIALIZED (
  SELECT DISTINCT ON (r.piece_id) r.piece_id,r.created_at,coalesce(nullif(btrim(r.operator),''),op.name) operator
  FROM public.production_stage_readings r LEFT JOIN public.operators op ON op.id=r.operator_id
  WHERE r.piece_id IN (SELECT piece_id FROM chosen) AND r.status='approved' AND public.normalize_route_step_code(r.step_name)='packaging'
  ORDER BY r.piece_id,r.created_at DESC
 ), externals AS MATERIALIZED (
  SELECT DISTINCT ON (e.piece_id) e.piece_id,e.created_at,i.source_kind
  FROM private.external_packaging_evidence e JOIN private.external_packaging_imports i ON i.id=e.import_id
  WHERE e.piece_id IN (SELECT piece_id FROM chosen) AND e.step_code='packaging' ORDER BY e.piece_id,e.created_at DESC
 ), rows AS MATERIALIZED (
  SELECT c.loaded,c.packed,p.id,coalesce(nullif(btrim(l.order_number),''),l.lot_code) order_number,
   coalesce(nullif(btrim(o.customer_name),''),nullif(btrim(p.customer_name),''),'Cliente não informado') customer,
   nullif(concat_ws(' - ',nullif(btrim(o.city),''),nullif(btrim(o.state),'')),'') place,
   p.traceability_code code,coalesce(nullif(btrim(p.piece_name),''),p.description,'Sem descrição') piece_name,
   nullif(btrim(coalesce(p.environment_name,p.environment)),'') environment,nullif(btrim(p.module_name),'') module,
   nullif(btrim(p.material),'') material,coalesce(nullif(p.length,0),p.height) len,p.width wid,p.thickness thi,greatest(coalesce(p.quantity,1),1) quantity,
   coalesce(r.created_at,e.created_at) packed_at,r.operator packed_by,
   CASE WHEN r.piece_id IS NOT NULL THEN 'coleta' WHEN e.source_kind='official_csv' THEN 'promob' WHEN e.piece_id IS NOT NULL THEN 'encerramento' END source,
   CASE WHEN c.loaded THEN NULL ELSE p.current_stage END stage
  FROM chosen c JOIN public.production_pieces p ON p.id=c.piece_id
  JOIN public.production_lots l ON l.id=p.lot_id
  LEFT JOIN public.production_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
  LEFT JOIN readings r ON r.piece_id=c.piece_id LEFT JOIN externals e ON e.piece_id=c.piece_id
 ), orders AS (
  SELECT order_number,min(customer) customer,min(place) place,count(*) pieces,count(*) FILTER (WHERE loaded) loaded,
   round(coalesce(sum(len*wid/1000000.0*quantity) FILTER (WHERE loaded),0),2) area_m2,
   jsonb_agg(jsonb_build_object('code',code,'name',piece_name,'environment',environment,'module',module,'material',material,'length',len,'width',wid,
    'thickness',thi,'quantity',quantity,'packed',packed,'packed_at',packed_at,'packed_by',packed_by,'source',source)
    ORDER BY environment NULLS LAST,module NULLS LAST,code) FILTER (WHERE loaded) items,
   jsonb_agg(jsonb_build_object('code',code,'name',piece_name,'environment',environment,'length',len,'width',wid,'thickness',thi,'packed',packed,'stage',stage)
    ORDER BY environment NULLS LAST,code) FILTER (WHERE NOT loaded) missing
  FROM rows GROUP BY order_number)
 SELECT jsonb_build_object(
  'batch_id',p_batch_id,'lot',v_lot,'load_code',v_load,'shipment_id',v_ship.id,'trip',v_ship.trip,
  'status',CASE WHEN v_ship.id IS NULL THEN 'previa' WHEN v_ship.status='reaberto' THEN 'reaberto' WHEN v_ship.missing_pieces>0 THEN 'parcial' ELSE 'concluido' END,
  'kind',coalesce((SELECT w.kind FROM private.pcp_rework_batches_v1 w WHERE w.batch_id=p_batch_id),'normal'),
  'original_lot',(SELECT w.original_lot_code FROM private.pcp_rework_batches_v1 w WHERE w.batch_id=p_batch_id),
  'completed_at',v_ship.completed_at,'completed_by',(SELECT pr.name FROM public.profiles pr WHERE pr.id=v_ship.completed_by),
  'carrier',v_ship.carrier,'driver',v_ship.driver,'plate',v_ship.plate,'seal',v_ship.seal,'volumes',v_ship.volumes,'weight_kg',v_ship.weight_kg,'notes',v_ship.notes,
  'reopened_at',v_ship.reopened_at,'reopened_reason',v_ship.reopened_reason,
  'previous_trips',(SELECT count(*) FROM private.packaging_load_shipments_v1 s WHERE s.batch_id=p_batch_id AND s.load_code IS NOT DISTINCT FROM v_load
    AND s.status='concluido' AND (v_ship.id IS NULL OR s.trip<v_ship.trip)),
  'previously_loaded',(SELECT coalesce(sum(s.loaded_pieces),0) FROM private.packaging_load_shipments_v1 s WHERE s.batch_id=p_batch_id AND s.load_code IS NOT DISTINCT FROM v_load
    AND s.status='concluido' AND (v_ship.id IS NULL OR s.trip<v_ship.trip)),
  'totals',jsonb_build_object('orders',count(*),'customers',count(DISTINCT customer),'pieces',coalesce(sum(pieces),0),'loaded',coalesce(sum(loaded),0),
    'missing',coalesce(sum(pieces-loaded),0),'area_m2',coalesce(sum(area_m2),0),
    'unpacked',(SELECT count(*) FROM rows WHERE loaded AND NOT packed)),
  'orders',coalesce(jsonb_agg(jsonb_build_object('order',order_number,'customer',customer,'place',place,'pieces',pieces,'loaded',loaded,'area_m2',area_m2,
    'items',coalesce(items,'[]'::jsonb),'missing',coalesce(missing,'[]'::jsonb)) ORDER BY order_number),'[]'::jsonb)) INTO v_result
 FROM orders;
 RETURN v_result;
END $fn$;

CREATE OR REPLACE FUNCTION public.complete_packaging_load_v1(p_batch_id uuid,p_load_code text,p_payload jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid:=private.packaging_load_authorize_v1(true); v_lot text:=private.packaging_load_batch_v1(p_batch_id,v_sector);
 v_load text:=nullif(btrim(p_load_code),''); v_payload jsonb:=coalesce(p_payload,'{}'::jsonb); v_id uuid:=gen_random_uuid(); v_trip integer; v_loaded integer; v_missing integer; v_known integer;
 v_unpacked boolean:=coalesce((v_payload->>'include_unpacked')::boolean,false); v_partial boolean:=coalesce((v_payload->>'allow_partial')::boolean,false);
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('packaging_load:'||p_batch_id::text||':'||coalesce(v_load,''),0));
 SELECT count(*),count(*) FILTER (WHERE x.shipment_id IS NULL AND (x.packed OR v_unpacked AND x.produced)),
  count(*) FILTER (WHERE x.shipment_id IS NULL AND NOT (x.packed OR v_unpacked AND x.produced)) INTO v_known,v_loaded,v_missing
 FROM private.packaging_load_pieces_v1(p_batch_id) x WHERE x.load_code IS NOT DISTINCT FROM v_load;
 IF v_known=0 THEN RAISE EXCEPTION 'Carga sem peças neste lote.' USING ERRCODE='22023'; END IF;
 IF v_loaded=0 THEN RAISE EXCEPTION 'Nenhuma peça embalada aguardando carregamento nesta carga.' USING ERRCODE='22023'; END IF;
 IF v_missing>0 AND NOT v_partial THEN RAISE EXCEPTION 'Faltam % peça(s) nesta carga. Confirme o carregamento parcial para continuar.',v_missing USING ERRCODE='22023'; END IF;
 SELECT coalesce(max(s.trip),0)+1 INTO v_trip FROM private.packaging_load_shipments_v1 s WHERE s.batch_id=p_batch_id AND s.load_code IS NOT DISTINCT FROM v_load;
 INSERT INTO private.packaging_load_shipments_v1(id,sector_id,batch_id,load_code,trip,completed_by,carrier,driver,plate,seal,volumes,weight_kg,notes,loaded_pieces,missing_pieces)
 VALUES(v_id,v_sector,p_batch_id,v_load,v_trip,auth.uid(),left(nullif(btrim(v_payload->>'carrier'),''),120),left(nullif(btrim(v_payload->>'driver'),''),120),
  left(upper(nullif(btrim(v_payload->>'plate'),'')),20),left(nullif(btrim(v_payload->>'seal'),''),60),nullif(btrim(v_payload->>'volumes'),'')::integer,
  nullif(replace(btrim(v_payload->>'weight_kg'),',','.'),'')::numeric,left(nullif(btrim(v_payload->>'notes'),''),1000),v_loaded,v_missing);
 INSERT INTO private.packaging_load_items_v1(shipment_id,piece_id,loaded,packed)
 SELECT v_id,x.piece_id,(x.packed OR v_unpacked AND x.produced),x.packed FROM private.packaging_load_pieces_v1(p_batch_id) x
 WHERE x.load_code IS NOT DISTINCT FROM v_load AND x.shipment_id IS NULL;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,entity_label,metadata,success)
 VALUES(auth.uid(),'packaging.load_completed','promob_import_batches',p_batch_id::text,v_lot,
  jsonb_build_object('shipment_id',v_id,'load_code',v_load,'trip',v_trip,'loaded',v_loaded,'missing',v_missing,'include_unpacked',v_unpacked),true);
 RETURN public.get_packaging_load_report_v1(p_batch_id,v_load,v_id);
END $fn$;

CREATE OR REPLACE FUNCTION public.reopen_packaging_load_v1(p_shipment_id uuid,p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid:=private.packaging_load_authorize_v1(true); v_ship private.packaging_load_shipments_v1; v_reason text:=left(nullif(btrim(p_reason),''),500);
BEGIN
 IF NOT coalesce(public.get_my_role() IN ('admin','manager'),false) THEN RAISE EXCEPTION 'Somente administradores e gerentes reabrem um carregamento.' USING ERRCODE='42501'; END IF;
 IF length(coalesce(v_reason,''))<5 THEN RAISE EXCEPTION 'Informe o motivo para reabrir o carregamento.' USING ERRCODE='22023'; END IF;
 UPDATE private.packaging_load_shipments_v1 s SET status='reaberto',reopened_by=auth.uid(),reopened_at=now(),reopened_reason=v_reason
 WHERE s.id=p_shipment_id AND s.sector_id=v_sector AND s.status='concluido' RETURNING * INTO v_ship;
 IF v_ship.id IS NULL THEN RAISE EXCEPTION 'Carregamento não encontrado ou já reaberto.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,entity_label,metadata,success)
 VALUES(auth.uid(),'packaging.load_reopened','promob_import_batches',v_ship.batch_id::text,v_ship.load_code,
  jsonb_build_object('shipment_id',v_ship.id,'trip',v_ship.trip,'reason',v_reason),true);
 RETURN jsonb_build_object('id',v_ship.id,'status',v_ship.status);
END $fn$;

REVOKE ALL ON FUNCTION private.packaging_load_authorize_v1(boolean),private.packaging_load_batch_v1(uuid,uuid),private.packaging_load_pieces_v1(uuid),
 public.get_packaging_load_lots_v1(text,integer),public.get_packaging_loads_v1(uuid),public.get_packaging_load_report_v1(uuid,text,uuid),
 public.complete_packaging_load_v1(uuid,text,jsonb),public.reopen_packaging_load_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_packaging_load_lots_v1(text,integer),public.get_packaging_loads_v1(uuid),public.get_packaging_load_report_v1(uuid,text,uuid),
 public.complete_packaging_load_v1(uuid,text,jsonb),public.reopen_packaging_load_v1(uuid,text) TO authenticated;
COMMIT;
