-- Contador do sino de Alertas MES. O sino chamava a listagem completa
-- (get_mes_dashboard_alerts_v1) só para contar pendências: ~560 ms por página
-- aberta, lendo todos os alertas do setor e montando metadados de cada um.
-- A contagem é a mesma linha a linha (resolved falso ou nulo, sem outros
-- filtros) e roda como o usuário, com as mesmas regras de leitura; o predicado
-- explícito usa o índice parcial idx_alert_logs_active_triggered_at.
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='20s';

CREATE FUNCTION public.get_active_mes_alert_count_v1()
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
 SELECT count(*) FROM sector_workspace.alert_logs a
 WHERE (a.resolved IS FALSE OR a.resolved IS NULL)
$function$;

REVOKE ALL ON FUNCTION public.get_active_mes_alert_count_v1() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_active_mes_alert_count_v1() TO authenticated, service_role;
