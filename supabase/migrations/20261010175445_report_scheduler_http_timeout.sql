-- Text plus image delivery exceeded pg_net's 5-second default during the real
-- scheduled test. Keep the current URL, Vault headers, body and cron frequency.
DO $$
DECLARE task record; updated_command text;
BEGIN
 SELECT jobid,command INTO STRICT task FROM cron.job WHERE jobname='run-send-scheduled-reports';
 IF task.command ~ 'timeout_milliseconds\s*:=\s*30000' THEN RETURN; END IF;
 IF task.command !~ 'net\.http_post\s*\(' OR task.command ~ 'timeout_milliseconds'
   OR regexp_count(task.command,'body\s*:=\s*''\{\}''::jsonb')<>1 THEN
  RAISE EXCEPTION 'REPORT_CRON_COMMAND_UNEXPECTED';
 END IF;
 updated_command:=regexp_replace(task.command,'body\s*:=\s*''\{\}''::jsonb',E'body := ''{}''::jsonb,\n        timeout_milliseconds := 30000');
 PERFORM cron.alter_job(task.jobid,command:=updated_command);
END $$;
