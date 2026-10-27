-- Authenticated verification using synthetic report facts. Everything rolls back.
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',(SELECT id FROM public.profiles WHERE active AND role='admin' ORDER BY id LIMIT 1),'role','authenticated')::text,true);
SELECT set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||(SELECT id FROM public.sectors WHERE active AND name='LSM' LIMIT 1))::text,true);
SET LOCAL ROLE authenticated;
DO $probe$
DECLARE r jsonb; b jsonb; corrected jsonb; aid uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); cid uuid;
BEGIN
 r:=public.manual_daily_report_v1('2000-02-02');
 IF (r->>'revision')::int<>0 THEN RAISE EXCEPTION 'PROBE_DATE_OCCUPIED'; END IF;
 SELECT (x->>'id')::uuid INTO cid FROM jsonb_array_elements(r->'cells') x WHERE x->>'name'='Corte' LIMIT 1;
 IF cid IS NULL THEN RAISE EXCEPTION 'PROBE_CELL_UNAVAILABLE'; END IF;
 b:=jsonb_build_object('date','2000-02-02','shift','1º Turno','supervisors','{}'::jsonb,
  'rows',jsonb_build_array(jsonb_build_object('key','s1','cell_id',cid,'values',jsonb_build_object('1º Turno','7'),'total','')),
  'absences',jsonb_build_array(jsonb_build_object('id',aid,'name','Synthetic rollback validation','type','afastamento','shift','1º Turno','cell_name','Corte','reason','Synthetic rollback validation','started_on','2000-02-02','ended_on',NULL)));
 r:=public.manual_daily_report_v1('2000-02-02',b,0,rid);
 IF jsonb_array_length(r#>'{report,absences}')<>1 THEN RAISE EXCEPTION 'PROBE_CREATE_FAILED'; END IF;
 b:=(r->'report')||jsonb_build_object('absences','[]'::jsonb,'removed_absences',jsonb_build_array(jsonb_build_object('id',aid,'revision',1)));
 rid:=gen_random_uuid();
 corrected:=public.manual_daily_report_v1('2000-02-02',b,(r->>'revision')::int,rid);
 IF corrected#>'{report,absences}'<>'[]'::jsonb THEN RAISE EXCEPTION 'PROBE_REMOVE_FAILED'; END IF;
 IF public.manual_daily_report_v1('2000-02-02',b,(r->>'revision')::int,rid) IS DISTINCT FROM corrected THEN RAISE EXCEPTION 'PROBE_REPLAY_FAILED'; END IF;
 r:=public.manual_daily_report_v1('2000-02-02');
 IF r#>'{report,absences}'<>'[]'::jsonb THEN RAISE EXCEPTION 'PROBE_RELOAD_FAILED'; END IF;
 r:=public.manual_daily_report_v1('2000-02-03');
 IF r->'leaves' @> jsonb_build_array(jsonb_build_object('id',aid)) THEN RAISE EXCEPTION 'PROBE_LEAVE_REAPPEARED'; END IF;
 PERFORM public.get_people_team_directory_v1();
END $probe$;
RESET ROLE;
SELECT 'PEOPLE_LIVE_ROLLBACK_OK' verification;
ROLLBACK;
