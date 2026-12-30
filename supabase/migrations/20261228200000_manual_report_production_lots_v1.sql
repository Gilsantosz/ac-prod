-- Relatório manual: lotes marcados como "houve produção" chegam às mensagens automáticas (28/12/2026).
--   O relatório salvo guarda productionLots (código e id de cada lote marcado no cartão Lotes em operação).
--   As fontes v3 do Telegram e do WhatsApp passam a devolver productionLots, só com os códigos que já estão
--   na lista de lotes que cada uma entrega: o escopo de quem recebe é o mesmo dos lotes. A mensagem mostra
--   esses lotes num bloco próprio, com o percentual, o produzido e o que falta.
-- Reversão: supabase/rollbacks/20261228200000_manual_report_production_lots_v1.sql
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

DO $guard$ BEGIN
 IF to_regprocedure('public.telegram_manual_report_v3(date,boolean)') IS NULL
  OR to_regprocedure('public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[])') IS NULL
  OR to_regclass('private.manual_daily_reports') IS NULL THEN RAISE EXCEPTION 'PRODUCTION_LOTS_SOURCE_MISSING'; END IF;
END $guard$;

-- Códigos marcados no relatório salvo do dia, na ordem em que foram marcados, sem repetir e só os que
-- estão na lista de lotes já autorizada para quem recebe.
CREATE OR REPLACE FUNCTION private.report_production_lots_v1(p_sector uuid,p_date date,p_lots jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('code',x.code) ORDER BY x.first),'[]'::jsonb) FROM (
  SELECT btrim(regexp_replace(p.value->>'code','\s+',' ','g')) AS code,min(p.ordinality) AS first
  FROM private.manual_daily_reports r
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.body->'productionLots')='array' THEN r.body->'productionLots' ELSE '[]'::jsonb END) WITH ORDINALITY p
  WHERE r.sector_id=p_sector AND r.productive_date=p_date AND jsonb_typeof(p.value)='object'
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_lots)='array' THEN p_lots ELSE '[]'::jsonb END) l
    WHERE l.value->>'code'=btrim(regexp_replace(p.value->>'code','\s+',' ','g')))
  GROUP BY 1) x;
$$;
REVOKE ALL ON FUNCTION private.report_production_lots_v1(uuid,date,jsonb) FROM PUBLIC,anon,authenticated;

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
   'absences','[]'::jsonb,'absenceDetails',coalesce(p_details,false)))||jsonb_build_object('lots',lots,'productionLots',private.report_production_lots_v1(s,p_date,lots));
END $$;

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
   'absences','[]'::jsonb,'absenceDetails',true))||jsonb_build_object('lots',lots,'productionLots',private.report_production_lots_v1(p_sector,p_date,lots));
END $$;
REVOKE ALL ON FUNCTION public.telegram_manual_report_v3(date,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_manual_report_v3(date,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[]) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
