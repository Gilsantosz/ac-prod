-- Disable only the new initial contracts; preserve all rows and generation.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $initial_guard$
DECLARE item record;p pg_catalog.pg_proc;
BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('private.consultation_initial_all_v2(text,uuid,integer)','47800c054ffbea879d43a47f8ca63f64'),
 ('public.get_order_consultation_initial_v2(text,uuid,integer,integer)','fca7ce0003e1229c3890a490a1bc6440')
 ) expected(identity,source_md5) LOOP
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure(item.identity);
 IF FOUND AND (md5(p.prosrc) IS DISTINCT FROM item.source_md5 OR pg_get_userbyid(p.proowner)<>'postgres'
 OR p.prosecdef OR p.provolatile<>'s' OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
 OR (p.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}' AND p.proacl::text IS DISTINCT FROM '{postgres=X/postgres}')
 OR p.prorettype<>'jsonb'::regtype OR p.proretset OR p.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql'))
 THEN RAISE EXCEPTION 'CONSULTATION_INITIAL_CONTRACT_DRIFT: %',item.identity; END IF;
 END LOOP;
END $initial_guard$;

REVOKE ALL ON FUNCTION private.consultation_initial_all_v2(text,uuid,integer),public.get_order_consultation_initial_v2(text,uuid,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
