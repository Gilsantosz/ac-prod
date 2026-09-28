SELECT test.ok((SELECT count(*)>=3 FROM public.collection_work_teams),'rollback preserves historical rosters');
SELECT test.ok((SELECT count(*)>2000 FROM public.production_entries),'rollback preserves production');
SELECT test.ok(NOT (public.get_collection_teams_release_v1()->>'ready')::boolean,'rollback closes release gate');
SELECT test.ok(NOT has_function_privilege('authenticated','public.operator_team_login_v1(text,text,text,jsonb)','EXECUTE'),'rollback disables new team login');
SELECT test.ok((SELECT count(*)=0 FROM pg_trigger WHERE tgrelid='public.operator_sessions'::regclass AND tgname LIKE '%collection_team%'),'rollback removes only team session triggers');
SELECT count(*) AS passed_assertions FROM test.checks;
