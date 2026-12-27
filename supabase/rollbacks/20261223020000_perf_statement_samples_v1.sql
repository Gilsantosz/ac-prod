-- Reverte supabase/migrations/20261223020000_perf_statement_samples_v1.sql:
-- tira a tarefa agendada e apaga a função e a tabela de fotos. Idempotente.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $agenda$
BEGIN
  IF pg_catalog.to_regnamespace('cron') IS NOT NULL
     AND EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'leoflow-perf-samples-v1') THEN
    PERFORM cron.unschedule('leoflow-perf-samples-v1');
  END IF;
END $agenda$;
DROP FUNCTION IF EXISTS private.sample_perf_statements_v1();
DROP TABLE IF EXISTS private.perf_statement_samples_v1;
COMMIT;
