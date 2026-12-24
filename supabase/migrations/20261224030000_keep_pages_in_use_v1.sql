-- Manter em uso as páginas que as telas leem (tempos de resposta, 24/12/2026).
--
-- A leitura do registro das chamadas lentas em 23/12 mostrou que as chamadas de vários
-- segundos são sempre o primeiro uso depois de 40 minutos ou mais sem uso. Medido por
-- dentro do banco: páginas que já estão na memória do banco, sem nenhuma leitura de
-- disco, levam de 20 a 70 vezes mais na primeira leitura depois de um período paradas
-- (registro de auditoria, 208 MB: 2.229 ms contra 31 ms). O sistema operacional do
-- servidor mostra essas páginas como residentes o tempo todo; o atraso vem de baixo,
-- da memória da máquina virtual. Uma tabela relida a cada 5 minutos não esfria.
--
-- private.keep_pages_in_use_v1() relê, a cada 5 minutos, as tabelas e os índices btree
-- mais usados de public e private (pelas estatísticas de uso do próprio banco), até um
-- teto de tamanho. Usa pgstattuple/pgstatindex, que passam por todas as páginas sem
-- trazer para a memória do banco o que não estava nela. Só leitura: não muda dado,
-- consulta nem permissão. Cada relação é lida na sua própria transação, com trava de
-- leitura comum, e é pulada se não conseguir a trava em 1 s. A rodada para sozinha
-- depois de 40 s (por exemplo, logo depois de um reinício do banco) e a seguinte continua.
-- private.keep_in_use_runs_v1 guarda 14 dias de rodadas (quantas relações, páginas,
-- duração e a relação mais lenta): rodada lenta indica que algo esfriou.
-- É um paliativo; a causa está abaixo do banco. Nenhum perfil do aplicativo lê a tabela.
-- Revertível por supabase/rollbacks/20261224030000_keep_pages_in_use_v1.sql
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE EXTENSION IF NOT EXISTS pgstattuple WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS private.keep_in_use_runs_v1 (
  ran_at timestamptz PRIMARY KEY DEFAULT now(),
  relations integer NOT NULL,
  pages bigint NOT NULL,
  skipped integer NOT NULL,
  elapsed_ms numeric NOT NULL,
  slowest text,
  slowest_ms numeric
);
ALTER TABLE private.keep_in_use_runs_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.keep_in_use_runs_v1 FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE private.keep_in_use_runs_v1 IS
  'Rodadas da tarefa que mantém em uso as páginas lidas pelas telas (private.keep_pages_in_use_v1). Diagnóstico; 14 dias.';

-- Sem cláusula SET: um procedimento com SET não pode confirmar a transação entre as
-- relações. Por isso todo nome vai qualificado pelo esquema. Pelo mesmo motivo a tarefa
-- agendada tem de ser um comando só (CALL): junto de outro comando, o pg_cron roda os
-- dois numa transação e o COMMIT daqui falha com "invalid transaction termination".
CREATE OR REPLACE PROCEDURE private.keep_pages_in_use_v1(
  p_budget_mb integer DEFAULT 1500,
  p_max_relation_mb integer DEFAULT 160,
  p_min_uses bigint DEFAULT 500,
  p_max_seconds integer DEFAULT 40
)
LANGUAGE plpgsql AS $fn$
DECLARE
  alvos oid[]; tipos text[]; tamanhos bigint[];
  i integer; t0 timestamptz; ms numeric;
  inicio timestamptz := pg_catalog.clock_timestamp();
  saldo bigint := greatest(coalesce(p_budget_mb, 0), 0)::bigint * 1048576;
  teto bigint := greatest(coalesce(p_max_relation_mb, 0), 0)::bigint * 1048576;
  limite interval := pg_catalog.make_interval(secs => greatest(coalesce(p_max_seconds, 0), 1));
  bloco bigint := pg_catalog.current_setting('block_size')::bigint;
  relacoes integer := 0; paginas bigint := 0; puladas integer := 0;
  pior text; pior_ms numeric := 0; lida boolean;
