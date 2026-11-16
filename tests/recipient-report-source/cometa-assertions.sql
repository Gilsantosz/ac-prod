SET fixture.sector='11111111-1111-4111-8111-111111111111';
CREATE FUNCTION public.fixture_cometa(cells text[] DEFAULT ARRAY['Corte','Bordo']) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.report_recipient_lot_progress_v1('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111',NULL,'22222222-2222-4222-8222-222222222222',cells)
$$;
CREATE TABLE public.cometa_before AS SELECT 'pieces' name,md5(jsonb_agg(to_jsonb(p) ORDER BY id)::text) value FROM public.production_pieces p
 UNION ALL SELECT 'batches',md5(jsonb_agg(to_jsonb(b) ORDER BY id)::text) FROM public.promob_import_batches b
 UNION ALL SELECT 'accounting',md5(pg_get_functiondef('public.production_piece_accounting_for_scope(uuid,uuid)'::regprocedure));
DO $$ DECLARE r jsonb; denied boolean; BEGIN
 r:=public.fixture_cometa();
 IF r->'totals'<>'{"planned":8,"completed":5,"lot_count":2,"order_count":3,"load_count":1}'::jsonb THEN RAISE EXCEPTION 'logical root counts or cross-batch load identity incorrect'; END IF;
 IF r->>'excluded_pending_batches'<>'1' OR jsonb_array_length(r->'orders')<>3 OR r::text LIKE '%OTHER-SECTOR%' OR r::text LIKE '%ARCHIVED%' THEN RAISE EXCEPTION 'catalog scope incorrect'; END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(r->'orders') x WHERE x->>'order_number'='ORDER-A')<>2 THEN RAISE EXCEPTION 'same order number merged across batches'; END IF;
 IF r IS DISTINCT FROM public.fixture_cometa() THEN RAISE EXCEPTION 'unchanged source produced unstable snapshot'; END IF;
 IF r ?| ARRAY['customer_name','phone','root_piece_id','raw_data'] THEN RAISE EXCEPTION 'extra data exposed'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(r->'lots') x WHERE x ?| ARRAY['progress_percent','completed_operations','total_operations']) THEN RAISE EXCEPTION 'operations misrepresented as pieces'; END IF;
 denied:=false; BEGIN PERFORM public.fixture_cometa(ARRAY['Corte']); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_LOT_FULL_SCOPE_REQUIRED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'partial selection authorized full-route report'; END IF;
 UPDATE public.report_contacts SET active=false;
 denied:=false; BEGIN PERFORM public.fixture_cometa(); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_RECIPIENT_CELL_DENIED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'revoked recipient accepted'; END IF;
 UPDATE public.report_contacts SET active=true;
 UPDATE public.profiles SET active=false WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 denied:=false; BEGIN PERFORM public.fixture_cometa(); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_ACCESS_DENIED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'revoked actor accepted'; END IF;
 UPDATE public.profiles SET active=true WHERE id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 PERFORM set_config('fixture.sector','99999999-9999-4999-8999-999999999999',true);
 denied:=false; BEGIN PERFORM public.fixture_cometa(); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'WORKSPACE_ACCESS_DENIED' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'other sector accepted'; END IF;
 PERFORM set_config('fixture.sector','11111111-1111-4111-8111-111111111111',true);
 IF has_function_privilege('authenticated','public.report_recipient_lot_progress_v1(uuid,uuid,uuid,uuid,text[])','EXECUTE') OR has_function_privilege('anon','public.report_recipient_lot_progress_v1(uuid,uuid,uuid,uuid,text[])','EXECUTE') THEN RAISE EXCEPTION 'reader exposed'; END IF;
