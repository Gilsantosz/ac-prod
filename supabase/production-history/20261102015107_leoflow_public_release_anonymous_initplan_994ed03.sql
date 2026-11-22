-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261102015107 / nome leoflow_public_release_anonymous_initplan_994ed03. Registro histórico: NÃO reaplicar.

BEGIN;
SET LOCAL search_path=pg_catalog,public,pg_temp;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $marker_upgrade$
DECLARE definition text;source text;metadata jsonb;before_state jsonb;after_state jsonb;saved record;old_fragment text;new_fragment text;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'PUBLIC_MARKER_OWNER_REQUIRED'; END IF;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'PUBLIC_MARKER_BASELINE_CONTRACT_DRIFT'; END IF;
 SELECT pg_get_functiondef(p.oid),p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT definition,source,metadata FROM pg_proc p
 WHERE p.oid='public.get_public_collection_release()'::regprocedure;
 before_state:=jsonb_build_object('definition',definition,'metadata',metadata);
 SELECT * INTO saved FROM private.file_job_contract_journal_v1 WHERE name='public_release_anonymous_initplan_v1' FOR UPDATE;
 IF FOUND THEN
  IF saved.before_snapshot IS NULL OR saved.after_snapshot IS NULL THEN RAISE EXCEPTION 'PUBLIC_MARKER_INCOMPLETE_JOURNAL';END IF;
  IF before_state=saved.after_snapshot THEN RETURN; END IF;
  IF before_state IS DISTINCT FROM saved.before_snapshot THEN RAISE EXCEPTION 'PUBLIC_MARKER_REAPPLY_DRIFT'; END IF;
 END IF;
 IF md5(definition)<>'977b46d7155cd1941102b4563bcebee2' OR md5(source)<>'c98447e7c6eea3b3dbffe0947f6a447c'
 OR pg_get_userbyid((metadata->>'proowner')::oid)<>'postgres' OR metadata->>'prosecdef'<>'true' OR metadata->>'provolatile'<>'s'
 OR metadata->'proconfig' IS DISTINCT FROM '["search_path=pg_catalog, public, pg_temp"]'::jsonb
 OR metadata->'proacl' IS DISTINCT FROM '["postgres=X/postgres","service_role=X/postgres","anon=X/postgres","authenticated=X/postgres"]'::jsonb
 THEN RAISE EXCEPTION 'PUBLIC_MARKER_SOURCE_DRIFT'; END IF;
 old_fragment:=$old$        WHERE tag.active IS TRUE
$old$;new_fragment:=$new$        WHERE tag.active IS TRUE
          AND (SELECT CASE
            -- A fresh per-statement plan guard, never an authorization cache.
            -- Unknown dependency metadata retains the original protected scan.
            WHEN EXISTS(SELECT 1 FROM (VALUES
              ('private.ws_matches_in_sector(uuid,text,jsonb)','37db56c663b5bbb8fc68a82b34de25db','plpgsql',true),
              ('private.ws_requested_sector()','3cc1b6b86cdf27afea9b6b537fcaa0a9','plpgsql',true),
              ('private.file_job_actor_v1()','bb4248067dcbb8b214271be717658214','plpgsql',true),
              ('auth.role()','f31486fed08a7402e89d4aa71b0ad273','sql',false)
            ) expected(identity,source_md5,language,definer)
              LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected.identity)
              LEFT JOIN pg_language l ON l.oid=p.prolang
              WHERE p.oid IS NULL OR md5(p.prosrc)<>expected.source_md5
                OR p.provolatile<>'s' OR p.prosecdef<>expected.definer
                OR l.lanname<>expected.language OR p.proisstrict OR p.proretset)
              OR NOT coalesce((SELECT c.relkind='v' AND pg_get_userbyid(c.relowner)='postgres'
                AND c.reloptions=ARRAY['security_barrier=true','security_invoker=true']::text[]
                AND md5(pg_get_viewdef(c.oid,true))='c55e68f9fd26e0a32ead01a4e20d4f78'
                AND (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(c.relacl) x)=
                    (SELECT array_agg(x::text ORDER BY x::text) FROM unnest('{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=r/postgres}'::aclitem[]) x)
                FROM pg_class c WHERE c.oid=to_regclass('sector_workspace.production_tags')),false)
              THEN true
            WHEN auth.role() IS DISTINCT FROM 'anon' THEN true
            WHEN private.file_job_actor_v1() IS NOT NULL THEN true
            -- With no actor the exact matcher rejects every anon row. Keep
            -- workspace headers on the original path, including their errors.
            ELSE coalesce((coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb->>'x-client-info') LIKE 'acprod-workspace/%',false)
          END)
$new$;
 IF cardinality(string_to_array(source,old_fragment))<>2 THEN RAISE EXCEPTION 'PUBLIC_MARKER_FRAGMENT_DRIFT'; END IF;
 EXECUTE replace(definition,old_fragment,new_fragment);
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid='public.get_public_collection_release()'::regprocedure) IS DISTINCT FROM metadata
 OR (SELECT prosrc FROM pg_proc WHERE oid='public.get_public_collection_release()'::regprocedure) IS DISTINCT FROM replace(source,old_fragment,new_fragment)
 THEN RAISE EXCEPTION 'PUBLIC_MARKER_UNEXPECTED_CHANGE';END IF;
 after_state:=jsonb_build_object('definition',pg_get_functiondef('public.get_public_collection_release()'::regprocedure),'metadata',metadata);
 IF saved.after_snapshot IS NOT NULL AND saved.after_snapshot IS DISTINCT FROM after_state THEN RAISE EXCEPTION 'PUBLIC_MARKER_REAPPLY_POSTFLIGHT'; END IF;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'PUBLIC_MARKER_POSTFLIGHT_CONTRACT_DRIFT'; END IF;
 IF saved.name IS NULL THEN INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot,after_snapshot)
 VALUES('public_release_anonymous_initplan_v1',before_state,after_state);END IF;
END $marker_upgrade$;
NOTIFY pgrst,'reload schema';
COMMIT;
