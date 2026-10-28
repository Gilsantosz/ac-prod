SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname='mes-alert-completion-sync-v1';
DROP FUNCTION IF EXISTS private.reconcile_mes_completion_alerts_v1(integer);
DROP INDEX IF EXISTS public.alert_logs_completion_sync_v1_idx;
-- Keep the private cursor and every alert/history row. Reapplying is safe.