BEGIN
  IF pg_catalog.to_regprocedure('extensions.pgstatindex(regclass)') IS NULL
     OR pg_catalog.to_regprocedure('extensions.pgstattuple(regclass)') IS NULL THEN
    RETURN;
  END IF;
  -- As mais usadas primeiro; o que não cabe no teto total fica de fora.
  SELECT pg_catalog.array_agg(q.oid ORDER BY q.usos DESC, q.oid),
         pg_catalog.array_agg(q.tipo ORDER BY q.usos DESC, q.oid),
         pg_catalog.array_agg(q.bytes ORDER BY q.usos DESC, q.oid)
    INTO alvos, tipos, tamanhos
  FROM (
    SELECT s.indexrelid AS oid, 'i'::text AS tipo, pg_catalog.pg_relation_size(s.indexrelid) AS bytes,
           coalesce(s.idx_scan, 0) AS usos
    FROM pg_catalog.pg_stat_user_indexes s
    JOIN pg_catalog.pg_index x ON x.indexrelid = s.indexrelid AND x.indisvalid AND x.indisready
    JOIN pg_catalog.pg_class c ON c.oid = s.indexrelid
    JOIN pg_catalog.pg_am a ON a.oid = c.relam AND a.amname = 'btree'
    WHERE s.schemaname IN ('public', 'private')
    UNION ALL
    SELECT t.relid, 'r', pg_catalog.pg_relation_size(t.relid),
           coalesce(t.seq_scan, 0) + coalesce(t.idx_scan, 0)
    FROM pg_catalog.pg_stat_user_tables t
    JOIN pg_catalog.pg_class c ON c.oid = t.relid AND c.relkind = 'r' AND c.relpersistence = 'p'
    WHERE t.schemaname IN ('public', 'private') AND t.relid <> 'private.keep_in_use_runs_v1'::regclass
  ) q
  WHERE q.usos >= coalesce(p_min_uses, 0) AND q.bytes > 0 AND q.bytes <= teto;

  FOR i IN 1 .. coalesce(pg_catalog.array_length(alvos, 1), 0) LOOP
    EXIT WHEN pg_catalog.clock_timestamp() - inicio > limite;
    CONTINUE WHEN tamanhos[i] > saldo;
    t0 := pg_catalog.clock_timestamp();
    lida := false;
    BEGIN
      PERFORM pg_catalog.set_config('lock_timeout', '1s', true);
      IF tipos[i] = 'i' THEN
        PERFORM extensions.pgstatindex(alvos[i]::regclass);
      ELSE
        PERFORM extensions.pgstattuple(alvos[i]::regclass);
      END IF;
      lida := true;
    EXCEPTION WHEN OTHERS THEN
      -- Relação travada por uma migração, apagada no meio da rodada ou índice em construção.
      puladas := puladas + 1;
    END;
    IF lida THEN
      ms := pg_catalog.round((pg_catalog.date_part('epoch', pg_catalog.clock_timestamp() - t0) * 1000)::numeric, 1);
      relacoes := relacoes + 1;
      paginas := paginas + tamanhos[i] / bloco;
      saldo := saldo - tamanhos[i];
      IF ms > pior_ms THEN pior_ms := ms; pior := alvos[i]::regclass::text; END IF;
    END IF;
    COMMIT;  -- solta a trava de leitura desta relação antes da próxima
  END LOOP;

  INSERT INTO private.keep_in_use_runs_v1(ran_at, relations, pages, skipped, elapsed_ms, slowest, slowest_ms)
  VALUES (inicio, relacoes, paginas, puladas,
          pg_catalog.round((pg_catalog.date_part('epoch', pg_catalog.clock_timestamp() - inicio) * 1000)::numeric, 1),
          pior, nullif(pior_ms, 0))
  ON CONFLICT (ran_at) DO NOTHING;
  DELETE FROM private.keep_in_use_runs_v1 WHERE ran_at < pg_catalog.now() - interval '14 days';
END $fn$;
REVOKE ALL ON PROCEDURE private.keep_pages_in_use_v1(integer, integer, bigint, integer) FROM PUBLIC, anon, authenticated;

DO $agenda$
BEGIN
  IF pg_catalog.to_regnamespace('cron') IS NOT NULL THEN
    -- Minutos 2, 7, 12...: fora do minuto cheio em que o registro das chamadas lentas grava.
    PERFORM cron.schedule('leoflow-keep-pages-in-use-v1', '2-59/5 * * * *', 'CALL private.keep_pages_in_use_v1()');
  END IF;
END $agenda$;
COMMIT;
