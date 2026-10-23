-- Remove only the exact new search objects. No business facts are touched.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $rollback_guard$
BEGIN
 IF to_regprocedure('private.mobile_piece_search_normalize_v1(text)') IS NOT NULL AND NOT coalesce((SELECT md5(prosrc)='dbe1240e874a0b63540114be9298885b' AND proowner='postgres'::regrole AND NOT prosecdef AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee NOT IN('postgres'::regrole,'authenticated'::regrole) OR a.privilege_type<>'EXECUTE' OR a.is_grantable) AND has_function_privilege('authenticated',oid,'EXECUTE') FROM pg_proc WHERE oid=to_regprocedure('private.mobile_piece_search_normalize_v1(text)')),false) THEN RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_ROLLBACK_DRIFT'; END IF;
 IF to_regprocedure('public.search_mobile_pieces_v1(text,jsonb,integer,integer)') IS NOT NULL AND NOT coalesce((SELECT md5(prosrc)='ac813594d2fcc4c9bf31167c6fc19af4' AND proowner='postgres'::regrole AND NOT prosecdef AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee NOT IN('postgres'::regrole,'authenticated'::regrole) OR a.privilege_type<>'EXECUTE' OR a.is_grantable) AND has_function_privilege('authenticated',oid,'EXECUTE') FROM pg_proc WHERE oid=to_regprocedure('public.search_mobile_pieces_v1(text,jsonb,integer,integer)')),false) THEN RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_ROLLBACK_DRIFT'; END IF;
END $rollback_guard$;
DROP FUNCTION IF EXISTS public.search_mobile_pieces_v1(text,jsonb,integer,integer);
DROP FUNCTION IF EXISTS private.mobile_piece_search_normalize_v1(text);
NOTIFY pgrst,'reload schema';
COMMIT;
