SET fixture.sector='11111111-1111-4111-8111-111111111111';
CREATE FUNCTION public.fixture_manual(cells text[] DEFAULT ARRAY['Corte'],shifts text[] DEFAULT ARRAY['1º Turno'],day date DEFAULT '2026-11-12') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.report_recipient_manual_source_v1('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111',NULL,'22222222-2222-4222-8222-222222222222',day,cells,shifts)
$$;
DO $$ DECLARE r jsonb; denied boolean; BEGIN
 r:=public.fixture_manual();
 IF r->>'absenceDetails'<>'true' OR jsonb_array_length(r->'report'->'absences')<>2 THEN RAISE EXCEPTION 'manual absence scope incorrect'; END IF;
 IF r->'report'->'absences'->0->>'name'<>'Pessoa permitida' OR r->'report'->'absences'->0->>'reason'<>'Motivo registrado' THEN RAISE EXCEPTION 'recorded details missing'; END IF;
 IF r::text LIKE '%PRIVATE-%' OR EXISTS(SELECT 1 FROM jsonb_array_elements(r->'report'->'absences') a WHERE a ?| ARRAY['id','employee_id','operator_id','registration','cells','revision']) THEN RAISE EXCEPTION 'private identifiers or scope leaked'; END IF;
 IF public.fixture_manual(ARRAY['Corte'],ARRAY['1º Turno'],'2026-11-13') IS NOT NULL THEN RAISE EXCEPTION 'missing report invented'; END IF;
 IF public.telegram_manual_report_v1('2026-11-12')::text LIKE '%Pessoa permitida%' THEN RAISE EXCEPTION 'legacy RPC broadened'; END IF;
 denied:=false; BEGIN PERFORM public.fixture_manual(ARRAY['Bordo']); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_RECIPIENT_CELL_DENIED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'unauthorized cell accepted'; END IF;
 denied:=false; BEGIN PERFORM public.fixture_manual(ARRAY['Corte'],ARRAY[]::text[]); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_CONFIGURATION_INVALID' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'invalid shift accepted'; END IF;
 UPDATE public.report_contacts SET active=false;
 denied:=false; BEGIN PERFORM public.fixture_manual(); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_RECIPIENT_CELL_DENIED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'revoked recipient accepted'; END IF;
 UPDATE public.report_contacts SET active=true;
 UPDATE public.profiles SET active=false WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 denied:=false; BEGIN PERFORM public.fixture_manual(); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_ACCESS_DENIED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'revoked actor accepted'; END IF;
 UPDATE public.profiles SET active=true WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 PERFORM set_config('fixture.sector','99999999-9999-4999-8999-999999999999',true);
 denied:=false; BEGIN PERFORM public.fixture_manual(); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'WORKSPACE_ACCESS_DENIED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'foreign sector accepted'; END IF;
 PERFORM set_config('fixture.sector','11111111-1111-4111-8111-111111111111',true);
 IF has_function_privilege('authenticated','public.report_recipient_manual_source_v1(uuid,uuid,uuid,uuid,date,text[],text[])','EXECUTE') OR has_function_privilege('anon','public.report_recipient_manual_source_v1(uuid,uuid,uuid,uuid,date,text[],text[])','EXECUTE') THEN RAISE EXCEPTION 'manual source exposed'; END IF;
 IF (SELECT value FROM public.reader_before WHERE name='manual_rpc') IS DISTINCT FROM (SELECT md5(prosrc)||coalesce(proacl::text,'') FROM pg_proc WHERE oid='public.telegram_manual_report_v1(date)'::regprocedure) THEN RAISE EXCEPTION 'legacy manual contract changed'; END IF;
END $$;
SET ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.report_recipient_manual_source_v1('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111',NULL,'22222222-2222-4222-8222-222222222222','2026-11-12',ARRAY['Corte'],ARRAY['1º Turno']);
 IF jsonb_array_length(r->'report'->'absences')<>2 THEN RAISE EXCEPTION 'service role failed'; END IF;
END $$;
RESET ROLE;
SET request.jwt.claim.role='authenticated';
DO $$ DECLARE denied boolean:=false; BEGIN
 BEGIN PERFORM public.fixture_manual(); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'SERVICE_ROLE_REQUIRED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'non-service caller accepted'; END IF;
END $$;
RESET request.jwt.claim.role;
SELECT 'recipient manual source scope, revocation, projection and ACL checks passed' AS result;
