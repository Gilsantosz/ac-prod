BEGIN;
SET LOCAL lock_timeout='5s';

-- Lotes em operação, regra corrigida. A primeira versão só enxergava lote com apontamento da
-- Coleta na data. Na operação real o andamento também vem do arquivo oficial de faltantes e da
-- confirmação administrativa, sem apontamento por leitura: a lista ficava vazia. Agora entra
-- todo lote aberto na data (importado até o dia e ainda não concluído nem encerrado antes
-- dele) e todo lote com apontamento válido no dia. As células e os turnos com leitura no dia
-- continuam vindo dos apontamentos e podem faltar.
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
 ), lot AS (
  SELECT b.*,d.cells AS day_cells,
   (b.imported_at AT TIME ZONE 'America/Sao_Paulo')::date AS imported_day,
   (b.production_completed_at AT TIME ZONE 'America/Sao_Paulo')::date AS completed_day,
   (b.production_closed_at AT TIME ZONE 'America/Sao_Paulo')::date AS closed_day
  FROM sector_workspace.promob_import_batches b LEFT JOIN by_batch d ON d.batch_id=b.id
  WHERE nullif(btrim(b.general_lot_code),'') IS NOT NULL AND b.status IN('parsed','processed')
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'batch_id',b.id,'code',btrim(b.general_lot_code),'cells',coalesce(b.day_cells,'[]'::jsonb),
   'planned',greatest(coalesce(b.total_parts,0),0),
   'completed',least(greatest(coalesce(b.completed_parts,0),0),greatest(coalesce(b.total_parts,0),0)),
   'percent',round(least(greatest(coalesce(b.progress_percent,0),0),100),2),
   'customers',coalesce(l.customers,0),'orders',coalesce(l.orders,0),
   'customer',CASE WHEN l.customers=1 THEN l.customer END,
   'started_on',(l.started AT TIME ZONE 'America/Sao_Paulo')::date,
   'imported_on',b.imported_day,
   'completed_on',coalesce(b.closed_day,b.completed_day),
   'status',CASE WHEN b.production_closed_at IS NOT NULL THEN 'closed'
     WHEN b.production_completed_at IS NOT NULL THEN 'completed'
     WHEN coalesce(b.progress_percent,0)>0 OR coalesce(b.completed_parts,0)>0 OR b.day_cells IS NOT NULL THEN 'in_progress'
     ELSE 'scheduled' END
  ) ORDER BY btrim(b.general_lot_code),b.id),'[]'::jsonb) INTO result
 FROM lot b
 LEFT JOIN LATERAL (
  SELECT count(DISTINCT x.order_number) AS orders,count(DISTINCT nullif(btrim(x.customer_name),'')) AS customers,
   min(nullif(btrim(x.customer_name),'')) AS customer,min(x.actual_start) AS started
  FROM sector_workspace.production_lots x
  WHERE x.pcp_import_batch_id=b.id AND lower(coalesce(x.status,'')) NOT IN('cancelled','canceled')
 ) l ON true
 WHERE b.day_cells IS NOT NULL
  OR coalesce(b.total_parts,0)>0 AND b.imported_day<=p_date
   AND coalesce(b.closed_day,b.completed_day,CASE WHEN b.production_archived THEN b.imported_day END,p_date)>=p_date;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION private.report_lots_in_operation_v1(uuid,date) FROM PUBLIC,anon,authenticated;

-- Destinatário escolhido (WhatsApp e prévia): lote com leitura no dia passa pelas células e
-- turnos autorizados, como antes. Lote aberto sem leitura não tem célula para conferir: só
-- passa para quem recebe todas as células ativas do setor.
CREATE OR REPLACE FUNCTION public.report_recipient_manual_source_v3(
 p_actor uuid,p_sector uuid,p_profile uuid,p_contact uuid,p_date date,p_cells text[],p_shifts text[]
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb; lots jsonb; full_scope boolean;
BEGIN
 PERFORM private.telegram_service_guard();
 result:=public.report_recipient_manual_source_v2(p_actor,p_sector,p_profile,p_contact,p_date,p_cells,p_shifts);
 full_scope:=NOT EXISTS(SELECT 1 FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
  WHERE sc.sector_id=p_sector AND c.active AND NOT c.name=ANY(p_cells));
 SELECT coalesce(jsonb_agg((lot.value-'customer')||jsonb_build_object('cells',coalesce(scoped.cells,'[]'::jsonb)) ORDER BY lot.ordinality),'[]'::jsonb) INTO lots
 FROM jsonb_array_elements(private.report_lots_in_operation_v1(p_sector,p_date)) WITH ORDINALITY lot
 CROSS JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('cell',c.value->>'cell','shifts',s.shifts) ORDER BY c.ordinality) AS cells
  FROM jsonb_array_elements(lot.value->'cells') WITH ORDINALITY c
  CROSS JOIN LATERAL (
   SELECT jsonb_agg(sh.value ORDER BY sh.value) AS shifts FROM jsonb_array_elements_text(c.value->'shifts') sh WHERE sh.value=ANY(p_shifts)
  ) s
  WHERE s.shifts IS NOT NULL AND EXISTS(SELECT 1 FROM unnest(p_cells) permitted WHERE btrim(permitted)=c.value->>'cell')
 ) scoped
 WHERE scoped.cells IS NOT NULL OR full_scope AND jsonb_array_length(lot.value->'cells')=0;
 IF result IS NULL AND jsonb_array_length(lots)=0 THEN RETURN NULL; END IF;
 RETURN coalesce(result,jsonb_build_object('id',NULL,'revision',NULL,'updated_at',NULL,'report',NULL,
   'absences','[]'::jsonb,'absenceDetails',true))||jsonb_build_object('lots',lots);
END $$;
REVOKE ALL ON FUNCTION public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[]) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
