-- Extend the existing catalog-only seal to the tested indexed manifest.
-- Keep every original authorization, function metadata and dependency check.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='1s';
DO $seal$
DECLARE current_hash text; marker jsonb;
BEGIN
 SELECT md5(prosrc) INTO current_hash FROM pg_proc WHERE oid='public.get_dashboard_external_completion_release_v2()'::regprocedure;
 IF current_hash='dad937f53e80b5aa50c7e12c2e73534f' THEN
  EXECUTE 'CREATE OR REPLACE FUNCTION public.get_dashboard_external_completion_release_v2()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''pg_catalog''
AS $function$
WITH expected AS (
 SELECT * FROM jsonb_to_recordset($release_metadata$[{"signature":"private.dashboard_external_completion_metrics_v1(date,date)","body_md5":"922d2731ecb1823d871bf0a59d3bb6cf","language":"plpgsql","prosecdef":true,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s","plan_cache_mode=force_generic_plan"],"owner":"postgres","acl":"{postgres=X/postgres,authenticated=X/postgres}","returns":"jsonb","schema":"private","name":"dashboard_external_completion_metrics_v1","arguments":"date, date"},{"signature":"get_dashboard_external_completion_metrics_v1(date,date)","body_md5":"3120cbcdd9f6b80fdc6869b258b6a95b","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog"],"owner":"postgres","acl":"{postgres=X/postgres,authenticated=X/postgres}","returns":"jsonb","schema":"public","name":"get_dashboard_external_completion_metrics_v1","arguments":"date, date"},{"signature":"private.external_completion_snapshot_projection_v1(jsonb,boolean)","body_md5":"eaade13ed0c5e3be1730d91025f62fb0","language":"sql","prosecdef":false,"provolatile":"i","proisstrict":false,"proretset":false,"proparallel":"s","proconfig":["search_path=pg_catalog"],"owner":"postgres","acl":"{postgres=X/postgres}","returns":"jsonb","schema":"private","name":"external_completion_snapshot_projection_v1","arguments":"jsonb, boolean"},{"signature":"private.refresh_external_completion_decision_projection_v1()","body_md5":"0731f6581b6bb22e8beab4692416f5fa","language":"plpgsql","prosecdef":true,"provolatile":"v","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog"],"owner":"postgres","acl":"{postgres=X/postgres}","returns":"trigger","schema":"private","name":"refresh_external_completion_decision_projection_v1","arguments":""},{"signature":"private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb)","body_md5":"e35642feeae5f4cede589f58abe64427","language":"sql","prosecdef":false,"provolatile":"i","proisstrict":false,"proretset":true,"proparallel":"s","proconfig":["search_path=pg_catalog"],"owner":"postgres","acl":"{postgres=X/postgres}","returns":"record","schema":"private","name":"external_completion_audit_projection_v1","arguments":"uuid, text[], jsonb, jsonb"},{"signature":"private.dashboard_external_completion_batch_v2(date,date,uuid)","schema":"private","name":"dashboard_external_completion_batch_v2","arguments":"date, date, uuid","body_md5":"73a99e862fe0209c43d51a2604fa944a","language":"plpgsql","prosecdef":true,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s","plan_cache_mode=force_generic_plan"],"owner":"postgres","acl":"{postgres=X/postgres,authenticated=X/postgres}","returns":"jsonb"},{"signature":"private.dashboard_external_completion_manifest_v2(date,date)","schema":"private","name":"dashboard_external_completion_manifest_v2","arguments":"date, date","body_md5":"382d3d02d1414486f83f5f40d0d0b5ef","language":"plpgsql","prosecdef":true,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog","statement_timeout=20s","plan_cache_mode=force_generic_plan"],"owner":"postgres","acl":"{postgres=X/postgres,authenticated=X/postgres}","returns":"jsonb"},{"signature":"public.get_dashboard_external_completion_batch_v2(date,date,uuid)","schema":"public","name":"get_dashboard_external_completion_batch_v2","arguments":"date, date, uuid","body_md5":"e3c523e2d09e10f15beed92ff83653bc","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog"],"owner":"postgres","acl":"{postgres=X/postgres,authenticated=X/postgres}","returns":"jsonb"},{"signature":"public.get_dashboard_external_completion_manifest_v2(date,date)","schema":"public","name":"get_dashboard_external_completion_manifest_v2","arguments":"date, date","body_md5":"b2442c268399a4f4121f6ef44d96ecf2","language":"sql","prosecdef":false,"provolatile":"s","proisstrict":false,"proretset":false,"proparallel":"u","proconfig":["search_path=pg_catalog"],"owner":"postgres","acl":"{postgres=X/postgres,authenticated=X/postgres}","returns":"jsonb"}]$release_metadata$::jsonb)
 AS x(schema text,name text,arguments text,body_md5 text,language text,prosecdef boolean,provolatile text,proisstrict boolean,proretset boolean,proparallel text,proconfig text[],owner text,acl text,returns text)
), functions_ready AS (
 SELECT NOT EXISTS(SELECT 1 FROM expected e WHERE NOT EXISTS(
 SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
 WHERE n.nspname=e.schema AND p.proname=e.name AND oidvectortypes(p.proargtypes)=e.arguments
 AND md5(p.prosrc)=e.body_md5 AND l.lanname=e.language AND p.prosecdef=e.prosecdef AND p.provolatile::text=e.provolatile
 AND p.proisstrict=e.proisstrict AND p.proretset=e.proretset AND p.proparallel::text=e.proparallel
 AND p.prokind=''f'' AND NOT p.proleakproof AND p.prorettype::regtype::text=e.returns
 AND p.proconfig=e.proconfig AND pg_get_userbyid(p.proowner)=e.owner AND p.proacl::text=e.acl)) ready
), cache_ready AS (
 SELECT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname=''private'' AND c.relname=''external_completion_decision_projections'' AND c.relrowsecurity AND NOT c.relforcerowsecurity
 AND pg_get_userbyid(c.relowner)=''postgres''
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault(''r'',c.relowner))) a WHERE a.grantee<>c.relowner)
 AND NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid)
 AND NOT EXISTS(SELECT 1 FROM pg_attribute col CROSS JOIN LATERAL aclexplode(col.attacl) a WHERE col.attrelid=c.oid AND a.grantee<>c.relowner)) ready
), trigger_ready AS (
 SELECT EXISTS(SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace pn ON pn.oid=p.pronamespace
 WHERE n.nspname=''private'' AND c.relname=''external_packaging_decisions'' AND t.tgname=''external_completion_decision_projection_refresh''
 AND t.tgenabled=''O'' AND t.tgtype=21 AND cardinality(t.tgattr::smallint[])=0 AND t.tgqual IS NULL AND t.tgnargs=0
 AND pn.nspname=''private'' AND p.proname=''refresh_external_completion_decision_projection_v1'' AND p.pronargs=0) ready
), index_ready AS (
 SELECT EXISTS(SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname=''private'' AND c.relname=''external_packaging_history_piece'' AND i.indisvalid AND i.indisready
 AND md5(pg_get_indexdef(c.oid))=''dc49a478de870ac6a946317933296038'')
 AND EXISTS(SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname=''private'' AND c.relname=''external_packaging_completed_time_v1'' AND i.indisvalid AND i.indisready
 AND md5(pg_get_indexdef(c.oid))=''bade5209fac784956d57178ec7947c76'') ready
), marker AS (
 SELECT p.* FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname=''public'' AND p.proname=''get_dashboard_external_completion_release_v2'' AND p.pronargs=0
)
SELECT jsonb_build_object(''ready'',f.ready AND c.ready AND t.ready AND i.ready AND
 pg_get_userbyid(m.proowner)=''postgres'' AND NOT m.prosecdef AND m.provolatile=''s'' AND NOT m.proretset AND NOT m.proisstrict
 AND m.prokind=''f'' AND m.proparallel=''u'' AND NOT m.proleakproof AND m.prorettype=''jsonb''::regtype
 AND m.prolang=(SELECT oid FROM pg_language WHERE lanname=''sql'') AND m.proconfig=ARRAY[''search_path=pg_catalog'']::text[]
 AND m.proacl::text=''{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres}'',
 ''release_version'',''20261103_dashboard_concurrent_import_reads_v1'',''migration_version'',''20261103150727'',
 ''contract'',''dashboard-external-completion/2/batch/922d2731ecb1823d871bf0a59d3bb6cf'',''marker_body_md5'',md5(m.prosrc)) FROM functions_ready f,cache_ready c,trigger_ready t,index_ready i,marker m
$function$
';
 ELSIF current_hash IS DISTINCT FROM '8c7acc9af88887f6201b5f0a760dfe82' THEN
  RAISE EXCEPTION 'CONCURRENT_IMPORT_RELEASE_MARKER_DRIFT';
 END IF;
 marker:=public.get_dashboard_external_completion_release_v2();
 IF marker->>'ready' IS DISTINCT FROM 'true' OR marker->>'marker_body_md5' IS DISTINCT FROM '8c7acc9af88887f6201b5f0a760dfe82'
 OR marker->>'migration_version' IS DISTINCT FROM '20261103150727' THEN
  RAISE EXCEPTION 'CONCURRENT_IMPORT_RELEASE_NOT_PROVEN';
 END IF;
END $seal$;
NOTIFY pgrst,'reload schema';
COMMIT;
