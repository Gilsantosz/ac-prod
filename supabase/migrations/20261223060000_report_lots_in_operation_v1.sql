BEGIN;
SET LOCAL lock_timeout='5s';

-- Lotes em operação no dia. O cartão "Lotes em operação" do relatório manual era só texto
-- digitado; agora vem dos apontamentos: lote geral com apontamento válido na data, as células
-- e os turnos em que rodou e o andamento atual do lote. Lê as visões do setor selecionado.
CREATE OR REPLACE FUNCTION private.report_lots_in_operation_v1(p_sector uuid,p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF p_sector IS NULL OR p_date IS NULL OR private.ws_requested_sector() IS DISTINCT FROM p_sector THEN
  RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING ERRCODE='42501';
 END IF;
 WITH day AS (
  SELECT e.pcp_import_batch_id AS batch_id,btrim(e.cell) AS cell,e.shift
  FROM sector_workspace.production_entries e
  WHERE e.date=p_date AND e.pcp_import_batch_id IS NOT NULL AND coalesce(e.approval_status,'valid')='valid'
   AND nullif(btrim(e.cell),'') IS NOT NULL AND e.shift IN('1º Turno','2º Turno','3º Turno')
  GROUP BY 1,2,3
 ), by_cell AS (
  SELECT batch_id,cell,jsonb_agg(shift ORDER BY shift) AS shifts FROM day GROUP BY 1,2
 ), by_batch AS (
  SELECT batch_id,jsonb_agg(jsonb_build_object('cell',cell,'shifts',shifts) ORDER BY cell) AS cells FROM by_cell GROUP BY 1
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'batch_id',b.id,'code',btrim(b.general_lot_code),'cells',d.cells,
   'planned',greatest(coalesce(b.total_parts,0),0),
   'completed',least(greatest(coalesce(b.completed_parts,0),0),greatest(coalesce(b.total_parts,0),0)),
   'percent',round(least(greatest(coalesce(b.progress_percent,0),0),100),2),
   'customers',coalesce(l.customers,0),'orders',coalesce(l.orders,0),
   'customer',CASE WHEN l.customers=1 THEN l.customer END,
   'started_on',(l.started AT TIME ZONE 'America/Sao_Paulo')::date,
   'completed_on',(b.production_completed_at AT TIME ZONE 'America/Sao_Paulo')::date,
   'status',CASE WHEN b.production_closed_at IS NOT NULL THEN 'closed'
     WHEN b.production_completed_at IS NOT NULL THEN 'completed' ELSE 'in_progress' END
  ) ORDER BY btrim(b.general_lot_code),b.id),'[]'::jsonb) INTO result
 FROM by_batch d
 JOIN sector_workspace.promob_import_batches b ON b.id=d.batch_id
 LEFT JOIN LATERAL (
  SELECT count(DISTINCT x.order_number) AS orders,count(DISTINCT nullif(btrim(x.customer_name),'')) AS customers,
   min(nullif(btrim(x.customer_name),'')) AS customer,min(x.actual_start) AS started
  FROM sector_workspace.production_lots x
  WHERE x.pcp_import_batch_id=b.id AND lower(coalesce(x.status,'')) NOT IN('cancelled','canceled')
 ) l ON true
 WHERE nullif(btrim(b.general_lot_code),'') IS NOT NULL;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION private.report_lots_in_operation_v1(uuid,date) FROM PUBLIC,anon,authenticated;

-- Tela do relatório manual: mesma permissão de leitura do relatório.
CREATE OR REPLACE FUNCTION public.get_manual_report_lots_v1(p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); profile record; allowed boolean;
BEGIN
 SELECT p.role,p.permissions,p.active INTO profile FROM public.profiles p WHERE p.id=actor;
 allowed:=profile.role='admin' OR CASE WHEN profile.permissions ? 'view_daily_summary'
  THEN profile.permissions->'view_daily_summary'='true'::jsonb ELSE profile.permissions->'view_dashboards'='true'::jsonb END;
 IF actor IS NULL OR profile.active IS DISTINCT FROM true OR s IS NULL OR NOT coalesce(allowed,false) OR NOT private.sector_can_read(s) THEN
  RAISE EXCEPTION 'MANUAL_REPORT_ACCESS_DENIED' USING ERRCODE='42501';
 END IF;
 IF p_date IS NULL OR p_date<'2000-01-01' OR p_date>'2100-12-31' THEN RAISE EXCEPTION 'MANUAL_REPORT_INVALID'; END IF;
 RETURN jsonb_build_object('sector_id',s,'date',p_date,'lots',private.report_lots_in_operation_v1(s,p_date));
