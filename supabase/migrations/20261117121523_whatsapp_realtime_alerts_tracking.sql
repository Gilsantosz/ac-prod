-- WhatsApp em tempo real: alertas do sistema e acompanhamento de lote, pedido
-- ou peça, agrupados a cada 15 minutos sobre a mesma fila segura dos
-- agendamentos (claim -> freeze -> autorização -> gateway).
-- * system_alerts: alertas criados desde a execução anterior (no máximo 2 h),
--   filtrados pelos tipos e severidades escolhidos e pelas células do contato.
-- * item_tracking: progresso por etapa; só envia quando o texto muda.
BEGIN;
DO $guard$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.whatsapp_report_schedules_v1(text,uuid,uuid,jsonb)'::regprocedure)<>'805a0dadba1d8d5347628dd93a52e99e' THEN RAISE EXCEPTION 'WHATSAPP_SCHEDULE_SOURCE_DRIFT'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.whatsapp_next_run(jsonb,timestamptz)'::regprocedure)<>'c36713a9ce80a3b78459c741ef324f02' THEN RAISE EXCEPTION 'WHATSAPP_NEXT_RUN_SOURCE_DRIFT'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.whatsapp_report_run_v1(text,uuid,uuid,jsonb)'::regprocedure)<>'9d16167444e58e7786a160381d3b9317' THEN RAISE EXCEPTION 'WHATSAPP_RUN_SOURCE_DRIFT'; END IF;
END $guard$;

ALTER TABLE private.whatsapp_report_schedules DROP CONSTRAINT whatsapp_report_schedules_config_check;
ALTER TABLE private.whatsapp_report_schedules ADD CONSTRAINT whatsapp_report_schedules_config_check
 CHECK(config->>'reportType' IN('daily_production','production_goals','production_alerts','lot_progress','system_alerts','item_tracking'));
ALTER TABLE private.whatsapp_report_schedules DROP CONSTRAINT whatsapp_report_schedules_config_check1;
ALTER TABLE private.whatsapp_report_schedules ADD CONSTRAINT whatsapp_report_schedules_config_check1
 CHECK(config->>'frequency' IN('once','daily','weekly','every_15_minutes'));

