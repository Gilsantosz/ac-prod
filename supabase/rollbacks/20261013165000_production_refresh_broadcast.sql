-- Reversible transport rollback; keep notification and industrial history.
UPDATE private.production_refresh_config_v1 SET enabled=false WHERE id;
SELECT cron.alter_job(jobid,active:=false) FROM cron.job WHERE jobname='production-refresh-v1';
-- Restart open administrative screens to renegotiate the legacy transport.
-- Authoritative periodic recovery remains active until that renegotiation.
