SET fixture.sector='11111111-1111-4111-8111-111111111111';
DO $$ DECLARE parent uuid:=(SELECT id FROM public.fixture_state WHERE name='concurrent_parent');
 child uuid:=(SELECT id FROM public.fixture_state WHERE name='concurrent_child');
 lock_id uuid:='22222222-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; s private.whatsapp_report_schedules;
 frozen jsonb; claimed jsonb; rejected boolean;
BEGIN
 SELECT * INTO s FROM private.whatsapp_report_schedules WHERE id=(SELECT id FROM public.fixture_state WHERE name='concurrent_schedule');
 IF s.enabled OR s.next_run_at IS NOT NULL OR s.version<>2 THEN RAISE EXCEPTION 'concurrent pause was not committed'; END IF;
 SELECT draft INTO frozen FROM private.whatsapp_report_runs WHERE id=child;
 IF frozen IS NULL OR (SELECT status FROM private.whatsapp_report_runs WHERE id=child)<>'queued' THEN RAISE EXCEPTION 'pause discarded frozen transport evidence'; END IF;
 rejected:=false;
 BEGIN PERFORM public.whatsapp_report_run_v1('authorize',child);
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_SCHEDULE_CANCELLED' THEN RAISE; END IF; rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'old content authorized after pause'; END IF;
 UPDATE private.whatsapp_report_runs SET next_retry_at=now()-interval '1 second' WHERE id=parent;
 claimed:=public.claim_whatsapp_report_runs_v1(lock_id);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(claimed) item WHERE item->>'id'=parent::text) THEN RAISE EXCEPTION 'paused frozen content cannot be reconciled'; END IF;
 rejected:=false;
 BEGIN PERFORM public.whatsapp_report_run_v1('freeze',child,lock_id,jsonb_build_object('draft',frozen));
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_SCHEDULE_CANCELLED' THEN RAISE; END IF; rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'old content frozen after pause'; END IF;
 -- A message accepted before the pause may still be reported as sent later;
 -- reconciling that result must not authorize another transport attempt.
 PERFORM public.whatsapp_report_run_v1('result',child,lock_id,'{"status":"sent"}');
 PERFORM public.whatsapp_report_run_v1('release',parent,lock_id);
 IF (SELECT status FROM private.whatsapp_report_runs WHERE id=parent)<>'sent' THEN RAISE EXCEPTION 'accepted result lost after pause'; END IF;
END $$;
SELECT 'Concurrent pause/release and stale-content guards passed' AS result;
