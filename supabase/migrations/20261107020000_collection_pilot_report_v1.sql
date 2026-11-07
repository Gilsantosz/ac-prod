-- Validação do piloto da coleta: relatório somente leitura com o tempo de cada
-- leitura (coletor -> decisão gravada), por hora, por posto e por segundo.
-- Fica no schema private, sem EXECUTE para anon/authenticated/service_role:
-- é lido pelo painel de validação via conexão administrativa do Supabase.
SET LOCAL lock_timeout='3s';
CREATE OR REPLACE FUNCTION private.collection_pilot_report_v1(
  p_from timestamptz, p_to timestamptz, p_sla_ms integer DEFAULT 1000)
RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'pg_catalog'
AS $$
WITH r AS MATERIALIZED (
  SELECT c.id, c.captured_at_client, c.received_at_db, c.decision_committed_at, c.projected_at,
    c.source_mode, c.cell_id, c.machine_id, c.device_id,
    coalesce(c.resultado->>'decision', c.resultado->>'status', c.status_sincronizacao) AS decision,
    c.dead_lettered_at,
    extract(epoch FROM c.decision_committed_at - c.captured_at_client)*1000 AS total_ms,
    extract(epoch FROM c.received_at_db - c.captured_at_client)*1000 AS network_ms,
    extract(epoch FROM c.decision_committed_at - c.received_at_db)*1000 AS server_ms,
    extract(epoch FROM c.projected_at - c.decision_committed_at)*1000 AS panel_ms
  FROM public.coletas_producao c
  WHERE c.pipeline_version = 3
    AND c.received_at_db >= p_from AND c.received_at_db < p_to
), live AS MATERIALIZED (
  SELECT * FROM r WHERE source_mode IS DISTINCT FROM 'offline_replay' AND decision_committed_at IS NOT NULL
), names AS MATERIALIZED (
  SELECT r.id,
    coalesce(cl.name, 'Sem célula') AS cell_name,
    coalesce(m.name, 'Sem máquina') AS machine_name
  FROM r LEFT JOIN public.cells cl ON cl.id = r.cell_id
  LEFT JOIN public.production_machines m ON m.id = r.machine_id
), per_second AS MATERIALIZED (
  SELECT date_trunc('second', received_at_db) AS s, count(*) AS n FROM r GROUP BY 1
)
SELECT jsonb_build_object(
  'period', jsonb_build_object('from', p_from, 'to', p_to, 'sla_ms', p_sla_ms, 'timezone', 'America/Sao_Paulo'),
  'summary', (SELECT jsonb_build_object(
      'readings', (SELECT count(*) FROM r),
      'live_decided', count(*),
      'offline_replay', (SELECT count(*) FROM r WHERE source_mode = 'offline_replay'),
      'not_decided', (SELECT count(*) FROM r WHERE decision_committed_at IS NULL),
      'dead_lettered', (SELECT count(*) FROM r WHERE dead_lettered_at IS NOT NULL),
      'approved', count(*) FILTER (WHERE decision = 'approved'),
      'duplicated', count(*) FILTER (WHERE decision = 'duplicated'),
      'rejected', count(*) FILTER (WHERE decision IN ('rejected','blocked')),
      'within_sla', count(*) FILTER (WHERE total_ms <= p_sla_ms),
      'within_sla_pct', round(100.0 * count(*) FILTER (WHERE total_ms <= p_sla_ms) / nullif(count(*), 0), 2),
      'clock_skew_negative', count(*) FILTER (WHERE total_ms < 0),
      'total_p50', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY total_ms)::numeric),
      'total_p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms)::numeric),
      'total_p99', round(percentile_cont(0.99) WITHIN GROUP (ORDER BY total_ms)::numeric),
      'total_max', round(max(total_ms)::numeric),
      'network_p50', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY network_ms)::numeric),
      'network_p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY network_ms)::numeric),
      'server_p50', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY server_ms)::numeric),
      'server_p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY server_ms)::numeric),
      'panel_p50', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY panel_ms)::numeric),
      'panel_p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY panel_ms)::numeric),
      'devices', count(DISTINCT device_id),
      'max_per_second', (SELECT max(n) FROM per_second)
    ) FROM live),
  'by_hour', coalesce((SELECT jsonb_agg(h ORDER BY h->>'hour') FROM (
      SELECT jsonb_build_object(
        'hour', to_char(hr, 'YYYY-MM-DD HH24:00'),
        'readings', count(*),
        'per_second_avg', round(count(*) / 3600.0, 3),
        'p50', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY total_ms)::numeric),
        'p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms)::numeric),
        'max', round(max(total_ms)::numeric),
        'over_sla', count(*) FILTER (WHERE total_ms > p_sla_ms),
        'server_p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY server_ms)::numeric),
        'max_per_second', (SELECT max(ps.n) FROM per_second ps
           WHERE date_trunc('hour', ps.s AT TIME ZONE 'America/Sao_Paulo') = hr)
      ) AS h
      FROM (SELECT date_trunc('hour', received_at_db AT TIME ZONE 'America/Sao_Paulo') AS hr, * FROM live) lh GROUP BY hr) x), '[]'::jsonb),
  'by_station', coalesce((SELECT jsonb_agg(s ORDER BY s->>'cell', s->>'machine') FROM (
      SELECT jsonb_build_object(
        'cell', n.cell_name, 'machine', n.machine_name,
        'readings', count(*),
        'p50', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY l.total_ms)::numeric),
        'p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY l.total_ms)::numeric),
        'max', round(max(l.total_ms)::numeric),
        'over_sla', count(*) FILTER (WHERE l.total_ms > p_sla_ms),
        'network_p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY l.network_ms)::numeric),
        'server_p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY l.server_ms)::numeric),
        'rejected', count(*) FILTER (WHERE l.decision IN ('rejected','blocked'))
      ) AS s
      FROM live l JOIN names n ON n.id = l.id GROUP BY n.cell_name, n.machine_name) x), '[]'::jsonb),
  'concurrency', coalesce((SELECT jsonb_agg(jsonb_build_object('readings_in_same_second', n, 'seconds', seconds) ORDER BY n)
      FROM (SELECT n, count(*) AS seconds FROM per_second GROUP BY n) z), '[]'::jsonb),
  'slow', coalesce((SELECT jsonb_agg(x ORDER BY x->>'at' DESC) FROM (
      SELECT jsonb_build_object(
        'at', to_char(r.received_at_db AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI:SS'),
        'cell', n.cell_name, 'machine', n.machine_name, 'decision', r.decision,
        'total_ms', round(r.total_ms::numeric), 'network_ms', round(r.network_ms::numeric),
        'server_ms', round(r.server_ms::numeric), 'panel_ms', round(r.panel_ms::numeric),
        'cause', CASE
          WHEN r.source_mode = 'offline_replay' THEN 'reenvio offline'
          WHEN r.decision_committed_at IS NULL THEN 'não decidida'
          WHEN r.network_ms >= 0.6 * r.total_ms THEN 'rede/coletor'
          WHEN r.server_ms > 500 THEN 'servidor'
          ELSE 'misto' END
      ) AS x
      FROM r JOIN names n ON n.id = r.id
      WHERE r.decision_committed_at IS NULL OR r.total_ms > p_sla_ms
      ORDER BY r.received_at_db DESC LIMIT 200) y), '[]'::jsonb)
);
$$;
REVOKE ALL ON FUNCTION private.collection_pilot_report_v1(timestamptz,timestamptz,integer) FROM PUBLIC, anon, authenticated, service_role;
