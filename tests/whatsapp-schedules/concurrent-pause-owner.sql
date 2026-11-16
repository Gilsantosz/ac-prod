SET application_name='whatsapp-crud-lock-test';
SET statement_timeout='12s';
SET fixture.sector='11111111-1111-4111-8111-111111111111';
BEGIN;
SELECT id FROM private.whatsapp_report_schedules WHERE id=(SELECT id FROM public.fixture_state WHERE name='concurrent_schedule') FOR UPDATE;
DO $pause_after_release$ DECLARE waiting boolean:=false; attempt integer; s private.whatsapp_report_schedules;
BEGIN
 -- Start the mutation only when release holds the parent and is blocked by
 -- this transaction's schedule lock. This recreates the former lock cycle.
 FOR attempt IN 1..150 LOOP
  PERFORM pg_stat_clear_snapshot();
  SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='whatsapp-release-lock-test'
   AND wait_event_type='Lock' AND pg_backend_pid()=ANY(pg_blocking_pids(pid))) INTO waiting;
  EXIT WHEN waiting;
  PERFORM pg_sleep(0.05);
 END LOOP;
 IF NOT waiting THEN RAISE EXCEPTION 'release did not wait on the schedule lock'; END IF;
 SELECT * INTO s FROM private.whatsapp_report_schedules WHERE id=(SELECT id FROM public.fixture_state WHERE name='concurrent_schedule');
 PERFORM public.whatsapp_report_schedules_v1('toggle',s.actor_id,s.sector_id,jsonb_build_object('id',s.id,'version',s.version,'enabled',false));
END $pause_after_release$;
COMMIT;
