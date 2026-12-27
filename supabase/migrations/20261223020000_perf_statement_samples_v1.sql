-- Registro das chamadas lentas (diagnóstico dos tempos de resposta, 22/12/2026).
--
-- A medição de um dia inteiro mostrou que a média das consultas é puxada por poucas
-- chamadas de vários segundos, mas não de onde elas vêm (dado fora da memória ou
-- recálculo depois de mudança nos dados). Os contadores do pg_stat_statements são
-- acumulados; para saber QUANDO o tempo foi gasto é preciso fotografá-los.
--
-- A cada 5 minutos, private.sample_perf_statements_v1() grava os contadores acumulados
-- das consultas acompanhadas (chamadas, tempo total, blocos lidos do disco e tempo de
-- leitura) e quatro marcadores do banco (_sessoes, _disco, _copia_seguranca e
-- _pecas_gravadas). A diferença entre duas fotos dá a média de cada janela de 5 minutos.
-- Guarda 14 dias. Só leitura das estatísticas: não toca em dado de produção, não muda
-- consulta nem permissão. Nenhum perfil do aplicativo lê a tabela.
-- Revertível por supabase/rollbacks/20261223020000_perf_statement_samples_v1.sql
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE TABLE IF NOT EXISTS private.perf_statement_samples_v1 (
  sampled_at timestamptz NOT NULL DEFAULT now(),
  target text NOT NULL,
  calls bigint NOT NULL,
  total_ms numeric NOT NULL,
  blks_read bigint NOT NULL,
  read_ms numeric NOT NULL,
  PRIMARY KEY (sampled_at, target)
);
ALTER TABLE private.perf_statement_samples_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.perf_statement_samples_v1 FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE private.perf_statement_samples_v1 IS
  'Fotos de 5 em 5 minutos dos contadores acumulados do pg_stat_statements para as consultas acompanhadas. Diagnóstico; 14 dias.';

CREATE OR REPLACE FUNCTION private.sample_perf_statements_v1()
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $fn$
DECLARE gravadas integer := 0; parcial integer; agora timestamptz := pg_catalog.clock_timestamp();
BEGIN
  IF pg_catalog.to_regclass('extensions.pg_stat_statements') IS NULL THEN RETURN 0; END IF;
  -- Consultas feitas pelos usuários do aplicativo (papel authenticated), pelo nome da função ou tabela.
  INSERT INTO private.perf_statement_samples_v1(sampled_at, target, calls, total_ms, blks_read, read_ms)
  SELECT agora, x.alvo, sum(x.calls)::bigint, round(sum(x.total_exec_time)::numeric, 1), sum(x.shared_blks_read)::bigint, round(sum(x.shared_blk_read_time)::numeric, 1)
  FROM (SELECT coalesce(substring(s.query from '"public"\."([a-z0-9_]+)"\('), substring(s.query from 'FROM "public"\."([a-z0-9_]+)"')) AS alvo,
               s.calls, s.total_exec_time, s.shared_blks_read, s.shared_blk_read_time
        FROM extensions.pg_stat_statements s JOIN pg_catalog.pg_roles r ON r.oid = s.userid
        WHERE r.rolname = 'authenticated') x
  WHERE x.alvo IN ('get_order_consultation_revision_v2', 'list_order_consultation_lots_v1', 'get_order_consultation_view_v2',
                   'list_order_consultation_pieces_v2', 'get_order_consultation_initial_v2', 'get_order_consultation_summary_v2',
                   'get_consultation_lot_loads_v1', 'get_general_lot_consultation_v1', 'production_orders', 'production_lots',
                   'production_pieces', 'pcp_order_load_assignments', 'get_mes_dashboard_summary_v1', 'get_active_mes_alert_count_v1')
  GROUP BY x.alvo
  ON CONFLICT (sampled_at, target) DO NOTHING;
  GET DIAGNOSTICS gravadas = ROW_COUNT;
  -- Marcadores do banco: sessões abertas, leitura de disco, cópia de segurança (COPY ... TO stdout) e gravações em peças.
  INSERT INTO private.perf_statement_samples_v1(sampled_at, target, calls, total_ms, blks_read, read_ms)
  SELECT agora, m.* FROM (
  SELECT '_sessoes', d.sessions, 0, 0, 0 FROM pg_catalog.pg_stat_database d WHERE d.datname = pg_catalog.current_database()
  UNION ALL
  SELECT '_disco', 0, 0, d.blks_read, round(d.blk_read_time::numeric, 1) FROM pg_catalog.pg_stat_database d WHERE d.datname = pg_catalog.current_database()
  UNION ALL
  SELECT '_copia_seguranca', coalesce(sum(s.calls), 0)::bigint, round(coalesce(sum(s.total_exec_time), 0)::numeric, 1),
         coalesce(sum(s.shared_blks_read), 0)::bigint, round(coalesce(sum(s.shared_blk_read_time), 0)::numeric, 1)
  FROM extensions.pg_stat_statements s WHERE s.query ~* '^\s*COPY\s.*\sTO\s+stdout'
  UNION ALL
  SELECT '_pecas_gravadas', coalesce(sum(t.n_tup_ins + t.n_tup_upd + t.n_tup_del), 0)::bigint, 0, 0, 0
  FROM pg_catalog.pg_stat_user_tables t WHERE t.schemaname = 'public' AND t.relname = 'production_pieces'
  ) m(target, calls, total_ms, blks_read, read_ms)
  ON CONFLICT (sampled_at, target) DO NOTHING;
  GET DIAGNOSTICS parcial = ROW_COUNT;
  DELETE FROM private.perf_statement_samples_v1 WHERE sampled_at < pg_catalog.now() - interval '14 days';
  RETURN gravadas + parcial;
END $fn$;
REVOKE ALL ON FUNCTION private.sample_perf_statements_v1() FROM PUBLIC, anon, authenticated;

DO $agenda$
BEGIN
  IF pg_catalog.to_regnamespace('cron') IS NOT NULL THEN
    PERFORM cron.schedule('leoflow-perf-samples-v1', '*/5 * * * *', 'SELECT private.sample_perf_statements_v1()');
  END IF;
END $agenda$;
COMMIT;
