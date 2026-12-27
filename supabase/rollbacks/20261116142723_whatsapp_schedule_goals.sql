BEGIN;
-- A downgrade must not silently reinterpret an accepted request for goals.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM private.whatsapp_report_schedules WHERE config->'includeGoals'='true'::jsonb)
  OR EXISTS(SELECT 1 FROM private.whatsapp_report_runs WHERE config->'includeGoals'='true'::jsonb OR draft->'selection'->'includeGoals'='true'::jsonb) THEN
  RAISE EXCEPTION 'WHATSAPP_GOALS_DATA_PRESENT';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION private.whatsapp_schedule_json(s private.whatsapp_report_schedules) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT s.config || jsonb_build_object('id',s.id,'version',s.version,'enabled',s.enabled,
 'nextRunAt',s.next_run_at,'lastRunAt',s.last_run_at,'lastStatus',s.last_status,'lastError',s.last_error)
$$;
DO $patch$
DECLARE definition text; addition text;
BEGIN
 SELECT pg_get_functiondef('public.whatsapp_report_schedules_v1(text,uuid,uuid,jsonb)'::regprocedure) INTO definition;
 addition:=$body$ -- Include-goals option is daily-only, boolean, and defaults off for old configurations.
 IF c ? 'includeGoals' AND jsonb_typeof(c->'includeGoals') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 c:=CASE WHEN c->>'reportType'='daily_production' THEN c||jsonb_build_object('includeGoals',coalesce(c->'includeGoals','false'::jsonb)) ELSE c-'includeGoals' END;
$body$;
 IF position(addition IN definition)=0 THEN RAISE EXCEPTION 'WHATSAPP_GOALS_PATCH_TARGET'; END IF;
 EXECUTE replace(definition,addition,'');
 SELECT pg_get_functiondef('public.whatsapp_report_run_v1(text,uuid,uuid,jsonb)'::regprocedure) INTO definition;
 addition:=$body$   -- Compare the frozen option as well as report type. Missing legacy daily means false.
   OR (draft->'selection' ? 'includeGoals' AND jsonb_typeof(draft->'selection'->'includeGoals') IS DISTINCT FROM 'boolean')
   OR (r.config->>'reportType'='daily_production' AND coalesce(draft->'selection'->'includeGoals','false'::jsonb) IS DISTINCT FROM coalesce(r.config->'includeGoals','false'::jsonb))
   OR (r.config->>'reportType'<>'daily_production' AND coalesce(draft->'selection'->'includeGoals','false'::jsonb)<>'false'::jsonb)
$body$;
 IF position(addition IN definition)=0 THEN RAISE EXCEPTION 'WHATSAPP_GOALS_PATCH_TARGET'; END IF;
 EXECUTE replace(definition,addition,'');
END $patch$;
NOTIFY pgrst,'reload schema';
COMMIT;
