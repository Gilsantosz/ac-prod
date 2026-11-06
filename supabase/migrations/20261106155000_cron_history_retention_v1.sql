-- Histórico de execuções do pg_cron: mantém 3 dias. Duas tarefas rodam a cada segundo,
-- e sem limpeza a tabela chegou a 3 milhões de linhas (735 MB) desde junho/2026.
-- Aplicado em produção em 06/11/2026; a limpeza inicial de 2,36 milhões de linhas foi feita em lotes.
SELECT cron.schedule('leoflow-cron-history-retention-v1', '17 6 * * *',
  $$SET statement_timeout='300s'; DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days';$$);
