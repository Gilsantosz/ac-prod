-- Vários lotes ao mesmo tempo no PCP e na conciliação de faltantes.
--
-- O executor durável de arquivos (20261030024759) nasceu com dois slots globais
-- e UM por classe: um único arquivo PCP e uma única conciliação de faltantes
-- avançavam por vez em todo o sistema; os demais lotes aguardavam na fila.
-- O runbook descreve esses números como parâmetros conservadores de admissão,
-- não como limite funcional. Esta migração usa a própria função de configuração
-- para passar a três slots globais e dois por classe:
--   * dois lotes PCP processam em paralelo (plano de corte, capas e imagens);
--   * duas conciliações de faltantes (arquivo de consolidação) em paralelo;
--   * no máximo três checkpoints simultâneos no total, preservando CPU e
--     conexões para a coleta (compute Small, 2 vCPU).
-- Nada muda na regra de cada trabalho: claim com SKIP LOCKED, lease, token e a
-- trava "um trabalho ativo por lote e classe" continuam iguais. As classes
-- habilitadas e o consumidor são mantidos como estão.
DO $apply$
DECLARE s private.file_job_settings_v1;
BEGIN
 SELECT * INTO s FROM private.file_job_settings_v1 WHERE singleton;
 IF NOT FOUND THEN RAISE EXCEPTION 'FILE_JOB_SETTINGS_MISSING'; END IF;
 IF s.max_global>=3 AND s.max_per_class>=2 THEN RETURN; END IF;
 PERFORM private.configure_file_job_executor_v1(s.external_enabled,s.pcp_enabled,s.consumer_enabled,
  greatest(s.max_global,3),greatest(s.max_per_class,2));
END $apply$;

DO $proof$
DECLARE s private.file_job_settings_v1; scheduled integer;
BEGIN
 SELECT * INTO s FROM private.file_job_settings_v1 WHERE singleton;
 IF s.max_global<3 OR s.max_per_class<2 THEN RAISE EXCEPTION 'FILE_JOB_PARALLEL_LOTS_NOT_APPLIED'; END IF;
 IF s.consumer_enabled AND EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN
  EXECUTE 'SELECT count(*) FROM cron.job WHERE jobname LIKE ''leoflow-file-jobs-v1-%'' AND active' INTO scheduled;
  IF scheduled<>s.max_global THEN RAISE EXCEPTION 'FILE_JOB_PARALLEL_LOTS_CRON_MISMATCH: % slots, % jobs',s.max_global,scheduled; END IF;
 END IF;
END $proof$;