END $$;
BEGIN;
-- Whole-order standard manual credit cannot hide a pending special operation
-- or an open replacement. Root 3 gets legitimate manual credit, root 4 does not.
UPDATE public.fixture_stage_progress SET value=jsonb_set(value,'{lot_stages,20000000-0000-4000-8000-000000000001}','[{"required_pieces":6,"remaining_pieces":0,"replacement_pending_pieces":0}]') WHERE batch_id='10000000-0000-4000-8000-000000000001';
DO $$ BEGIN IF public.fixture_cometa()->'totals'->>'completed'<>'6' THEN RAISE EXCEPTION 'manual credit hid special pending route or replacement'; END IF; END $$;
ROLLBACK;
BEGIN;
-- A worker cache session is rejected, never silently changed or trusted.
SET LOCAL acprod.collection_v3_projection_cache='on';
DO $$ DECLARE denied boolean:=false; BEGIN
 BEGIN PERFORM public.fixture_cometa(); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_QUERY_INCOMPLETE' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied OR current_setting('acprod.collection_v3_projection_cache')<>'on' THEN RAISE EXCEPTION 'cache context was consumed or modified'; END IF;
END $$;
ROLLBACK;
BEGIN;
UPDATE public.fixture_stage_progress SET value='{"lot_stages":{}}';
DO $$ DECLARE denied boolean:=false; BEGIN
 BEGIN PERFORM public.fixture_cometa(); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_LOT_SOURCE_INCOMPLETE' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'missing route projection silently treated complete'; END IF;
END $$;
ROLLBACK;
BEGIN;
UPDATE public.production_lots SET order_number=NULL WHERE id='20000000-0000-4000-8000-000000000001';
DO $$ DECLARE denied boolean:=false; BEGIN
 BEGIN PERFORM public.fixture_cometa(); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_LOT_SOURCE_INCOMPLETE' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'missing order silently omitted'; END IF;
END $$;
ROLLBACK;
BEGIN;
-- An active order can exist without a physical root. Never omit it and then
-- redefine the order total to make an incomplete listing appear complete.
INSERT INTO public.production_lots(id,sector_id,pcp_import_batch_id,order_number) VALUES(gen_random_uuid(),'11111111-1111-4111-8111-111111111111','10000000-0000-4000-8000-000000000001','EMPTY-ORDER');
DO $$ DECLARE denied boolean:=false; BEGIN
 BEGIN PERFORM public.fixture_cometa(); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_LOT_SOURCE_INCOMPLETE' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'active order without roots silently omitted'; END IF;
END $$;
ROLLBACK;
BEGIN;
INSERT INTO public.production_lots(id,sector_id,pcp_import_batch_id,order_number) SELECT gen_random_uuid(),'11111111-1111-4111-8111-111111111111','10000000-0000-4000-8000-000000000001','EXCESS-'||n FROM generate_series(1,1001)n;
DO $$ DECLARE denied boolean:=false; BEGIN
 BEGIN PERFORM public.fixture_cometa(); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_LOT_REPORT_TOO_LARGE' THEN RAISE; END IF; denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'oversized report silently truncated'; END IF;
END $$;
ROLLBACK;
BEGIN READ ONLY;
SET LOCAL ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.report_recipient_lot_progress_v1('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111',NULL,'22222222-2222-4222-8222-222222222222',ARRAY['Corte','Bordo']);
 IF r->'totals'->>'completed'<>'5' THEN RAISE EXCEPTION 'read-only service role failed'; END IF;
END $$;
ROLLBACK;
DO $$ BEGIN
 IF (SELECT proconfig FROM pg_proc WHERE oid='public.report_recipient_lot_progress_v1(uuid,uuid,uuid,uuid,text[])'::regprocedure) IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[] THEN RAISE EXCEPTION 'report reader attempts to configure protected parameters'; END IF;
 IF (SELECT value FROM public.cometa_before WHERE name='pieces') IS DISTINCT FROM (SELECT md5(jsonb_agg(to_jsonb(p) ORDER BY id)::text) FROM public.production_pieces p)
  OR (SELECT value FROM public.cometa_before WHERE name='batches') IS DISTINCT FROM (SELECT md5(jsonb_agg(to_jsonb(b) ORDER BY id)::text) FROM public.promob_import_batches b)
  OR (SELECT value FROM public.cometa_before WHERE name='accounting') IS DISTINCT FROM md5(pg_get_functiondef('public.production_piece_accounting_for_scope(uuid,uuid)'::regprocedure)) THEN RAISE EXCEPTION 'reader mutated canonical data or helper'; END IF;
END $$;
SELECT 'COMETA root completion, special stages, replacements, grouping, scope, bounds and read-only checks passed' AS result;