END $$;
REVOKE ALL ON FUNCTION public.get_manual_report_lots_v1(date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_manual_report_lots_v1(date) TO authenticated;

-- Telegram: o que a v2 já devolve (relatório salvo e ausências) mais os lotes do dia.
-- O nome do cliente não sai do sistema: a mensagem leva só a quantidade de clientes.
CREATE OR REPLACE FUNCTION public.telegram_manual_report_v3(p_date date,p_details boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); result jsonb; lots jsonb;
BEGIN
 PERFORM private.telegram_service_guard();
 IF p_date IS NULL OR s IS NULL THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 result:=public.telegram_manual_report_v2(p_date,p_details);
 SELECT coalesce(jsonb_agg(x.value-'customer' ORDER BY x.ordinality),'[]'::jsonb) INTO lots
  FROM jsonb_array_elements(private.report_lots_in_operation_v1(s,p_date)) WITH ORDINALITY x;
 IF result IS NULL AND jsonb_array_length(lots)=0 THEN RETURN NULL; END IF;
 RETURN coalesce(result,jsonb_build_object('id',NULL,'revision',NULL,'updated_at',NULL,'report',NULL,
   'absences','[]'::jsonb,'absenceDetails',coalesce(p_details,false)))||jsonb_build_object('lots',lots);
END $$;
REVOKE ALL ON FUNCTION public.telegram_manual_report_v3(date,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_manual_report_v3(date,boolean) TO service_role;

-- Destinatário escolhido (WhatsApp e prévia): a v2 faz todas as conferências de setor,
-- destinatário, células e turnos antes de qualquer leitura. Só passam os lotes que rodaram
-- nas células e nos turnos autorizados, e só essas células aparecem.
CREATE OR REPLACE FUNCTION public.report_recipient_manual_source_v3(
 p_actor uuid,p_sector uuid,p_profile uuid,p_contact uuid,p_date date,p_cells text[],p_shifts text[]
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb; lots jsonb;
BEGIN
 PERFORM private.telegram_service_guard();
 result:=public.report_recipient_manual_source_v2(p_actor,p_sector,p_profile,p_contact,p_date,p_cells,p_shifts);
 SELECT coalesce(jsonb_agg((lot.value-'customer')||jsonb_build_object('cells',scoped.cells) ORDER BY lot.ordinality),'[]'::jsonb) INTO lots
 FROM jsonb_array_elements(private.report_lots_in_operation_v1(p_sector,p_date)) WITH ORDINALITY lot
 CROSS JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('cell',c.value->>'cell','shifts',s.shifts) ORDER BY c.ordinality) AS cells
  FROM jsonb_array_elements(lot.value->'cells') WITH ORDINALITY c
  CROSS JOIN LATERAL (
   SELECT jsonb_agg(sh.value ORDER BY sh.value) AS shifts FROM jsonb_array_elements_text(c.value->'shifts') sh WHERE sh.value=ANY(p_shifts)
  ) s
  WHERE s.shifts IS NOT NULL AND EXISTS(SELECT 1 FROM unnest(p_cells) permitted WHERE btrim(permitted)=c.value->>'cell')
 ) scoped
 WHERE scoped.cells IS NOT NULL;
 IF result IS NULL AND jsonb_array_length(lots)=0 THEN RETURN NULL; END IF;
 RETURN coalesce(result,jsonb_build_object('id',NULL,'revision',NULL,'updated_at',NULL,'report',NULL,
   'absences','[]'::jsonb,'absenceDetails',true))||jsonb_build_object('lots',lots);
END $$;
REVOKE ALL ON FUNCTION public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[]) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
