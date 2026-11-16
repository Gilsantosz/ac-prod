SET fixture.sector='11111111-1111-4111-8111-111111111111';
DO $$ DECLARE c jsonb:=public.fixture_config(); s jsonb; bad boolean; BEGIN
 IF private.whatsapp_next_run(c,'2026-11-16T10:59:00Z')<>'2026-11-16T11:00:00Z'::timestamptz THEN RAISE EXCEPTION 'timezone before'; END IF;
 IF private.whatsapp_next_run(c,'2026-11-16T11:00:00Z')<>'2026-11-17T11:00:00Z'::timestamptz THEN RAISE EXCEPTION 'timezone after'; END IF;
 IF private.whatsapp_next_run(c||'{"frequency":"weekly","daysOfWeek":[0]}','2026-11-16T12:00:00Z')<>'2026-11-22T11:00:00Z'::timestamptz THEN RAISE EXCEPTION 'Sunday recurrence'; END IF;
 s:=public.fixture_save(c)->'schedule';
 INSERT INTO public.fixture_state VALUES('schedule',(s->>'id')::uuid,s);
 bad:=false; BEGIN PERFORM public.fixture_save(c||jsonb_build_object('id',s->'id','version',99)); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_SCHEDULE_VERSION_CONFLICT' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'version conflict accepted'; END IF;
 bad:=false; BEGIN PERFORM public.fixture_save(c||'{"cells":["Bordo"]}'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_CELL_DENIED' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'actor scope widened'; END IF;
 bad:=false; BEGIN PERFORM public.fixture_save(c||'{"reportType":"private_people"}'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_CONFIGURATION_INVALID' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'unknown report type accepted'; END IF;
 PERFORM public.fixture_save(c||'{"reportType":"production_alerts","enabled":false}');
 PERFORM public.fixture_save(c||'{"reportType":"lot_progress","enabled":false}');
 IF has_function_privilege('authenticated','public.whatsapp_report_schedules_v1(text,uuid,uuid,jsonb)','EXECUTE') OR has_function_privilege('anon','public.whatsapp_report_transport_v1()','EXECUTE') OR has_table_privilege('authenticated','private.whatsapp_report_runs','SELECT') THEN RAISE EXCEPTION 'exposed private API'; END IF;
 IF (SELECT schedule FROM cron.job WHERE jobname='run-send-scheduled-reports')<>'*/10 * * * *' OR (SELECT schedule FROM cron.job WHERE jobname='run-whatsapp-report-schedules')<>'* * * * *' THEN RAISE EXCEPTION 'cron changed'; END IF;
 IF (SELECT secret FROM vault.secrets WHERE name='acprod_reports_cron_url')<>'https://fixture.supabase.co/functions/v1/send-scheduled-reports' OR (SELECT secret FROM vault.secrets WHERE name='leoflow_whatsapp_scheduler_url')<>'https://fixture.supabase.co/functions/v1/whatsapp-report-schedules' THEN RAISE EXCEPTION 'cron URL not isolated'; END IF;
 IF (SELECT command FROM cron.job WHERE jobname='run-whatsapp-report-schedules') NOT LIKE '%leoflow_whatsapp_scheduler_url%' THEN RAISE EXCEPTION 'scheduler still uses Telegram URL'; END IF;
END $$;

-- Claim the same due minute twice: exactly one occurrence, one child, one lease.
UPDATE private.whatsapp_report_schedules SET next_run_at=date_trunc('minute',now())-interval '1 minute';
DO $$ DECLARE lock_id uuid:='dddddddd-dddd-4ddd-8ddd-dddddddddddd'; result jsonb; parent uuid; child uuid; bundle jsonb; r private.whatsapp_report_runs; frozen jsonb; bad boolean; BEGIN
 result:=public.claim_whatsapp_report_runs_v1(lock_id);
 IF jsonb_array_length(result)<>1 THEN RAISE EXCEPTION 'due claim missing'; END IF;
 parent:=(result->0->>'id')::uuid;
 INSERT INTO public.fixture_state VALUES('parent',parent,NULL);
 IF jsonb_array_length(public.claim_whatsapp_report_runs_v1('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'))<>0 THEN RAISE EXCEPTION 'duplicate occurrence or lease'; END IF;
 bundle:=public.whatsapp_report_run_v1('children',parent,lock_id);
 IF jsonb_array_length(bundle->'children')<>1 OR bundle->'context'->>'id'<>'11111111-1111-4111-8111-111111111111' THEN RAISE EXCEPTION 'scope missing'; END IF;
 child:=(bundle->'children'->0->>'id')::uuid; SELECT * INTO r FROM private.whatsapp_report_runs WHERE id=child;
 INSERT INTO public.fixture_state VALUES('child',child,NULL);
 frozen:=jsonb_build_object('id',r.id,'actor',r.actor_id,'sector',r.sector_id,'name',r.target->>'name','phone',r.target->>'phone','text','Relatório sintético isolado',
  'selection',jsonb_build_object('date',((r.scheduled_for AT TIME ZONE 'America/Sao_Paulo')::date-1)::text,'cells',r.target->'cells','shifts',r.config->'shifts','contactId',r.target->>'id','reportType','production_goals'));
 PERFORM public.whatsapp_report_run_v1('freeze',child,lock_id,jsonb_build_object('draft',frozen));
 PERFORM public.whatsapp_report_run_v1('freeze',child,lock_id,jsonb_build_object('draft',frozen));
 bad:=false; BEGIN PERFORM public.whatsapp_report_run_v1('freeze',child,lock_id,jsonb_build_object('draft',frozen||'{"text":"changed"}')); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'IDEMPOTENCY_CONFLICT' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'snapshot changed after freeze'; END IF;
 IF public.whatsapp_report_run_v1('authorize',child)->>'authorized'<>'true' THEN RAISE EXCEPTION 'valid authorization failed'; END IF;
 UPDATE public.report_contacts SET report_phone='+5511777777777';
 bad:=false; BEGIN PERFORM public.whatsapp_report_run_v1('authorize',child); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_RECIPIENT_CHANGED' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'changed phone authorized'; END IF;
 UPDATE public.report_contacts SET report_phone='+5511888888888';
 UPDATE public.profiles SET active=false;
 bad:=false; BEGIN PERFORM public.whatsapp_report_run_v1('authorize',child); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_ACCESS_DENIED' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'revoked actor authorized'; END IF;
 UPDATE public.profiles SET active=true;
 UPDATE public.profiles SET permissions='{}';
 bad:=false; BEGIN PERFORM public.whatsapp_report_run_v1('authorize',child); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_ACCESS_DENIED' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'revoked permission authorized'; END IF;
 UPDATE public.profiles SET permissions='{"schedule_reports":true}';
 DELETE FROM public.sector_profiles;
 bad:=false; BEGIN PERFORM public.whatsapp_report_run_v1('authorize',child); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_ACCESS_DENIED' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'revoked sector authorized'; END IF;
 INSERT INTO public.sector_profiles VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111');
 UPDATE public.profiles SET managed_cells=ARRAY['Bordo'];
 bad:=false; BEGIN PERFORM public.whatsapp_report_run_v1('authorize',child); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_CELL_DENIED' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'revoked cells authorized'; END IF;
 UPDATE public.profiles SET managed_cells=ARRAY['Corte'];
 PERFORM public.whatsapp_report_run_v1('result',child,lock_id,'{"status":"queued"}');
 PERFORM public.whatsapp_report_run_v1('release',parent,lock_id);
 IF (SELECT status FROM private.whatsapp_report_runs WHERE id=child)<>'queued' OR (SELECT last_status FROM private.whatsapp_report_schedules WHERE id=r.schedule_id)<>'queued' THEN RAISE EXCEPTION 'enqueue reported as sent'; END IF;
 UPDATE private.whatsapp_report_runs SET next_retry_at=now()-interval '1 second' WHERE id=parent;
 result:=public.claim_whatsapp_report_runs_v1(lock_id);
 IF result->0->>'id'<>parent::text THEN RAISE EXCEPTION 'retry generated new occurrence'; END IF;
 PERFORM public.whatsapp_report_run_v1('result',child,lock_id,'{"status":"sent"}');
 PERFORM public.whatsapp_report_run_v1('release',parent,lock_id);
 IF (SELECT status FROM private.whatsapp_report_runs WHERE id=parent)<>'sent' THEN RAISE EXCEPTION 'result not reconciled'; END IF;
END $$;

DO $$ DECLARE c jsonb:=public.fixture_config(); s jsonb; result jsonb; parent uuid; child uuid; lock_id uuid:='ffffffff-ffff-4fff-8fff-ffffffffffff'; bad boolean; BEGIN
 -- One-off completes without deleting its authorized in-flight occurrence.
 s:=public.fixture_save(c||jsonb_build_object('frequency','once','runDate',((now() AT TIME ZONE 'America/Sao_Paulo')::date+1)::text))->'schedule';
 UPDATE private.whatsapp_report_schedules SET next_run_at=now()-interval '1 minute' WHERE id=(s->>'id')::uuid;
 result:=public.claim_whatsapp_report_runs_v1(lock_id); parent:=(result->0->>'id')::uuid;
 IF (SELECT enabled FROM private.whatsapp_report_schedules WHERE id=(s->>'id')::uuid) OR (SELECT completed_at IS NULL FROM private.whatsapp_report_schedules WHERE id=(s->>'id')::uuid) THEN RAISE EXCEPTION 'once not completed'; END IF;
 child:=(public.whatsapp_report_run_v1('children',parent,lock_id)->'children'->0->>'id')::uuid;
 PERFORM public.whatsapp_report_run_v1('result',child,lock_id,'{"status":"skipped","error":"REPORT_NO_PRODUCTION"}');
 PERFORM public.whatsapp_report_run_v1('release',parent,lock_id);
 IF (SELECT status FROM private.whatsapp_report_runs WHERE id=parent)<>'skipped' THEN RAISE EXCEPTION 'empty once not skipped'; END IF;
 -- User pause still works after recipient revocation and invalidates pending content.
 UPDATE public.report_contacts SET active=false;
 s:=public.whatsapp_report_schedules_v1('toggle','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111',jsonb_build_object('id',s->'id','version',s->'version','enabled',false))->'schedule';
 IF s->>'enabled'<>'false' OR s->>'version'<>'2' THEN RAISE EXCEPTION 'toggle failed'; END IF;
 bad:=false; BEGIN PERFORM public.whatsapp_report_schedules_v1('toggle','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111',jsonb_build_object('id',s->'id','version',s->'version','enabled',true)); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_RECIPIENT_DENIED' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'revoked recipient reactivated'; END IF;
 UPDATE public.report_contacts SET active=true;
 -- A group containing an external-email-only member must fail as a whole.
 INSERT INTO public.email_recipient_groups VALUES('33333333-3333-4333-8333-333333333333',true);
 INSERT INTO private.ws_ownership VALUES('email_recipient_groups','33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111');
 INSERT INTO public.email_recipient_group_members VALUES('33333333-3333-4333-8333-333333333333',NULL,NULL,'fixture@example.test');
 bad:=false; BEGIN PERFORM public.fixture_save(c||'{"recipient":{"kind":"group","id":"33333333-3333-4333-8333-333333333333"}}'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_RECIPIENT_DENIED' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'email-only member silently omitted'; END IF;
 DELETE FROM public.email_recipient_group_members;
 INSERT INTO public.email_recipient_group_members(group_id,contact_id) SELECT '33333333-3333-4333-8333-333333333333',gen_random_uuid() FROM generate_series(1,51);
 bad:=false; BEGIN PERFORM public.fixture_save(c||'{"recipient":{"kind":"group","id":"33333333-3333-4333-8333-333333333333"}}'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_RECIPIENT_LIMIT' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'group over limit accepted'; END IF;
END $$;
DO $$ DECLARE state jsonb; bad boolean:=false; BEGIN
 INSERT INTO public.profiles VALUES('abababab-abab-4bab-8bab-abababababab','Outro gestor',true,'manager','{}','{}',NULL,false);
 INSERT INTO public.sector_profiles VALUES('abababab-abab-4bab-8bab-abababababab','11111111-1111-4111-8111-111111111111');
 state:=public.whatsapp_report_schedules_v1('state','abababab-abab-4bab-8bab-abababababab','11111111-1111-4111-8111-111111111111');
 IF state<>'{"schedules":[],"runs":[]}'::jsonb THEN RAISE EXCEPTION 'other actor schedule leaked'; END IF;
 BEGIN PERFORM public.whatsapp_report_schedules_v1('delete','abababab-abab-4bab-8bab-abababababab','11111111-1111-4111-8111-111111111111',jsonb_build_object('id',(SELECT id FROM public.fixture_state WHERE name='schedule'),'version',1));
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_SCHEDULE_NOT_FOUND' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'other actor could delete'; END IF;
 state:=public.whatsapp_report_schedules_v1('state','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111');
 IF state::text LIKE '%5511888888888%' OR state::text LIKE '%Relatório sintético%' THEN RAISE EXCEPTION 'state leaked frozen payload'; END IF;
END $$;
SELECT 'whatsapp schedule SQL checks passed' AS result;
