BEGIN;
SET LOCAL fixture.sector='11111111-1111-4111-8111-111111111111';
DO $$ DECLARE report_type text; maximum integer; s jsonb; claimed jsonb; parent uuid; child uuid;
 lock_id uuid:=gen_random_uuid(); r private.whatsapp_report_runs; draft jsonb; bad boolean;
BEGIN
 FOREACH report_type IN ARRAY ARRAY['lot_progress','daily_production'] LOOP
  maximum:=CASE WHEN report_type='lot_progress' THEN 30000 ELSE 12000 END;
  s:=public.fixture_save(public.fixture_config()||jsonb_build_object('reportType',report_type))->'schedule';
  UPDATE private.whatsapp_report_schedules SET next_run_at=now()-interval '1 minute' WHERE id=(s->>'id')::uuid;
  claimed:=public.claim_whatsapp_report_runs_v1(lock_id);
  IF jsonb_array_length(claimed)<>1 THEN RAISE EXCEPTION 'limit fixture occurrence missing'; END IF;
  parent:=(claimed->0->>'id')::uuid;
  child:=(public.whatsapp_report_run_v1('children',parent,lock_id)->'children'->0->>'id')::uuid;
  SELECT * INTO r FROM private.whatsapp_report_runs WHERE id=child;
  draft:=jsonb_build_object('id',r.id,'actor',r.actor_id,'sector',r.sector_id,'name',r.target->>'name','phone',r.target->>'phone','text',repeat('x',maximum),
   'selection',jsonb_build_object('date',((r.scheduled_for AT TIME ZONE 'America/Sao_Paulo')::date-1)::text,'cells',r.target->'cells','shifts',r.config->'shifts','contactId',r.target->>'id','reportType',report_type));
  bad:=false; BEGIN PERFORM public.whatsapp_report_run_v1('freeze',child,lock_id,jsonb_build_object('draft',draft||jsonb_build_object('text',repeat('x',maximum+1))));
   EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_SNAPSHOT_INVALID' THEN RAISE; END IF; bad:=true; END;
  IF NOT bad THEN RAISE EXCEPTION 'oversized report accepted'; END IF;
  PERFORM public.whatsapp_report_run_v1('freeze',child,lock_id,jsonb_build_object('draft',draft));
  IF length((public.whatsapp_report_run_v1('authorize',child))->'draft'->>'text')<>maximum THEN RAISE EXCEPTION 'authorized text truncated'; END IF;
  PERFORM public.whatsapp_report_run_v1('result',child,lock_id,'{"status":"sent"}');
  PERFORM public.whatsapp_report_run_v1('release',parent,lock_id);
 END LOOP;
END $$;
ROLLBACK;
SELECT 'COMETA 30000 bound and ordinary 12000 bound passed' AS result;
