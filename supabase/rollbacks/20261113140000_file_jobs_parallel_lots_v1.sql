-- Volta ao limite anterior (dois slots globais, um por classe) sem alterar as
-- classes habilitadas. Trabalhos em andamento terminam o checkpoint atual.
DO $rollback$
DECLARE s private.file_job_settings_v1;
BEGIN
 SELECT * INTO s FROM private.file_job_settings_v1 WHERE singleton;
 PERFORM private.configure_file_job_executor_v1(s.external_enabled,s.pcp_enabled,s.consumer_enabled,2,1);
END $rollback$;
