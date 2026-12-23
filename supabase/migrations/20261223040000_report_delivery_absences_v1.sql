-- Ausências nas mensagens automáticas do relatório de produção (Telegram e WhatsApp).
--
-- Até aqui as mensagens automáticas só liam o corpo salvo do relatório manual do dia:
--   * afastamento registrado depois do salvamento, ou em dia sem relatório salvo, não saía;
--   * a data de retorno registrada depois também não;
--   * a ausência vinda do RH saía como "ausência cadastrada", sem tipo nem retorno;
--   * o Telegram recebia só a contagem por célula e turno, sem o nome.
--
-- private.report_delivery_absences_v1 monta a lista do dia: as ausências do relatório salvo,
-- com as datas e o motivo atuais do afastamento, mais os afastamentos em aberto que o
-- relatório ainda não tinha. A ausência do RH ganha o tipo e, no afastamento, o retorno
-- (real ou previsto) de public.hr_absences. Nada é gravado.
--
-- public.telegram_manual_report_v2 e public.report_recipient_manual_source_v2 usam essa lista
-- e respondem mesmo sem relatório salvo quando há afastamento em aberto. As versões v1
-- continuam existindo e iguais: as funções publicadas chamam a v2 e voltam à v1 se ela
-- ainda não existir.
-- Revertível por supabase/rollbacks/20261223040000_report_delivery_absences_v1.sql
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE OR REPLACE FUNCTION private.report_delivery_absences_v1(p_sector uuid,p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $list$
DECLARE result jsonb;
BEGIN
 WITH saved AS (
  SELECT x.value item,x.ordinality n
  FROM private.manual_daily_reports r CROSS JOIN LATERAL jsonb_array_elements(coalesce(r.body->'absences','[]')) WITH ORDINALITY x
  WHERE r.sector_id=p_sector AND r.productive_date=p_date
 ), leaves AS (
  SELECT a.id::text id,a.body||jsonb_build_object('id',a.id,'started_on',a.started_on,'ended_on',a.ended_on) item
  FROM private.manual_daily_report_absences a
  WHERE a.sector_id=p_sector AND a.body->>'cancelled' IS DISTINCT FROM 'true' AND a.body->>'type'='afastamento'
   AND a.started_on<=p_date AND (a.ended_on IS NULL OR a.ended_on>p_date)
 ), merged AS (
  -- O afastamento já salvo no relatório fica com o retorno e o motivo atuais do cadastro.
  SELECT CASE WHEN l.id IS NULL THEN s.item ELSE s.item||jsonb_build_object('started_on',l.item->'started_on','ended_on',l.item->'ended_on','reason',coalesce(l.item->'reason',s.item->'reason')) END item,s.n
  FROM saved s LEFT JOIN leaves l ON l.id=s.item->>'id'
  UNION ALL
  SELECT l.item,1000000+row_number() OVER (ORDER BY l.item->>'name',l.id)
  FROM leaves l WHERE NOT EXISTS(SELECT 1 FROM saved s WHERE s.item->>'id'=l.id)
 ), enriched AS (
  SELECT CASE WHEN h.id IS NULL THEN m.item ELSE m.item||jsonb_build_object(
    'type',CASE h.type WHEN 'afastamento' THEN 'afastamento' WHEN 'falta_parcial' THEN 'parcial' ELSE 'falta' END,
    'started_on',(h.starts_at AT TIME ZONE 'America/Sao_Paulo')::date,
    'ended_on',CASE WHEN h.type='afastamento' THEN (coalesce(h.actual_return_at,h.expected_return_at) AT TIME ZONE 'America/Sao_Paulo')::date END) END item,m.n
  FROM merged m LEFT JOIN public.hr_absences h
   ON m.item->>'source'='hr_absence' AND h.sector_id=p_sector AND h.id::text=m.item->'source_refs'->0->>'id'
 )
 SELECT coalesce(jsonb_agg(item ORDER BY n),'[]') INTO result FROM enriched;
 RETURN result;
END $list$;
REVOKE ALL ON FUNCTION private.report_delivery_absences_v1(uuid,date) FROM PUBLIC,anon,authenticated;

-- Telegram: mesma projeção de produção da v1; as ausências vêm da lista do dia, com os
-- nomes só quando a agenda pede (p_details). Sem relatório salvo, responde se houver ausência.
CREATE OR REPLACE FUNCTION public.telegram_manual_report_v2(p_date date,p_details boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); result jsonb; list jsonb; projected jsonb;
BEGIN
 PERFORM private.telegram_service_guard();
 IF p_date IS NULL OR s IS NULL THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 result:=public.telegram_manual_report_v1(p_date);
 list:=private.report_delivery_absences_v1(s,p_date);
 IF result IS NULL AND jsonb_array_length(list)=0 THEN RETURN NULL; END IF;
 IF coalesce(p_details,false) THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('name',x.value->'name','reason',x.value->'reason','type',x.value->'type','cell_id',x.value->'cell_id','cell_name',x.value->'cell_name',
    'shift',x.value->'shift','hours',x.value->'hours','started_on',x.value->'started_on','ended_on',x.value->'ended_on') ORDER BY x.ordinality),'[]')
   INTO projected FROM jsonb_array_elements(list) WITH ORDINALITY x;
 ELSE
  SELECT coalesce(jsonb_agg(jsonb_build_object('cell_name',cell_name,'shift',shift,'type',type,'count',n)),'[]') INTO projected
  FROM (SELECT x->>'cell_name' cell_name,x->>'shift' shift,x->>'type' type,count(*) n FROM jsonb_array_elements(list) x GROUP BY 1,2,3) a;
 END IF;
 RETURN coalesce(result,jsonb_build_object('id',NULL,'revision',NULL,'updated_at',NULL,'report',NULL))
  ||jsonb_build_object('absences',projected,'absenceDetails',coalesce(p_details,false));
