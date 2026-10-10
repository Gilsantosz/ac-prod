-- Restore the previous HTTP timeout without changing the job or any history.
DO $$
DECLARE task record;
BEGIN
 SELECT jobid,command INTO STRICT task FROM cron.job WHERE jobname='run-send-scheduled-reports';
 PERFORM cron.alter_job(task.jobid,command:=regexp_replace(task.command,',\s*timeout_milliseconds\s*:=\s*30000',''));
END $$;
