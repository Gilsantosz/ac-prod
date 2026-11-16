SET fixture.sector='11111111-1111-4111-8111-111111111111';
CREATE FUNCTION public.fixture_reader(source text,query jsonb DEFAULT '{}',cells text[] DEFAULT ARRAY['Corte']) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.report_recipient_source_rows_v1('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111',NULL,'22222222-2222-4222-8222-222222222222',cells,source,query)
$$;
DO $$ DECLARE r jsonb; denied boolean; BEGIN
 IF has_function_privilege('service_role','private.file_job_actor_v1()','EXECUTE') THEN RAISE EXCEPTION 'sealed ACL broadened'; END IF;
 IF has_function_privilege('authenticated','public.report_recipient_source_rows_v1(uuid,uuid,uuid,uuid,text[],text,jsonb)','EXECUTE') OR has_function_privilege('anon','public.report_recipient_source_rows_v1(uuid,uuid,uuid,uuid,text[],text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'reader exposed'; END IF;
 r:=public.fixture_reader('production_entries','{"from":"2026-11-12","to":"2026-11-12","offset":0,"limit":1}');
 IF jsonb_array_length(r->'rows')<>1 OR r->'rows'->0->>'produced'<>'10' OR (r->'rows'->0) ?| ARRAY['notes','sector_id'] THEN RAISE EXCEPTION 'production source not scoped/projected'; END IF;
 r:=public.fixture_reader('production_entries','{"from":"2026-11-12","to":"2026-11-12","offset":1,"limit":1}');
 IF jsonb_array_length(r->'rows')<>0 THEN RAISE EXCEPTION 'pagination leaked another cell/sector'; END IF;
 r:=public.fixture_reader('production_daily_goals','{"to":"2026-11-12"}');
 IF jsonb_array_length(r->'rows')<>1 OR r->'rows'->0->>'cell_name'<>'Corte' THEN RAISE EXCEPTION 'goals not scoped'; END IF;
 IF jsonb_array_length(public.fixture_reader('workday_calendar','{"from":"2026-11-12","to":"2026-11-12"}')->'rows')<>2 THEN RAISE EXCEPTION 'calendar lost global or leaked cell'; END IF;
 IF jsonb_array_length(public.fixture_reader('cells')->'rows')<>2 THEN RAISE EXCEPTION 'fullScope registry narrowed'; END IF;
 r:=public.fixture_reader('production_lots');
 IF r->>'count'<>'1' OR r->'rows'->0->>'lot_code'<>'LOT-A' THEN RAISE EXCEPTION 'lots not scoped'; END IF;
 r:=public.fixture_reader('collection_stage_facts','{"lotIds":["44444444-4444-4444-8444-444444444444"]}');
 IF r->>'count'<>'1' OR r->'rows'->0->>'unit_of_measure'<>'m²' OR r->'rows'->0->>'quantity'<>'5' THEN RAISE EXCEPTION 'unit or reading scope changed'; END IF;
 denied:=false; BEGIN PERFORM public.fixture_reader('collection_stage_facts','{"lotIds":["55555555-5555-4555-8555-555555555555"]}'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_RECIPIENT_CELL_DENIED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'foreign cell lot accepted'; END IF;
 denied:=false; BEGIN PERFORM public.fixture_reader('production_entries','{"from":"2026-11-12","to":"2026-11-12"}',ARRAY['Bordo']); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_RECIPIENT_CELL_DENIED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'foreign cell requested'; END IF;
 denied:=false; BEGIN PERFORM public.fixture_reader('profiles'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_SOURCE_QUERY_INVALID' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'arbitrary source accepted'; END IF;
 PERFORM set_config('fixture.sector','99999999-9999-4999-8999-999999999999',true);
 denied:=false; BEGIN PERFORM public.fixture_reader('cells'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'WORKSPACE_ACCESS_DENIED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'header mismatch accepted'; END IF;
 PERFORM set_config('fixture.sector','11111111-1111-4111-8111-111111111111',true);
 UPDATE public.profiles SET active=false WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 denied:=false; BEGIN PERFORM public.fixture_reader('cells'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_ACCESS_DENIED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'revoked actor accepted'; END IF;
 UPDATE public.profiles SET active=true WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 IF NOT private.recipient_report_cell_allowed_v1('Furação',ARRAY['Furação '],ARRAY['Furação ']) THEN RAISE EXCEPTION 'unique historical whitespace lost'; END IF;
 IF private.recipient_report_cell_allowed_v1('Furação',ARRAY['Furação '],ARRAY['Furação','Furação ']) THEN RAISE EXCEPTION 'exact identity widened'; END IF;
 IF NOT private.recipient_report_cell_allowed_v1('Borda',ARRAY['Bordo'],ARRAY['Bordo']) THEN RAISE EXCEPTION 'known unique alias lost'; END IF;
 IF EXISTS(SELECT 1 FROM public.reader_before b WHERE b.value IS DISTINCT FROM CASE WHEN b.name='acl' THEN (SELECT proacl::text FROM pg_proc WHERE oid='private.file_job_actor_v1()'::regprocedure) ELSE md5(pg_get_viewdef(b.name::regclass,true)) END) THEN RAISE EXCEPTION 'sealed dependency changed'; END IF;
END $$;
-- Demonstrate the original service-role failure and the guarded bridge success.
SET ROLE service_role;
DO $$ DECLARE denied boolean:=false; r jsonb; BEGIN
 BEGIN PERFORM * FROM public.ws_data_production_entries LIMIT 1; EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'fixture did not reproduce original ACL failure'; END IF;
 r:=public.report_recipient_source_rows_v1('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111',NULL,'22222222-2222-4222-8222-222222222222',ARRAY['Corte'],'production_entries','{"from":"2026-11-12","to":"2026-11-12"}');
 IF jsonb_array_length(r->'rows')<>1 THEN RAISE EXCEPTION 'bridge failed under actual service role'; END IF;
END $$;
RESET ROLE;
SELECT 'recipient reader role, ACL, scope and projection checks passed' AS result;
