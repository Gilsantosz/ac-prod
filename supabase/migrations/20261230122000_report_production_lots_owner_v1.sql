-- Relatório automático: a leitura dos lotes selecionados volta a ter o mesmo dono das funções que a chamam (30/12/2026).
--
-- Na produção, private.report_production_lots_v1 foi criada em 28/12 por outro papel do banco e só ele podia
-- executá-la. As fontes da mensagem automática (telegram_manual_report_v3 e report_recipient_manual_source_v3)
-- pertencem ao papel das migrações, então toda leitura parava em "permission denied" e o envio era barrado com
-- REPORT_MANUAL_SOURCE_UNAVAILABLE. A função é recriada igual, agora pelo papel das migrações. Nada é gravado.
-- Revertível por supabase/rollbacks/20261230122000_report_production_lots_owner_v1.sql
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DROP FUNCTION IF EXISTS private.report_production_lots_v1(uuid,date,jsonb);
CREATE FUNCTION private.report_production_lots_v1(p_sector uuid,p_date date,p_lots jsonb) RETURNS jsonb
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
REVOKE ALL ON FUNCTION private.report_production_lots_v1(uuid,date,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- As duas pontas têm de pertencer ao mesmo papel; senão a mensagem automática volta a falhar em silêncio.
DO $check$
BEGIN
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['public.telegram_manual_report_v3(date,boolean)','public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[])']) caller
   WHERE NOT has_function_privilege((SELECT proowner FROM pg_proc WHERE oid=caller::regprocedure),'private.report_production_lots_v1(uuid,date,jsonb)','EXECUTE')) THEN
  RAISE EXCEPTION 'REPORT_PRODUCTION_LOTS_OWNER_MISMATCH'; END IF;
END $check$;
COMMIT;
