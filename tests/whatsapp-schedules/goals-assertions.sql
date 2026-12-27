BEGIN;
SET LOCAL fixture.sector='11111111-1111-4111-8111-111111111111';
DO $$ DECLARE c jsonb:=public.fixture_config()||'{"reportType":"daily_production","enabled":false}'; s jsonb; bad boolean; value jsonb; BEGIN
 s:=public.fixture_save(c)->'schedule';
 IF s->'includeGoals' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'daily default not false'; END IF;
 s:=public.fixture_save(c||'{"includeGoals":true}')->'schedule';
 IF s->'includeGoals' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'daily goals not persisted'; END IF;
 s:=public.fixture_save(c||'{"reportType":"production_goals","includeGoals":true}')->'schedule';
 IF s ? 'includeGoals' THEN RAISE EXCEPTION 'non-daily option not omitted'; END IF;
 FOREACH value IN ARRAY ARRAY['"true"'::jsonb,'null'::jsonb,'1'::jsonb,'{}'::jsonb] LOOP
  bad:=false; BEGIN PERFORM public.fixture_save(c||jsonb_build_object('includeGoals',value)); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_CONFIGURATION_INVALID' THEN RAISE; END IF; bad:=true; END;
  IF NOT bad THEN RAISE EXCEPTION 'invalid goals option accepted'; END IF;
 END LOOP;
END $$;
DO $$ DECLARE s jsonb; result jsonb; parent uuid; child uuid; lock_id uuid:='dddddddd-aaaa-4ddd-8ddd-dddddddddddd'; r private.whatsapp_report_runs; draft jsonb; changed jsonb; bad boolean; previous_hash text; BEGIN
 s:=public.fixture_save(public.fixture_config()||'{"reportType":"daily_production","includeGoals":true}')->'schedule';
 UPDATE private.whatsapp_report_schedules SET next_run_at=now()-interval '1 minute' WHERE id=(s->>'id')::uuid;
 result:=public.claim_whatsapp_report_runs_v1(lock_id);
 IF jsonb_array_length(result)<>1 THEN RAISE EXCEPTION 'daily goal occurrence missing'; END IF;
 parent:=(result->0->>'id')::uuid;
 child:=(public.whatsapp_report_run_v1('children',parent,lock_id)->'children'->0->>'id')::uuid;
 SELECT * INTO r FROM private.whatsapp_report_runs WHERE id=child;
 draft:=jsonb_build_object('id',r.id,'actor',r.actor_id,'sector',r.sector_id,'name',r.target->>'name','phone',r.target->>'phone','text','Relatório com metas sintético',
  'selection',jsonb_build_object('date',((r.scheduled_for AT TIME ZONE 'America/Sao_Paulo')::date-1)::text,'cells',r.target->'cells','shifts',r.config->'shifts','contactId',r.target->>'id','reportType','daily_production','includeGoals',true));
 FOREACH changed IN ARRAY ARRAY[jsonb_set(draft,'{selection,includeGoals}','false'),draft#-'{selection,includeGoals}',jsonb_set(draft,'{selection,includeGoals}','"true"')] LOOP
  bad:=false; BEGIN PERFORM public.whatsapp_report_run_v1('freeze',child,lock_id,jsonb_build_object('draft',changed)); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_SNAPSHOT_INVALID' THEN RAISE; END IF; bad:=true; END;
  IF NOT bad THEN RAISE EXCEPTION 'goals option snapshot mismatch accepted'; END IF;
 END LOOP;
 result:=public.whatsapp_report_run_v1('freeze',child,lock_id,jsonb_build_object('draft',draft)); previous_hash:=result->>'snapshot_hash';
 result:=public.whatsapp_report_run_v1('freeze',child,lock_id,jsonb_build_object('draft',draft));
 IF result->>'snapshot_hash' IS DISTINCT FROM previous_hash THEN RAISE EXCEPTION 'snapshot hash changed on replay'; END IF;
 result:=public.whatsapp_report_run_v1('authorize',child);
 IF result->'draft'->'selection'->'includeGoals' IS DISTINCT FROM 'true'::jsonb OR result->>'snapshotHash' IS DISTINCT FROM previous_hash THEN RAISE EXCEPTION 'authorized canonical draft lost option'; END IF;
 PERFORM public.whatsapp_report_run_v1('result',child,lock_id,'{"status":"sent"}');
 PERFORM public.whatsapp_report_run_v1('release',parent,lock_id);
 -- Simulate an old stored configuration and an already accepted legacy shape.
 s:=public.fixture_save(public.fixture_config()||'{"reportType":"daily_production"}')->'schedule';
 UPDATE private.whatsapp_report_schedules SET config=config-'includeGoals',next_run_at=now()-interval '1 minute' WHERE id=(s->>'id')::uuid;
 result:=public.claim_whatsapp_report_runs_v1(lock_id); parent:=(result->0->>'id')::uuid;
 child:=(public.whatsapp_report_run_v1('children',parent,lock_id)->'children'->0->>'id')::uuid;
 SELECT * INTO r FROM private.whatsapp_report_runs WHERE id=child;
 draft:=jsonb_build_object('id',r.id,'actor',r.actor_id,'sector',r.sector_id,'name',r.target->>'name','phone',r.target->>'phone','text','Relatório legado sintético',
  'selection',jsonb_build_object('date',((r.scheduled_for AT TIME ZONE 'America/Sao_Paulo')::date-1)::text,'cells',r.target->'cells','shifts',r.config->'shifts','contactId',r.target->>'id','reportType','daily_production'));
 result:=public.whatsapp_report_run_v1('freeze',child,lock_id,jsonb_build_object('draft',draft)); previous_hash:=result->>'snapshot_hash';
 result:=public.whatsapp_report_run_v1('authorize',child);
 IF result->'draft' IS DISTINCT FROM draft OR result->>'snapshotHash' IS DISTINCT FROM previous_hash THEN RAISE EXCEPTION 'legacy immutable draft changed'; END IF;
 IF has_function_privilege('authenticated','public.whatsapp_report_run_v1(text,uuid,uuid,jsonb)','EXECUTE') OR has_function_privilege('anon','public.whatsapp_report_schedules_v1(text,uuid,uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'patched API exposed'; END IF;
END $$;
ROLLBACK;
SELECT 'daily goal config, frozen identity, legacy replay and ACL checks passed' AS result;