END $$;
REVOKE ALL ON FUNCTION public.telegram_manual_report_v2(date,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_manual_report_v2(date,boolean) TO service_role;

-- Destinatário escolhido (WhatsApp e prévia): mesmas conferências de escopo da v1, sobre a
-- lista do dia. Só passam as ausências das células e dos turnos autorizados.
CREATE OR REPLACE FUNCTION public.report_recipient_manual_source_v2(
 p_actor uuid,p_sector uuid,p_profile uuid,p_contact uuid,p_date date,p_cells text[],p_shifts text[]
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE allowed text[]; registry text[]; result jsonb; list jsonb; item jsonb; projected jsonb:='[]';
 canonical text; canonical_id uuid; candidates text[];
BEGIN
 PERFORM private.telegram_service_guard();
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 allowed:=public.report_message_recipient_cells_v1(p_actor,p_sector,p_profile,p_contact);
 IF p_cells IS NULL OR cardinality(p_cells) NOT BETWEEN 1 AND 100 OR NOT p_cells<@allowed
  OR array_position(p_cells,NULL) IS NOT NULL THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
 IF p_date IS NULL OR p_shifts IS NULL OR cardinality(p_shifts) NOT BETWEEN 1 AND 3
  OR array_position(p_shifts,NULL) IS NOT NULL OR NOT p_shifts<@ARRAY['1º Turno','2º Turno','3º Turno'] THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 result:=public.telegram_manual_report_v1(p_date);
 list:=private.report_delivery_absences_v1(p_sector,p_date);
 IF result IS NULL AND jsonb_array_length(list)=0 THEN RETURN NULL; END IF;
 registry:=ARRAY(SELECT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=p_sector AND c.active);
 FOR item IN SELECT value FROM jsonb_array_elements(list) LOOP
  IF NOT coalesce(item->>'shift'=ANY(p_shifts),false) THEN CONTINUE; END IF;
  canonical:=NULL; canonical_id:=NULL;
  IF nullif(item->>'cell_id','') IS NOT NULL THEN
   -- O ID informado manda; um ID de fora nunca cai no nome de exibição permitido.
   SELECT c.id,c.name INTO canonical_id,canonical FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
    WHERE c.id::text=item->>'cell_id' AND sc.sector_id=p_sector AND c.active;
  ELSE
   candidates:=ARRAY(SELECT name FROM unnest(registry) name WHERE private.recipient_report_cell_allowed_v1(item->>'cell_name',ARRAY[name],registry));
   IF cardinality(candidates)=1 THEN
    canonical:=candidates[1];
    SELECT c.id INTO canonical_id FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
     WHERE c.name=canonical AND sc.sector_id=p_sector AND c.active;
   END IF;
  END IF;
  IF canonical IS NULL OR NOT canonical=ANY(p_cells) THEN CONTINUE; END IF;
  projected:=projected||jsonb_build_array(jsonb_build_object(
   'name',item->'name','reason',item->'reason','type',item->'type','cell_id',canonical_id,'cell_name',canonical,
   'shift',item->'shift','hours',item->'hours','started_on',item->'started_on','ended_on',item->'ended_on'));
 END LOOP;
 IF result IS NULL AND jsonb_array_length(projected)=0 THEN RETURN NULL; END IF;
 RETURN coalesce(result,jsonb_build_object('id',NULL,'revision',NULL,'updated_at',NULL,'report',NULL))
  ||jsonb_build_object('absences',projected,'absenceDetails',true);
END $$;
REVOKE ALL ON FUNCTION public.report_recipient_manual_source_v2(uuid,uuid,uuid,uuid,date,text[],text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.report_recipient_manual_source_v2(uuid,uuid,uuid,uuid,date,text[],text[]) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