-- Valida o que cada envio em tempo real pode conter. Itens acompanhados precisam
-- existir no setor do pedido (as views sector_workspace usam o cabeçalho).
CREATE FUNCTION private.whatsapp_realtime_config_guard(p_sector uuid,c jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE realtime boolean:=c->>'reportType' IN('system_alerts','item_tracking'); t jsonb:=c->'tracking'; found boolean;
BEGIN
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 IF realtime IS DISTINCT FROM (c->>'frequency'='every_15_minutes') THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 IF c->>'reportType'='system_alerts' THEN
  IF jsonb_typeof(c->'alertSeverities') IS DISTINCT FROM 'array' OR jsonb_array_length(c->'alertSeverities') NOT BETWEEN 1 AND 3
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(c->'alertSeverities') x WHERE jsonb_typeof(x)<>'string' OR x#>>'{}' NOT IN('critical','high','warning'))
   OR jsonb_typeof(c->'alertTypes') IS DISTINCT FROM 'array' OR jsonb_array_length(c->'alertTypes') NOT BETWEEN 1 AND 20
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(c->'alertTypes') x WHERE jsonb_typeof(x)<>'string' OR x#>>'{}' !~ '^[a-z][a-z_]{2,40}$')
  THEN RAISE EXCEPTION 'REPORT_ALERTS_SELECTION_INVALID'; END IF;
 ELSIF c ? 'alertSeverities' OR c ? 'alertTypes' THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 IF c->>'reportType'='item_tracking' THEN
  IF jsonb_typeof(t) IS DISTINCT FROM 'object' OR t->>'kind' NOT IN('batch','order','piece')
   OR t->>'kind' IN('batch','order') AND coalesce(t->>'batchId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR t->>'kind'='order' AND length(btrim(coalesce(t->>'orderNumber',''))) NOT BETWEEN 1 AND 80
   OR t->>'kind'='piece' AND coalesce(t->>'pieceId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR length(coalesce(t->>'label','')) NOT BETWEEN 1 AND 160
  THEN RAISE EXCEPTION 'REPORT_TRACKING_INVALID'; END IF;
  found:=CASE t->>'kind'
   WHEN 'batch' THEN EXISTS(SELECT 1 FROM sector_workspace.promob_import_batches b WHERE b.id=(t->>'batchId')::uuid)
   WHEN 'order' THEN EXISTS(SELECT 1 FROM sector_workspace.production_lots l WHERE l.pcp_import_batch_id=(t->>'batchId')::uuid AND l.order_number=t->>'orderNumber')
   ELSE EXISTS(SELECT 1 FROM sector_workspace.production_pieces p WHERE p.id=(t->>'pieceId')::uuid) END;
  IF NOT found THEN RAISE EXCEPTION 'REPORT_TRACKING_NOT_FOUND'; END IF;
 ELSIF c ? 'tracking' THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
END $$;

DO $patch$
DECLARE definition text;
BEGIN
 SELECT pg_get_functiondef('public.whatsapp_report_schedules_v1(text,uuid,uuid,jsonb)'::regprocedure) INTO definition;
 definition:=replace(definition,
  $o$c->>'reportType' NOT IN('daily_production','production_goals','production_alerts','lot_progress') OR c->>'frequency' NOT IN('once','daily','weekly')$o$,
  $n$c->>'reportType' NOT IN('daily_production','production_goals','production_alerts','lot_progress','system_alerts','item_tracking') OR c->>'frequency' NOT IN('once','daily','weekly','every_15_minutes')$n$);
 definition:=replace(definition,
  $o$ -- A recipient may have been disabled since the schedule was created.$o$,
  $n$ PERFORM private.whatsapp_realtime_config_guard(p_sector,c);
 -- A recipient may have been disabled since the schedule was created.$n$);
 -- Janelas sem novidade (a cada 15 min) não ocupam o histórico de execuções.
 definition:=replace(definition,
  $o$WHERE actor_id=p_actor AND sector_id=p_sector AND parent_id IS NULL ORDER BY scheduled_for DESC LIMIT 50$o$,
  $n$WHERE actor_id=p_actor AND sector_id=p_sector AND parent_id IS NULL AND NOT (status='skipped' AND config->>'frequency'='every_15_minutes') ORDER BY scheduled_for DESC LIMIT 50$n$);
 EXECUTE definition;
 IF (SELECT prosrc NOT LIKE '%every_15_minutes%' OR prosrc NOT LIKE '%whatsapp_realtime_config_guard%' OR prosrc NOT LIKE '%status=''skipped'' AND config%' FROM pg_proc WHERE oid='public.whatsapp_report_schedules_v1(text,uuid,uuid,jsonb)'::regprocedure) THEN RAISE EXCEPTION 'WHATSAPP_SCHEDULE_PATCH_TARGET'; END IF;

 SELECT pg_get_functiondef('private.whatsapp_next_run(jsonb,timestamptz)'::regprocedure) INTO definition;
 definition:=replace(definition,
  $o$BEGIN
 IF c->>'timeLocal'$o$,
  $n$BEGIN
 -- Janelas fixas de 15 minutos alinhadas ao relógio (00, 15, 30, 45).
 IF c->>'frequency'='every_15_minutes' THEN RETURN date_bin(interval '15 minutes',after_time,timestamptz '2000-01-01 00:00:00+00')+interval '15 minutes'; END IF;
 IF c->>'timeLocal'$n$);
 EXECUTE definition;
 IF (SELECT prosrc NOT LIKE '%every_15_minutes%' FROM pg_proc WHERE oid='private.whatsapp_next_run(jsonb,timestamptz)'::regprocedure) THEN RAISE EXCEPTION 'WHATSAPP_NEXT_RUN_PATCH_TARGET'; END IF;

 SELECT pg_get_functiondef('public.whatsapp_report_run_v1(text,uuid,uuid,jsonb)'::regprocedure) INTO definition;
 definition:=replace(definition,
  $o$  ELSIF r.status='preparing' THEN
   UPDATE private.whatsapp_report_runs SET draft=p_body->'draft'$o$,
  $n$  ELSIF r.status='preparing' AND r.config->>'reportType'='item_tracking' AND (
    -- Acompanhamento só envia quando alguma etapa mudou desde a última entrega.
    SELECT x.draft->>'text' FROM private.whatsapp_report_runs x
    WHERE x.schedule_id=r.schedule_id AND x.target_key=r.target_key AND x.id<>r.id AND x.draft IS NOT NULL
     AND x.status IN('queued','sending','sent','unknown') ORDER BY x.scheduled_for DESC LIMIT 1) IS NOT DISTINCT FROM draft->>'text' THEN
   UPDATE private.whatsapp_report_runs SET status='skipped',error='REPORT_NO_CHANGES',updated_at=now() WHERE id=r.id RETURNING * INTO r;
  ELSIF r.status='preparing' THEN
   UPDATE private.whatsapp_report_runs SET draft=p_body->'draft'$n$);
 EXECUTE definition;
 IF (SELECT prosrc NOT LIKE '%REPORT_NO_CHANGES%' FROM pg_proc WHERE oid='public.whatsapp_report_run_v1(text,uuid,uuid,jsonb)'::regprocedure) THEN RAISE EXCEPTION 'WHATSAPP_RUN_PATCH_TARGET'; END IF;
END $patch$;

-- Fonte autorizada de uma entrega em tempo real. Tudo vem da execução congelada
-- (agendamento, destinatário, células); o navegador não informa parâmetros.
CREATE FUNCTION public.whatsapp_realtime_source_v1(p_run uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r private.whatsapp_report_runs; cells text[]; registry text[]; from_at timestamptz; t jsonb; sector_name text;
 total bigint; alerts jsonb; stages jsonb; planned bigint; completed bigint; identity jsonb;
BEGIN
 PERFORM private.telegram_service_guard();
 SELECT * INTO r FROM private.whatsapp_report_runs WHERE id=p_run;
 IF r.id IS NULL OR r.parent_id IS NULL OR r.draft IS NOT NULL OR r.status<>'preparing' THEN RAISE EXCEPTION 'REPORT_RUN_NOT_READY'; END IF;
 IF private.ws_requested_sector() IS DISTINCT FROM r.sector_id THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 PERFORM private.whatsapp_run_guard(r);
 cells:=ARRAY(SELECT jsonb_array_elements_text(r.target->'cells'));
 SELECT s.name INTO sector_name FROM public.sectors s WHERE s.id=r.sector_id AND s.active;
 IF sector_name IS NULL OR cardinality(cells)=0 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
 IF r.config->>'reportType'='system_alerts' THEN
  -- Janela contígua desde a execução anterior; limite de 2 h evita enxurrada.
  from_at:=greatest(r.scheduled_for-interval '2 hours',coalesce((SELECT max(x.scheduled_for) FROM private.whatsapp_report_runs x
   WHERE x.schedule_id=r.schedule_id AND x.parent_id IS NULL AND x.scheduled_for<r.scheduled_for),r.scheduled_for-interval '15 minutes'));
  WITH matched AS MATERIALIZED (
   SELECT a.id,a.severity,a.cell,a.message,a.created_at,a.occurrence_count,a.metadata->>'type' kind,a.metadata->>'rule_name' rule_name
   FROM sector_workspace.alert_logs a
   WHERE a.created_at>from_at AND a.created_at<=r.scheduled_for AND a.cell=ANY(cells)
    AND a.severity IN(SELECT jsonb_array_elements_text(r.config->'alertSeverities'))
    AND a.metadata->>'type' IN(SELECT jsonb_array_elements_text(r.config->'alertTypes')))
  SELECT (SELECT count(*) FROM matched),coalesce((SELECT jsonb_agg(jsonb_build_object('severity',m.severity,'type',m.kind,'ruleName',m.rule_name,'cell',m.cell,
    'message',left(m.message,400),'createdAt',m.created_at,'occurrences',coalesce(m.occurrence_count,1)) ORDER BY
    CASE m.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,m.created_at,m.id)
   FROM (SELECT * FROM matched ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,created_at,id LIMIT 25) m),'[]')
  INTO total,alerts;
  RETURN jsonb_build_object('kind','system_alerts','sectorName',sector_name,'from',from_at,'to',r.scheduled_for,'total',total,'alerts',alerts);
 ELSIF r.config->>'reportType'='item_tracking' THEN
  -- O roteiro atravessa todas as células: exige o mesmo escopo total do COMETA.
  registry:=ARRAY(SELECT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=r.sector_id AND c.active);
  IF cardinality(registry)=0 OR NOT registry<@cells THEN RAISE EXCEPTION 'REPORT_LOT_FULL_SCOPE_REQUIRED'; END IF;
  t:=r.config->'tracking';
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.whatsapp_tracked_pieces(id uuid,status text,current_stage text,piece_code text,piece_name text,lot_code text,order_number text,steps text[],done text[]) ON COMMIT DROP;
  TRUNCATE pg_temp.whatsapp_tracked_pieces;
  INSERT INTO pg_temp.whatsapp_tracked_pieces
  SELECT p.id,p.status,p.current_stage,p.piece_code,p.piece_name,coalesce(l.lot_code,p.lot_code),coalesce(l.order_number,p.order_number),
   CASE WHEN cardinality(coalesce(p.route_steps,'{}'::text[]))>0 THEN p.route_steps ELSE array_remove(ARRAY[
    CASE WHEN p.requires_cut THEN 'cut' END,CASE WHEN p.requires_edge THEN 'edge' END,CASE WHEN p.requires_cnc THEN 'cnc' END,
    CASE WHEN p.requires_joinery OR p.manual_joinery THEN 'joinery' END,CASE WHEN p.requires_separation THEN 'separation' END,
    CASE WHEN p.requires_packaging THEN 'packaging' END],NULL) END,
   coalesce(p.completed_steps,'{}'::text[])
  FROM sector_workspace.production_pieces p LEFT JOIN sector_workspace.production_lots l ON l.id=p.lot_id
  WHERE NOT coalesce(p.is_replacement,false) AND lower(coalesce(p.status,'')) NOT IN('cancelled','canceled','replaced')
   AND CASE t->>'kind' WHEN 'piece' THEN p.id=(t->>'pieceId')::uuid
    WHEN 'order' THEN p.pcp_import_batch_id=(t->>'batchId')::uuid AND coalesce(l.order_number,p.order_number)=t->>'orderNumber'
    ELSE p.pcp_import_batch_id=(t->>'batchId')::uuid END
  LIMIT 20001;
  SELECT count(*),count(*) FILTER(WHERE cardinality(steps)>0 AND steps<@done OR lower(coalesce(status,'')) IN('completed','packed','inspected','ready_for_shipping','shipped'))
   INTO planned,completed FROM pg_temp.whatsapp_tracked_pieces;
  IF planned>20000 THEN RAISE EXCEPTION 'REPORT_LOT_REPORT_TOO_LARGE'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('code',x.step,'name',coalesce((SELECT rs.name FROM public.routing_steps rs WHERE rs.code=x.step ORDER BY rs.sequence NULLS LAST LIMIT 1),x.step),
    'required',x.required,'completed',x.done) ORDER BY x.pos,x.step),'[]') INTO stages
  FROM (SELECT s.step,min(s.pos) pos,count(*) required,count(*) FILTER(WHERE s.step=ANY(w.done)) done
   FROM pg_temp.whatsapp_tracked_pieces w,unnest(w.steps) WITH ORDINALITY s(step,pos) GROUP BY s.step) x;
  identity:=CASE t->>'kind'
   WHEN 'batch' THEN jsonb_build_object('kind','batch','lotCode',(SELECT b.general_lot_code FROM sector_workspace.promob_import_batches b WHERE b.id=(t->>'batchId')::uuid))
   WHEN 'order' THEN jsonb_build_object('kind','order','orderNumber',t->>'orderNumber','lotCode',(SELECT b.general_lot_code FROM sector_workspace.promob_import_batches b WHERE b.id=(t->>'batchId')::uuid))
   ELSE (SELECT jsonb_build_object('kind','piece','pieceCode',w.piece_code,'pieceName',w.piece_name,'lotCode',w.lot_code,'orderNumber',w.order_number,
     'status',w.status,'currentStage',coalesce((SELECT rs.name FROM public.routing_steps rs WHERE rs.code=w.current_stage LIMIT 1),w.current_stage))
    FROM pg_temp.whatsapp_tracked_pieces w LIMIT 1) END;
  RETURN jsonb_build_object('kind','item_tracking','sectorName',sector_name,'item',identity,'planned',planned,'completed',completed,'stages',stages);
 END IF;
 RAISE EXCEPTION 'REPORT_TYPE_INVALID';
END $$;

-- Busca para escolher o lote, pedido ou peça a acompanhar, só no setor ativo.
CREATE FUNCTION public.whatsapp_tracking_search_v1(p_actor uuid,p_sector uuid,p_query text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE q text:=lower(btrim(coalesce(p_query,'')));
BEGIN
 PERFORM private.telegram_actor_guard(p_actor,p_sector);
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 IF length(q) NOT BETWEEN 2 AND 60 THEN RAISE EXCEPTION 'REPORT_TRACKING_QUERY_INVALID'; END IF;
 RETURN jsonb_build_object(
  'batches',coalesce((SELECT jsonb_agg(jsonb_build_object('kind','batch','batchId',b.id,'label','Lote '||b.general_lot_code) ORDER BY b.general_lot_code) FROM (
   SELECT id,general_lot_code FROM sector_workspace.promob_import_batches WHERE NOT coalesce(production_archived,false)
    AND lower(left(general_lot_code,length(q)))=q ORDER BY general_lot_code LIMIT 8) b),'[]'),
  'orders',coalesce((SELECT jsonb_agg(jsonb_build_object('kind','order','batchId',o.batch_id,'orderNumber',o.order_number,'label','Pedido '||o.order_number||' · Lote '||o.general_lot_code) ORDER BY o.order_number,o.general_lot_code) FROM (
   SELECT DISTINCT l.pcp_import_batch_id batch_id,l.order_number,b.general_lot_code FROM sector_workspace.production_lots l
    JOIN sector_workspace.promob_import_batches b ON b.id=l.pcp_import_batch_id
   WHERE lower(left(l.order_number,length(q)))=q AND lower(coalesce(l.status,'')) NOT IN('cancelled','canceled') AND NOT coalesce(b.production_archived,false)
   ORDER BY l.order_number,b.general_lot_code LIMIT 8) o),'[]'),
  'pieces',coalesce((SELECT jsonb_agg(jsonb_build_object('kind','piece','pieceId',p.id,'label','Peça '||coalesce(p.piece_code,p.piece_uid)||coalesce(' · '||left(p.piece_name,60),'')) ORDER BY p.piece_code) FROM (
   SELECT id,piece_code,piece_uid,piece_name FROM sector_workspace.production_pieces
   WHERE (upper(piece_uid)=upper(q) OR upper(traceability_code)=upper(q) OR upper(piece_code)=upper(q)) AND NOT coalesce(is_replacement,false) LIMIT 8) p),'[]'));
END $$;

REVOKE ALL ON FUNCTION private.whatsapp_realtime_config_guard(uuid,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_realtime_source_v1(uuid),public.whatsapp_tracking_search_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_realtime_source_v1(uuid),public.whatsapp_tracking_search_v1(uuid,uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
