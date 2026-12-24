-- Reverte supabase/migrations/20261224030000_keep_pages_in_use_v1.sql:
-- tira a tarefa agendada e apaga o procedimento e a tabela de rodadas. Idempotente.
-- A extensão pgstattuple fica instalada: é só de leitura e pode ter outro uso.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $agenda$
BEGIN
  IF pg_catalog.to_regnamespace('cron') IS NOT NULL
     AND EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'leoflow-keep-pages-in-use-v1') THEN
    PERFORM cron.unschedule('leoflow-keep-pages-in-use-v1');
  END IF;
END $agenda$;
DROP PROCEDURE IF EXISTS private.keep_pages_in_use_v1(integer, integer, bigint, integer);
DROP TABLE IF EXISTS private.keep_in_use_runs_v1;
COMMIT;
