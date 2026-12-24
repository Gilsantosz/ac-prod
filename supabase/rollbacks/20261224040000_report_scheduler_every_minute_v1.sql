-- Reverte supabase/migrations/20261224040000_report_scheduler_every_minute_v1.sql:
-- o disparador de Telegram e e-mail volta a rodar a cada 10 minutos. Idempotente.
DO $$
DECLARE task record;
BEGIN
 SELECT jobid,schedule INTO task FROM cron.job WHERE jobname='run-send-scheduled-reports';
 IF task.jobid IS NULL OR task.schedule='*/10 * * * *' THEN RETURN; END IF;
 PERFORM cron.alter_job(task.jobid,schedule:='*/10 * * * *');
END $$;
