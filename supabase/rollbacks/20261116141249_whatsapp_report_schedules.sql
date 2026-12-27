BEGIN;
-- Never discard an accepted schedule or its delivery evidence during rollback.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM private.whatsapp_report_schedules) OR EXISTS(SELECT 1 FROM private.whatsapp_report_runs) THEN RAISE EXCEPTION 'WHATSAPP_SCHEDULE_DATA_PRESENT'; END IF;
END $$;
DO $$ DECLARE task record; BEGIN
 FOR task IN SELECT jobid FROM cron.job WHERE jobname='run-whatsapp-report-schedules' LOOP PERFORM cron.unschedule(task.jobid); END LOOP;
END $$;
DROP FUNCTION public.whatsapp_report_transport_v1();
DROP FUNCTION public.whatsapp_report_run_v1(text,uuid,uuid,jsonb);
DROP FUNCTION public.claim_whatsapp_report_runs_v1(uuid,integer);
DROP FUNCTION public.whatsapp_report_schedules_v1(text,uuid,uuid,jsonb);
DROP FUNCTION private.whatsapp_run_guard(private.whatsapp_report_runs);
DROP FUNCTION private.whatsapp_report_targets(uuid,uuid,jsonb);
DROP FUNCTION private.whatsapp_next_run(jsonb,timestamptz);
DROP FUNCTION private.whatsapp_schedule_json(private.whatsapp_report_schedules);
DROP TABLE private.whatsapp_report_runs;
DROP TABLE private.whatsapp_report_schedules;
-- Keep the Vault credential for recovery; the RPC exposing it has been removed.
NOTIFY pgrst,'reload schema';
COMMIT;
