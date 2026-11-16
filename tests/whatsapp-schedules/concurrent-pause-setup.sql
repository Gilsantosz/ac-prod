SET fixture.sector='11111111-1111-4111-8111-111111111111';
DO $$ DECLARE s jsonb; parent uuid; child uuid; r private.whatsapp_report_runs; frozen jsonb;
 lock_id uuid:='11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
BEGIN
 s:=public.fixture_save(public.fixture_config()||'{"name":"Concurrent pause fixture"}')->'schedule';
 INSERT INTO public.fixture_state VALUES('concurrent_schedule',(s->>'id')::uuid,s);
 UPDATE private.whatsapp_report_schedules SET next_run_at=now()-interval '2 minutes' WHERE id=(s->>'id')::uuid;
 PERFORM public.claim_whatsapp_report_runs_v1(lock_id);
 SELECT id INTO STRICT parent FROM private.whatsapp_report_runs WHERE schedule_id=(s->>'id')::uuid AND parent_id IS NULL;
 SELECT id INTO STRICT child FROM private.whatsapp_report_runs WHERE parent_id=parent;
 INSERT INTO public.fixture_state VALUES('concurrent_parent',parent,NULL),('concurrent_child',child,NULL);
 SELECT * INTO r FROM private.whatsapp_report_runs WHERE id=child;
 frozen:=jsonb_build_object('id',r.id,'actor',r.actor_id,'sector',r.sector_id,'name',r.target->>'name','phone',r.target->>'phone','text','Isolated concurrency fixture',
  'selection',jsonb_build_object('date',((r.scheduled_for AT TIME ZONE 'America/Sao_Paulo')::date-1)::text,'cells',r.target->'cells','shifts',r.config->'shifts','contactId',r.target->>'id','reportType','production_goals'));
 PERFORM public.whatsapp_report_run_v1('freeze',child,lock_id,jsonb_build_object('draft',frozen));
END $$;
