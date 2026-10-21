-- Audited administrator production completion: foundation. No production batch is closed by this migration.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
DO $admin_install$
DECLARE item jsonb; current_meta jsonb; target regprocedure; definition text; old_body text;
 journal jsonb; snapshot jsonb; after_objects jsonb:='[]'; target_name text;
BEGIN
 IF to_regclass('private.admin_batch_completion_rollout_v1') IS NOT NULL THEN
  IF (SELECT pg_get_userbyid(relowner)<>'postgres' OR NOT relrowsecurity OR relforcerowsecurity OR coalesce(array_to_string(relacl,','),'')<>'postgres=arwdDxtm/postgres' FROM pg_class WHERE oid='private.admin_batch_completion_rollout_v1'::regclass) OR EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='private.admin_batch_completion_rollout_v1'::regclass) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_JOURNAL_PRIVACY_DRIFT'; END IF;
  EXECUTE 'SELECT payload FROM private.admin_batch_completion_rollout_v1 WHERE phase=$1' INTO journal USING 'foundation';
  IF journal IS NOT NULL THEN
   IF (SELECT jsonb_agg(jsonb_build_object('name',n.nspname||'.'||c.relname,'owner',pg_get_userbyid(c.relowner),'kind',c.relkind,'acl',c.relacl,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'options',c.reloptions,'view',CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid,true) END,'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'acl',a.attacl,'type',format_type(a.atttypid,a.atttypmod),'null',a.attnotnull,'generated',a.attgenerated,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),'constraints',(SELECT jsonb_agg(jsonb_build_object('name',con.conname,'type',con.contype,'validated',con.convalidated,'def',pg_get_constraintdef(con.oid,true)) ORDER BY con.conname) FROM pg_constraint con WHERE con.conrelid=c.oid),'policies',(SELECT jsonb_agg(to_jsonb(p)-'oid' ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid),'triggers',(SELECT jsonb_agg(jsonb_build_object('name',t.tgname,'enabled',t.tgenabled,'def',pg_get_triggerdef(t.oid,true)) ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal)) ORDER BY n.nspname,c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname||'.'||c.relname=ANY('{private.admin_batch_completion_rollout_v1,private.admin_batch_completion_changes,private.admin_batch_completion_context,private.external_packaging_official_imports,public.active_traceability_lots,public.active_traceability_pieces,sector_workspace.promob_import_batches,private.external_packaging_imports,public.promob_import_batches}'::text[])) IS DISTINCT FROM journal->'relation_contract' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_RELATION_DRIFT'; END IF;
   FOR item IN SELECT value FROM jsonb_array_elements(journal->'after_functions') LOOP
    IF (SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure(item->>'identity')) IS DISTINCT FROM item->'metadata' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_INSTALLATION_DRIFT'; END IF;
   END LOOP;
   RETURN;
  END IF;
  IF 'foundation'='foundation' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_UNKNOWN_JOURNAL'; END IF;
 END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_apply(uuid)')) IS DISTINCT FROM '76a4fba88cc023cbe82a1fd4a7256def' OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_apply(uuid)')) IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_SOURCE_DRIFT: private.external_packaging_apply(uuid)'; END IF;
IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_confirm(uuid,text)')) IS DISTINCT FROM '3881f7ff2cdb89855741a051c63b4389' OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_confirm(uuid,text)')) IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_SOURCE_DRIFT: private.external_packaging_confirm(uuid,text)'; END IF;
IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_file(uuid)')) IS DISTINCT FROM 'd2550b1eb32aa2d8dcbb5b66db352e6b' OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_file(uuid)')) IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_SOURCE_DRIFT: private.external_packaging_file(uuid)'; END IF;
IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_get(uuid,integer)')) IS DISTINCT FROM '39aeeec1385f487a761dbbba94367223' OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_get(uuid,integer)')) IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_SOURCE_DRIFT: private.external_packaging_get(uuid,integer)'; END IF;
IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_stop(uuid)')) IS DISTINCT FROM '50372a9b1e632104f22bac408b645588' OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_stop(uuid)')) IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_SOURCE_DRIFT: private.external_packaging_stop(uuid)'; END IF;
IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.get_external_packaging_resolution_v1(uuid,integer)')) IS DISTINCT FROM 'cdf8ae6d4b881f6d74574e82edc4c703' OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('public.get_external_packaging_resolution_v1(uuid,integer)')) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_SOURCE_DRIFT: public.get_external_packaging_resolution_v1(uuid,integer)'; END IF;
IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.refresh_external_packaging_preview_v1(uuid)')) IS DISTINCT FROM '83ed9c7c6c7d6d47892c1e6684d95c0e' OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('public.refresh_external_packaging_preview_v1(uuid)')) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_SOURCE_DRIFT: public.refresh_external_packaging_preview_v1(uuid)'; END IF;
IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.resolve_external_packaging_many_v1(uuid,integer[],text)')) IS DISTINCT FROM '1776a7fbadcca1c64d4c01d76adce695' OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('public.resolve_external_packaging_many_v1(uuid,integer[],text)')) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_SOURCE_DRIFT: public.resolve_external_packaging_many_v1(uuid,integer[],text)'; END IF;
IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.resolve_external_packaging_v1(uuid,integer,text,uuid[],text)')) IS DISTINCT FROM 'ba750cc093ff7b4651d6745d2c2e3b93' OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('public.resolve_external_packaging_v1(uuid,integer,text,uuid[],text)')) IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_SOURCE_DRIFT: public.resolve_external_packaging_v1(uuid,integer,text,uuid[],text)'; END IF;
IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_history_v1(uuid,uuid)')) IS DISTINCT FROM '862e26743071ef14780021db1ede79f2' OR (SELECT proacl::text FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_history_v1(uuid,uuid)')) IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_SOURCE_DRIFT: private.external_packaging_history_v1(uuid,uuid)'; END IF;
IF (SELECT jsonb_build_object('owner',pg_get_userbyid(proowner),'config',proconfig,'volatility',provolatile,'definer',prosecdef) FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_apply(uuid)')) IS DISTINCT FROM '{"owner": "postgres", "config": ["search_path=pg_catalog", "lock_timeout=3s", "statement_timeout=25s"], "volatility": "v", "definer": true}'::jsonb THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_METADATA_DRIFT'; END IF;
IF (SELECT jsonb_build_object('owner',pg_get_userbyid(proowner),'config',proconfig,'volatility',provolatile,'definer',prosecdef) FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_confirm(uuid,text)')) IS DISTINCT FROM '{"owner": "postgres", "config": ["search_path=pg_catalog"], "volatility": "v", "definer": true}'::jsonb THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_METADATA_DRIFT'; END IF;
IF (SELECT jsonb_build_object('owner',pg_get_userbyid(proowner),'config',proconfig,'volatility',provolatile,'definer',prosecdef) FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_file(uuid)')) IS DISTINCT FROM '{"owner": "postgres", "config": ["search_path=pg_catalog"], "volatility": "s", "definer": true}'::jsonb THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_METADATA_DRIFT'; END IF;
IF (SELECT jsonb_build_object('owner',pg_get_userbyid(proowner),'config',proconfig,'volatility',provolatile,'definer',prosecdef) FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_get(uuid,integer)')) IS DISTINCT FROM '{"owner": "postgres", "config": ["search_path=pg_catalog"], "volatility": "s", "definer": true}'::jsonb THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_METADATA_DRIFT'; END IF;
IF (SELECT jsonb_build_object('owner',pg_get_userbyid(proowner),'config',proconfig,'volatility',provolatile,'definer',prosecdef) FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_stop(uuid)')) IS DISTINCT FROM '{"owner": "postgres", "config": ["search_path=pg_catalog"], "volatility": "v", "definer": true}'::jsonb THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_METADATA_DRIFT'; END IF;
IF (SELECT jsonb_build_object('owner',pg_get_userbyid(proowner),'config',proconfig,'volatility',provolatile,'definer',prosecdef) FROM pg_proc WHERE oid=to_regprocedure('public.get_external_packaging_resolution_v1(uuid,integer)')) IS DISTINCT FROM '{"owner": "postgres", "config": ["search_path=pg_catalog"], "volatility": "s", "definer": true}'::jsonb THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_METADATA_DRIFT'; END IF;
IF (SELECT jsonb_build_object('owner',pg_get_userbyid(proowner),'config',proconfig,'volatility',provolatile,'definer',prosecdef) FROM pg_proc WHERE oid=to_regprocedure('public.refresh_external_packaging_preview_v1(uuid)')) IS DISTINCT FROM '{"owner": "postgres", "config": ["search_path=pg_catalog"], "volatility": "v", "definer": true}'::jsonb THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_METADATA_DRIFT'; END IF;
IF (SELECT jsonb_build_object('owner',pg_get_userbyid(proowner),'config',proconfig,'volatility',provolatile,'definer',prosecdef) FROM pg_proc WHERE oid=to_regprocedure('public.resolve_external_packaging_many_v1(uuid,integer[],text)')) IS DISTINCT FROM '{"owner": "postgres", "config": ["search_path=pg_catalog"], "volatility": "v", "definer": true}'::jsonb THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_METADATA_DRIFT'; END IF;
IF (SELECT jsonb_build_object('owner',pg_get_userbyid(proowner),'config',proconfig,'volatility',provolatile,'definer',prosecdef) FROM pg_proc WHERE oid=to_regprocedure('public.resolve_external_packaging_v1(uuid,integer,text,uuid[],text)')) IS DISTINCT FROM '{"owner": "postgres", "config": ["search_path=pg_catalog"], "volatility": "v", "definer": true}'::jsonb THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_METADATA_DRIFT'; END IF;
IF (SELECT jsonb_build_object('owner',pg_get_userbyid(proowner),'config',proconfig,'volatility',provolatile,'definer',prosecdef) FROM pg_proc WHERE oid=to_regprocedure('private.external_packaging_history_v1(uuid,uuid)')) IS DISTINCT FROM '{"owner": "postgres", "config": ["search_path=pg_catalog"], "volatility": "s", "definer": true}'::jsonb THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_METADATA_DRIFT'; END IF;
IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.refresh_pcp_batch_progress(uuid)'::regprocedure)<>'ac5b9d4ae7a9f091f53c9b6328fce87a' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_PROGRESS_SOURCE_DRIFT'; END IF;
IF (SELECT jsonb_build_object('owner',pg_get_userbyid(proowner),'acl',proacl::text,'config',proconfig,'definer',prosecdef,'volatility',provolatile,'parallel',proparallel,'strict',proisstrict,'returns',prorettype::regtype::text,'set',proretset) FROM pg_proc WHERE oid='public.refresh_pcp_batch_progress(uuid)'::regprocedure) IS DISTINCT FROM '{"owner": "postgres", "acl": "{postgres=X/postgres,service_role=X/postgres}", "config": ["search_path=pg_catalog, public, extensions, pg_temp"], "definer": true, "volatility": "v", "parallel": "u", "strict": false, "returns": "jsonb", "set": false}'::jsonb THEN RAISE EXCEPTION 'ADMIN_COMPLETION_PROGRESS_METADATA_DRIFT'; END IF;
IF (SELECT pg_get_userbyid(relowner)<>'postgres' OR reloptions IS DISTINCT FROM ARRAY['security_barrier=true','security_invoker=true'] FROM pg_class WHERE oid='sector_workspace.promob_import_batches'::regclass) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_BATCH_VIEW_METADATA_DRIFT'; END IF;
IF pg_get_viewdef('sector_workspace.promob_import_batches'::regclass,true) IS DISTINCT FROM ' SELECT id,
    integration_id,
    source_type,
    file_name,
    file_hash,
    promob_project_code,
    promob_project_name,
    customer_name,
    order_code,
    raw_xml_storage_path,
    raw_json_storage_path,
    status,
    error_message,
    imported_by,
    imported_at,
    created_at,
    file_size,
    total_parts,
    total_errors,
    total_warnings,
    validated_at,
    generated_op_id,
    retention_until,
    backup_status,
    notes,
    source_format,
    mapping_profile,
    mapping_version,
    total_lines,
    valid_lines,
    empty_lines,
    duplicate_lines,
    error_details,
    general_lot_code,
    completed_parts,
    pending_parts,
    progress_percent,
    total_operations,
    completed_operations,
    client_lots_count,
    customers_count,
    original_storage_path,
    normalized_storage_prefix,
    manifest_storage_path,
    parser_version,
    backup_verified_at,
    collection_snapshot_updated_at
   FROM promob_import_batches r
  WHERE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), ''promob_import_batches''::text, to_jsonb(r.*));' OR (SELECT relacl::text FROM pg_class WHERE oid='sector_workspace.promob_import_batches'::regclass) IS DISTINCT FROM '{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=r/postgres}' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_BATCH_VIEW_DRIFT'; END IF;
IF to_regclass('private.admin_batch_completion_changes') IS NOT NULL OR to_regclass('public.active_traceability_lots') IS NOT NULL THEN RAISE EXCEPTION 'ADMIN_COMPLETION_OBJECT_EXISTS'; END IF;
snapshot:='[]'::jsonb;
snapshot:=snapshot||jsonb_build_array(jsonb_build_object('identity','private.external_packaging_apply(uuid)','definition',pg_get_functiondef(to_regprocedure('private.external_packaging_apply(uuid)')),'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('private.external_packaging_apply(uuid)'))));
snapshot:=snapshot||jsonb_build_array(jsonb_build_object('identity','private.external_packaging_confirm(uuid,text)','definition',pg_get_functiondef(to_regprocedure('private.external_packaging_confirm(uuid,text)')),'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('private.external_packaging_confirm(uuid,text)'))));
snapshot:=snapshot||jsonb_build_array(jsonb_build_object('identity','private.external_packaging_file(uuid)','definition',pg_get_functiondef(to_regprocedure('private.external_packaging_file(uuid)')),'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('private.external_packaging_file(uuid)'))));
snapshot:=snapshot||jsonb_build_array(jsonb_build_object('identity','private.external_packaging_get(uuid,integer)','definition',pg_get_functiondef(to_regprocedure('private.external_packaging_get(uuid,integer)')),'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('private.external_packaging_get(uuid,integer)'))));
snapshot:=snapshot||jsonb_build_array(jsonb_build_object('identity','private.external_packaging_stop(uuid)','definition',pg_get_functiondef(to_regprocedure('private.external_packaging_stop(uuid)')),'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('private.external_packaging_stop(uuid)'))));
snapshot:=snapshot||jsonb_build_array(jsonb_build_object('identity','public.get_external_packaging_resolution_v1(uuid,integer)','definition',pg_get_functiondef(to_regprocedure('public.get_external_packaging_resolution_v1(uuid,integer)')),'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.get_external_packaging_resolution_v1(uuid,integer)'))));
snapshot:=snapshot||jsonb_build_array(jsonb_build_object('identity','public.refresh_external_packaging_preview_v1(uuid)','definition',pg_get_functiondef(to_regprocedure('public.refresh_external_packaging_preview_v1(uuid)')),'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.refresh_external_packaging_preview_v1(uuid)'))));
snapshot:=snapshot||jsonb_build_array(jsonb_build_object('identity','public.resolve_external_packaging_many_v1(uuid,integer[],text)','definition',pg_get_functiondef(to_regprocedure('public.resolve_external_packaging_many_v1(uuid,integer[],text)')),'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.resolve_external_packaging_many_v1(uuid,integer[],text)'))));
snapshot:=snapshot||jsonb_build_array(jsonb_build_object('identity','public.resolve_external_packaging_v1(uuid,integer,text,uuid[],text)','definition',pg_get_functiondef(to_regprocedure('public.resolve_external_packaging_v1(uuid,integer,text,uuid[],text)')),'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.resolve_external_packaging_v1(uuid,integer,text,uuid[],text)'))));
snapshot:=snapshot||jsonb_build_array(jsonb_build_object('identity','private.external_packaging_history_v1(uuid,uuid)','definition',pg_get_functiondef(to_regprocedure('private.external_packaging_history_v1(uuid,uuid)')),'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('private.external_packaging_history_v1(uuid,uuid)'))));
snapshot:=snapshot||jsonb_build_array(jsonb_build_object('identity','public.refresh_pcp_batch_progress(uuid)','definition',pg_get_functiondef('public.refresh_pcp_batch_progress(uuid)'::regprocedure),'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.refresh_pcp_batch_progress(uuid)'))));
EXECUTE 'CREATE TABLE IF NOT EXISTS private.admin_batch_completion_rollout_v1(phase text PRIMARY KEY,payload jsonb NOT NULL)'; EXECUTE 'ALTER TABLE private.admin_batch_completion_rollout_v1 ENABLE ROW LEVEL SECURITY'; EXECUTE 'REVOKE ALL ON private.admin_batch_completion_rollout_v1 FROM PUBLIC,anon,authenticated,service_role';
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname||'.'||p.proname IN(SELECT jsonb_array_elements_text('["private.admin_batch_completion_authorize", "private.admin_batch_effective_route", "private.admin_batch_quality_in_scope", "private.admin_batch_piece_state", "private.admin_batch_normalize_rows", "private.admin_batch_parent_state", "private.admin_batch_completion_plan", "private.admin_batch_record_change", "private.has_admin_batch_completion_root_v1", "private.admin_batch_close_quality", "private.admin_batch_completion_import_guard", "private.admin_batch_completion_fields_guard", "private.admin_batch_closed_lifecycle_guard", "private.admin_batch_completion_summary", "public.get_admin_batch_completion_v1"]'::jsonb))) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_FUNCTION_EXISTS'; END IF;
 EXECUTE $admin_ddl$ALTER TABLE private.external_packaging_imports
 ADD COLUMN source_kind text NOT NULL DEFAULT 'official_csv',
 ADD COLUMN admin_reason text, ADD COLUMN admin_declaration jsonb,
 ADD CONSTRAINT external_packaging_imports_source_kind_check CHECK(source_kind IN('official_csv','admin_confirmation'));
ALTER TABLE public.promob_import_batches
 ADD COLUMN production_closed_at timestamptz, ADD COLUMN production_closed_by uuid,
 ADD COLUMN production_closed_reason text, ADD COLUMN production_closure_pending boolean NOT NULL DEFAULT false,
 ADD COLUMN production_archived boolean GENERATED ALWAYS AS
  (production_closed_at IS NOT NULL OR (NOT production_closure_pending AND coalesce(total_parts,0)>0 AND coalesce(completed_parts,0)>=coalesce(total_parts,0))) STORED;
CREATE TABLE private.admin_batch_completion_changes(
 job_id uuid NOT NULL REFERENCES private.external_packaging_imports(id) ON DELETE CASCADE,
 relation_name text NOT NULL CHECK(relation_name IN('production_pieces','replacement_orders','rework_orders','quality_nonconformities','production_lots','production_orders','quality_actions')),
 resource_id uuid NOT NULL,before_state jsonb NOT NULL,after_state jsonb,changed_by uuid NOT NULL,changed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(job_id,relation_name,resource_id));
CREATE TABLE private.admin_batch_completion_context(
 txid bigint PRIMARY KEY,actor_id uuid NOT NULL,batch_id uuid NOT NULL,
 job_id uuid NOT NULL REFERENCES private.external_packaging_imports(id) ON DELETE CASCADE,
 action text NOT NULL CHECK(action IN('confirm','apply','final')));
ALTER TABLE private.admin_batch_completion_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.admin_batch_completion_context ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.admin_batch_completion_changes,private.admin_batch_completion_context FROM PUBLIC,anon,authenticated,service_role;
CREATE VIEW private.external_packaging_official_imports WITH(security_invoker=true) AS
 SELECT * FROM private.external_packaging_imports WHERE source_kind='official_csv';
REVOKE ALL ON private.external_packaging_official_imports FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.admin_batch_completion_authorize(p_batch_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE actor public.profiles; selected uuid:=private.ws_requested_sector(); b public.promob_import_batches;
BEGIN
 SELECT * INTO actor FROM public.profiles WHERE id=auth.uid() AND active IS TRUE;
 IF coalesce(auth.role(),'')<>'authenticated' OR actor.id IS NULL OR actor.role IS DISTINCT FROM 'admin'
   OR selected IS NULL OR NOT coalesce(private.sector_can_read(selected),false) THEN
  RAISE EXCEPTION 'Somente um administrador ativo pode encerrar a produção neste setor.' USING errcode='42501';
 END IF;
 SELECT * INTO b FROM public.promob_import_batches WHERE id=p_batch_id;
 IF NOT FOUND OR private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b)) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Lote não disponível no setor selecionado.' USING errcode='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch_id
    AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l)) IS DISTINCT FROM true)
 OR EXISTS(SELECT 1 FROM public.production_orders o WHERE o.id IN(
    SELECT coalesce(l.production_order_id,l.order_id) FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch_id)
    AND private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o)) IS DISTINCT FROM true) THEN
  RAISE EXCEPTION 'O encerramento exige acesso a todos os pedidos deste lote.' USING errcode='42501';
 END IF;
 RETURN selected;
END $fn$;

CREATE FUNCTION private.admin_batch_effective_route(p public.production_pieces) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
 SELECT CASE WHEN cardinality(coalesce(p.route_steps,'{}'::text[]))>0 THEN p.route_steps
 ELSE array_remove(ARRAY[
  CASE WHEN p.requires_cut THEN 'cut' END,CASE WHEN p.requires_edge THEN 'edge' END,
  CASE WHEN p.requires_cnc THEN 'cnc' END,CASE WHEN p.requires_joinery OR p.manual_joinery THEN 'joinery' END,
  CASE WHEN p.requires_separation THEN 'separation' END,CASE WHEN p.requires_packaging THEN 'packaging' END
 ]::text[],NULL) END
$fn$;

CREATE FUNCTION private.admin_batch_quality_in_scope(q public.quality_nonconformities,p_batch uuid,p_sector uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT private.ws_matches_in_sector(p_sector,'quality_nonconformities',to_jsonb(q)) IS TRUE
  AND (q.piece_id IS NOT NULL OR q.lot_id IS NOT NULL)
  AND (q.piece_id IS NULL OR EXISTS(SELECT 1 FROM public.production_pieces p LEFT JOIN public.production_lots l ON l.id=p.lot_id
   WHERE p.id=q.piece_id AND p.pcp_import_batch_id=p_batch
    AND (q.lot_id IS NULL OR q.lot_id=p.lot_id)
    AND (q.production_order_id IS NULL OR q.production_order_id=coalesce(p.production_order_id,l.production_order_id,l.order_id))))
  AND (q.lot_id IS NULL OR EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=q.lot_id AND l.pcp_import_batch_id=p_batch
    AND (q.production_order_id IS NULL OR q.production_order_id=coalesce(l.production_order_id,l.order_id))))
$fn$;

CREATE FUNCTION private.admin_batch_piece_state(p_piece_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('piece',to_jsonb(p),
  'replacement_orders',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id),'[]') FROM public.replacement_orders r
   WHERE r.original_piece_id=p.id OR r.replacement_piece_id=p.id),
  'rework_orders',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id),'[]') FROM public.rework_orders r
   WHERE r.original_piece_id=p.id OR r.replacement_piece_id=p.id),
  'quality_nonconformities',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),'[]') FROM public.quality_nonconformities q WHERE q.piece_id=p.id),
  'quality_actions',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') FROM public.quality_actions a JOIN public.quality_nonconformities q ON q.id=a.nonconformity_id WHERE q.piece_id=p.id))
 FROM public.production_pieces p WHERE p.id=p_piece_id
$fn$;

CREATE FUNCTION private.admin_batch_normalize_rows(p_job uuid,p_relation text,p_rows jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT coalesce(jsonb_agg(CASE WHEN journal.after_state=item.value THEN journal.before_state ELSE item.value END
  ORDER BY item.value->>'id'),'[]'::jsonb)
 FROM jsonb_array_elements(p_rows) item(value)
 LEFT JOIN private.admin_batch_completion_changes journal ON journal.job_id=p_job
  AND journal.relation_name=p_relation AND journal.resource_id=(item.value->>'id')::uuid
$fn$;

CREATE FUNCTION private.admin_batch_parent_state(p_batch uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object(
 'lots',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id,'batch_id',l.pcp_import_batch_id,'order_id',l.order_id,'production_order_id',l.production_order_id) ORDER BY l.id),'[]') FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch),
 'quality_nonconformities',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),'[]') FROM public.quality_nonconformities q WHERE q.piece_id IS NULL AND q.lot_id IN(SELECT l.id FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch)),
 'quality_actions',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') FROM public.quality_actions a JOIN public.quality_nonconformities q ON q.id=a.nonconformity_id WHERE q.piece_id IS NULL AND q.lot_id IN(SELECT l.id FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch)))
$fn$;

CREATE FUNCTION private.admin_batch_completion_plan(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid:=private.admin_batch_completion_authorize(p_batch); rows jsonb; details jsonb; errors jsonb:='[]'; b public.promob_import_batches; parent_state jsonb:=private.admin_batch_parent_state(p_batch);
BEGIN
 SELECT * INTO b FROM public.promob_import_batches WHERE id=p_batch;
 IF lower(coalesce(b.status,'')) NOT IN('processed','completed','imported') THEN
  errors:=errors||jsonb_build_array('A importação PCP ainda não foi concluída.');
 END IF;
 IF EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.pcp_import_batch_id=p_batch
   AND private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(p)) IS DISTINCT FROM true) THEN
  RAISE EXCEPTION 'A composição física contém peças fora do setor.' USING errcode='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM public.replacement_orders r JOIN public.production_pieces p
   ON p.id=r.original_piece_id OR p.id=r.replacement_piece_id WHERE p.pcp_import_batch_id=p_batch
   AND (private.ws_matches_in_sector(selected,'replacement_orders',to_jsonb(r)) IS DISTINCT FROM true
    OR EXISTS(SELECT 1 FROM public.production_pieces other WHERE other.id IN(r.original_piece_id,r.replacement_piece_id)
      AND other.pcp_import_batch_id IS DISTINCT FROM p_batch))) THEN
  errors:=errors||jsonb_build_array('Há reposição vinculada a outro lote ou setor; revise seus vínculos antes de encerrar.');
 END IF;
 IF EXISTS(SELECT 1 FROM public.rework_orders r JOIN public.production_pieces p
   ON p.id=r.original_piece_id OR p.id=r.replacement_piece_id WHERE p.pcp_import_batch_id=p_batch
   AND (private.ws_matches_in_sector(selected,'rework_orders',to_jsonb(r)) IS DISTINCT FROM true
    OR EXISTS(SELECT 1 FROM public.production_pieces other WHERE other.id IN(r.original_piece_id,r.replacement_piece_id)
      AND other.pcp_import_batch_id IS DISTINCT FROM p_batch))) THEN
  errors:=errors||jsonb_build_array('Há retrabalho vinculado a outro lote ou setor; revise seus vínculos antes de encerrar.');
 END IF;
 IF EXISTS(SELECT 1 FROM public.quality_nonconformities q WHERE (q.piece_id IN(SELECT p.id FROM public.production_pieces p WHERE p.pcp_import_batch_id=p_batch) OR q.lot_id IN(SELECT l.id FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch)) AND private.admin_batch_quality_in_scope(q,p_batch,selected) IS DISTINCT FROM true) THEN
  errors:=errors||jsonb_build_array('Há não conformidade atribuída a outro setor; revise os vínculos antes de encerrar.');
 END IF;
 IF EXISTS(SELECT 1 FROM public.quality_nonconformities q JOIN public.quality_actions a ON a.nonconformity_id=q.id WHERE q.status='closed' AND (q.piece_id IN(SELECT p.id FROM public.production_pieces p WHERE p.pcp_import_batch_id=p_batch) OR q.lot_id IN(SELECT l.id FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch)) AND coalesce(a.status,'')<>'cancelled' AND (a.status IS DISTINCT FROM 'verified' OR a.efficacy_verified IS DISTINCT FROM true)) THEN errors:=errors||jsonb_build_array('Há NC já encerrada com ação de qualidade pendente. Regularize essa inconsistência no fluxo de qualidade.'); END IF;
 WITH accounting AS MATERIALIZED(SELECT a.* FROM public.production_piece_accounting_for_scope(p_batch,NULL) a
   JOIN public.production_pieces original ON original.id=a.root_piece_id
   WHERE lower(coalesce(original.status,'')) NOT IN('cancelled','canceled')),
 population AS MATERIALIZED(
  SELECT p.*,a.root_piece_id logical_root,a.leaf_piece_id logical_leaf,
    private.admin_batch_effective_route(p) effective_route,private.admin_batch_piece_state(p.id) snapshot
  FROM public.production_pieces p LEFT JOIN accounting a ON a.leaf_piece_id=p.id WHERE p.pcp_import_batch_id=p_batch
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('piece_id',p.id,'root_piece_id',coalesce(p.logical_root,p.id),
   'before_state',to_jsonb(p)-ARRAY['logical_root','logical_leaf','effective_route','snapshot'],
   'route_prefix',p.effective_route,
   'match_context',jsonb_build_object('source_kind','admin_confirmation','unit_identity_proven',true,
    'admin_metric_eligible',p.logical_leaf IS NOT NULL AND lower(coalesce(p.status,'')) NOT IN('cancelled','canceled'),
    'admin_fallback_route',cardinality(coalesce(p.route_steps,'{}'::text[]))=0,
    'admin_state',p.snapshot,
    'replacement_completion',jsonb_build_object('piece_ids',jsonb_build_array(p.id),'orders',p.snapshot->'replacement_orders')))
   ORDER BY p.id),'[]'::jsonb) INTO rows FROM population p;
 IF jsonb_array_length(rows)=0 THEN errors:=errors||jsonb_build_array('Lote sem composição física.'); END IF;
 IF jsonb_array_length(rows)>20000 THEN errors:=errors||jsonb_build_array('O encerramento suporta até 20.000 peças por lote.'); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(rows) r GROUP BY r->>'piece_id' HAVING count(*)>1) THEN
  errors:=errors||jsonb_build_array('Há mais de uma raiz lógica vinculada à mesma peça; revise as reposições.');
 END IF;
 SELECT jsonb_build_object('total_pieces',jsonb_array_length(rows),
  'total_roots',(SELECT count(*) FROM jsonb_array_elements(rows) r WHERE (r->'match_context'->>'admin_metric_eligible')::boolean),
  'pending_steps',coalesce(sum((SELECT count(*) FROM jsonb_array_elements_text(r->'route_prefix') step
    WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(r->'before_state'->'completed_steps')='array'
      THEN r->'before_state'->'completed_steps' ELSE '[]' END) done
      WHERE public.normalize_route_step_code(done)=public.normalize_route_step_code(step)))),0),
  'blocked_pieces',count(*) FILTER(WHERE r->'before_state'->>'is_blocked'='true' OR r->'before_state'->>'status' IN('blocked','rejected')),
  'rework_pieces',count(*) FILTER(WHERE r->'before_state'->>'rework_status' IN('pending','in_progress')
    OR r->'before_state'->>'status' IN('rework','rework_pending','rework_in_progress')),
  'pending_replacements',(SELECT count(DISTINCT q->>'id') FROM jsonb_array_elements(rows) z,
    jsonb_array_elements(z->'match_context'->'admin_state'->'replacement_orders') q
    WHERE coalesce(q->>'status','') NOT IN('completed','cancelled','Finalizada','Cancelada')),
  'open_nonconformities',(SELECT count(DISTINCT q->>'id') FROM jsonb_array_elements(rows) z,
    jsonb_array_elements(z->'match_context'->'admin_state'->'quality_nonconformities') q
    WHERE coalesce(q->>'status','') NOT IN('closed','cancelled','resolved','completed')),
  'parent_state',parent_state,'can_apply',jsonb_array_length(errors)=0,'errors',errors)
 INTO details FROM jsonb_array_elements(rows) r;
 RETURN jsonb_build_object('rows',rows,'summary',details,'fingerprint',md5(jsonb_build_object('rows',rows,'parents',parent_state)::text));
END $fn$;

CREATE FUNCTION private.admin_batch_record_change(p_job uuid,p_relation text,p_before jsonb,p_after jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM private.admin_batch_completion_context WHERE txid=txid_current() AND actor_id=auth.uid() AND job_id=p_job AND action='apply') THEN RAISE EXCEPTION 'Contexto administrativo ausente.' USING errcode='42501'; END IF;
 IF p_before IS NOT DISTINCT FROM p_after THEN RETURN; END IF;
 INSERT INTO private.admin_batch_completion_changes(job_id,relation_name,resource_id,before_state,after_state,changed_by)
 VALUES(p_job,p_relation,(p_before->>'id')::uuid,p_before,p_after,auth.uid())
 ON CONFLICT(job_id,relation_name,resource_id) DO UPDATE SET after_state=excluded.after_state,changed_by=auth.uid(),changed_at=now();
END $fn$;

CREATE FUNCTION private.has_admin_batch_completion_root_v1(p_root uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT EXISTS(SELECT 1 FROM private.external_packaging_imports i
  JOIN private.external_packaging_decisions d ON d.import_id=i.id
  JOIN public.production_pieces root ON root.id=d.root_piece_id AND root.pcp_import_batch_id=i.batch_id
  WHERE i.source_kind='admin_confirmation' AND i.state='completed' AND i.confirmed_at IS NOT NULL
   AND i.admin_reason IS NOT NULL AND d.processed AND d.action='complete' AND d.root_piece_id=p_root
   AND d.match_context->>'admin_metric_eligible'='true' AND d.after_state->>'status' IN('completed','packed','inspected','ready_for_shipping','shipped')
   AND ((auth.role()='service_role' AND private.ws_requested_sector() IS NULL)
    OR (private.ws_requested_sector()=i.sector_id AND private.ws_matches_in_sector(i.sector_id,'production_pieces',to_jsonb(root)))))
$fn$;

CREATE FUNCTION private.admin_batch_close_quality(p_job uuid,p_nc uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE job private.external_packaging_imports; selected uuid; q public.quality_nonconformities; a record; before_row jsonb; after_row jsonb;
BEGIN
 SELECT * INTO job FROM private.external_packaging_imports WHERE id=p_job AND source_kind='admin_confirmation' AND state='applying';
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM private.admin_batch_completion_context WHERE txid=txid_current() AND actor_id=auth.uid() AND job_id=p_job AND action='apply') THEN RAISE EXCEPTION 'Contexto administrativo ausente.' USING errcode='42501'; END IF;
 selected:=private.admin_batch_completion_authorize(job.batch_id);
 SELECT * INTO q FROM public.quality_nonconformities WHERE id=p_nc FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Não conformidade indisponível.' USING errcode='40001'; END IF;
 IF private.admin_batch_quality_in_scope(q,job.batch_id,selected) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Não conformidade fora do lote, setor ou com vínculos divergentes.' USING errcode='42501'; END IF;
 IF q.status='closed' THEN
  IF EXISTS(SELECT 1 FROM public.quality_actions a WHERE a.nonconformity_id=q.id AND coalesce(a.status,'')<>'cancelled' AND (a.status IS DISTINCT FROM 'verified' OR a.efficacy_verified IS DISTINCT FROM true)) THEN RAISE EXCEPTION 'NC já encerrada contém ação pendente; regularize o fluxo de qualidade.' USING errcode='55000'; END IF;
  RETURN;
 END IF;
 FOR a IN SELECT * FROM public.quality_actions WHERE nonconformity_id=q.id ORDER BY id FOR UPDATE LOOP
  IF coalesce(a.status,'')='cancelled' OR (a.status='verified' AND a.efficacy_verified IS TRUE) THEN CONTINUE; END IF;
  before_row:=to_jsonb(a);
  UPDATE public.quality_actions SET status='cancelled',result_notes=concat_ws(E'\n',nullif(result_notes,''),'Cancelada por declaração administrativa '||job.id::text||' | '||job.admin_reason),updated_at=now() WHERE id=a.id;
  SELECT to_jsonb(x) INTO after_row FROM public.quality_actions x WHERE x.id=a.id;
  PERFORM private.admin_batch_record_change(job.id,'quality_actions',before_row,after_row);
 END LOOP;
 IF coalesce(q.status,'') IN('cancelled','resolved','completed') THEN RETURN; END IF;
 before_row:=to_jsonb(q);
 UPDATE public.quality_nonconformities SET status='closed',closed_at=now(),closed_by=auth.uid(),updated_at=now(),notes=concat_ws(E'\n',nullif(notes,''),'Encerramento administrativo '||job.id::text||' | '||job.admin_reason) WHERE id=q.id;
 SELECT to_jsonb(x) INTO after_row FROM public.quality_nonconformities x WHERE x.id=q.id;
 PERFORM private.admin_batch_record_change(job.id,'quality_nonconformities',before_row,after_row);
END $fn$;

CREATE FUNCTION private.admin_batch_completion_import_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF NEW.source_kind IS DISTINCT FROM OLD.source_kind THEN
  RAISE EXCEPTION 'A origem de uma declaração é imutável.' USING errcode='42501'; END IF;
 IF OLD.source_kind='admin_confirmation' AND OLD.confirmed_at IS NOT NULL
  AND (NEW.file_bytes,NEW.file_hash,NEW.admin_reason,NEW.admin_declaration,NEW.batch_id,NEW.sector_id)
   IS DISTINCT FROM (OLD.file_bytes,OLD.file_hash,OLD.admin_reason,OLD.admin_declaration,OLD.batch_id,OLD.sector_id) THEN
  RAISE EXCEPTION 'A declaração confirmada é imutável.' USING errcode='42501'; END IF;
 RETURN NEW;
END $fn$;

CREATE FUNCTION private.admin_batch_completion_fields_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE ctx private.admin_batch_completion_context; job private.external_packaging_imports;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.production_closed_at IS NULL AND NEW.production_closed_by IS NULL AND NEW.production_closed_reason IS NULL
    AND NOT NEW.production_closure_pending THEN RETURN NEW; END IF;
 ELSE
  IF (NEW.production_closed_at,NEW.production_closed_by,NEW.production_closed_reason,NEW.production_closure_pending)
   IS NOT DISTINCT FROM (OLD.production_closed_at,OLD.production_closed_by,OLD.production_closed_reason,OLD.production_closure_pending) THEN RETURN NEW; END IF;
 END IF;
 SELECT * INTO ctx FROM private.admin_batch_completion_context WHERE txid=txid_current() AND actor_id=auth.uid() AND batch_id=NEW.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Use o encerramento administrativo auditado.' USING errcode='42501'; END IF;
 PERFORM private.admin_batch_completion_authorize(NEW.id);
 SELECT * INTO job FROM private.external_packaging_imports WHERE id=ctx.job_id AND batch_id=NEW.id AND source_kind='admin_confirmation';
 IF ctx.action='confirm' AND job.state='applying' AND NEW.production_closure_pending
   AND (NEW.production_closed_at,NEW.production_closed_by,NEW.production_closed_reason)
    IS NOT DISTINCT FROM (OLD.production_closed_at,OLD.production_closed_by,OLD.production_closed_reason) THEN RETURN NEW; END IF;
 IF ctx.action='final' AND job.state='completed' AND NEW.production_closed_at IS NOT NULL AND OLD.production_closed_at IS NULL
   AND NEW.production_closed_by=auth.uid() AND NEW.production_closed_reason=job.admin_reason AND NOT NEW.production_closure_pending
   AND coalesce(NEW.pending_parts,0)=0
   AND NOT EXISTS(SELECT 1 FROM private.external_packaging_decisions WHERE import_id=job.id AND NOT processed) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Transição de encerramento administrativo inválida.' USING errcode='42501';
END $fn$;

CREATE FUNCTION private.admin_batch_closed_lifecycle_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE row_body jsonb; batch_id uuid; batches uuid[]; closed_at timestamptz;
BEGIN
 IF TG_OP='UPDATE' AND (to_jsonb(NEW)-ARRAY['updated_at','notes']) IS NOT DISTINCT FROM
    (to_jsonb(OLD)-ARRAY['updated_at','notes']) THEN RETURN NEW; END IF;
 -- Both sides matter: moving a piece or relationship away cannot reopen a closed batch.
 FOR row_body IN SELECT value FROM jsonb_array_elements(CASE WHEN TG_OP='UPDATE' THEN jsonb_build_array(to_jsonb(OLD),to_jsonb(NEW)) ELSE jsonb_build_array(to_jsonb(NEW)) END) LOOP
  IF TG_TABLE_NAME IN('production_pieces','production_lots') THEN
   batches:=ARRAY[(row_body->>'pcp_import_batch_id')::uuid];
  ELSE
   SELECT array_agg(DISTINCT candidate) INTO batches FROM (
    SELECT p.pcp_import_batch_id candidate FROM public.production_pieces p
     WHERE p.id IN((row_body->>'piece_id')::uuid,(row_body->>'original_piece_id')::uuid,(row_body->>'replacement_piece_id')::uuid)
    UNION SELECT l.pcp_import_batch_id FROM public.production_lots l WHERE l.id=(row_body->>'lot_id')::uuid
    UNION SELECT p.pcp_import_batch_id FROM public.quality_nonconformities q JOIN public.production_pieces p ON p.id=q.piece_id WHERE q.id=(row_body->>'nonconformity_id')::uuid
    UNION SELECT l.pcp_import_batch_id FROM public.quality_nonconformities q JOIN public.production_lots l ON l.id=q.lot_id WHERE q.id=(row_body->>'nonconformity_id')::uuid
   ) ids;
  END IF;
  FOREACH batch_id IN ARRAY coalesce(batches,'{}'::uuid[]) LOOP
   SELECT b.production_closed_at INTO closed_at FROM public.promob_import_batches b WHERE b.id=batch_id FOR KEY SHARE;
   IF closed_at IS NOT NULL THEN RAISE EXCEPTION 'A produção deste lote foi encerrada administrativamente; consulte seu histórico PCP.' USING errcode='55000'; END IF;
  END LOOP;
 END LOOP;
 RETURN NEW;
END $fn$;

CREATE FUNCTION private.admin_batch_completion_summary(p_job uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT i.summary||jsonb_build_object('id',i.id,'job_id',i.id,'batch_id',i.batch_id,'sector_id',i.sector_id,
  'source_kind',i.source_kind,'created_by',i.created_by,'created_at',i.created_at,'confirmed_at',i.confirmed_at,
  'completed_at',i.completed_at,'state',i.state,'fingerprint',i.fingerprint,'reason',i.admin_reason,
  'confirmation_text','ENCERRAR LOTE '||coalesce(nullif(btrim(b.general_lot_code),''),b.id::text),
  'processed',(SELECT count(*) FROM private.external_packaging_decisions d WHERE d.import_id=i.id AND d.processed),
  'total',(SELECT count(*) FROM private.external_packaging_decisions d WHERE d.import_id=i.id),
  'summary',i.summary||jsonb_build_object('can_resume',i.state='applying','can_apply',i.state='preview' AND coalesce((i.summary->>'can_apply')::boolean,false)),
  'batch',jsonb_build_object('id',b.id,'general_lot_code',b.general_lot_code,'production_closed_at',b.production_closed_at,
   'production_closed_by',b.production_closed_by,'production_closed_reason',b.production_closed_reason,'production_archived',b.production_archived))
 FROM private.external_packaging_imports i JOIN public.promob_import_batches b ON b.id=i.batch_id
 WHERE i.id=p_job AND i.source_kind='admin_confirmation'
$fn$;

CREATE FUNCTION public.get_admin_batch_completion_v1(p_batch_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid:=private.admin_batch_completion_authorize(p_batch_id); target uuid;
BEGIN
 SELECT id INTO target FROM private.external_packaging_imports WHERE batch_id=p_batch_id AND source_kind='admin_confirmation' AND sector_id=selected
 ORDER BY (state='applying') DESC,created_at DESC,id DESC LIMIT 1;
 RETURN jsonb_build_object('latest_job',private.admin_batch_completion_summary(target));
END $fn$;
CREATE TRIGGER admin_batch_completion_origin_guard BEFORE UPDATE ON private.external_packaging_imports
 FOR EACH ROW EXECUTE FUNCTION private.admin_batch_completion_import_guard();
CREATE TRIGGER admin_batch_completion_fields_guard BEFORE INSERT OR UPDATE ON public.promob_import_batches
 FOR EACH ROW EXECUTE FUNCTION private.admin_batch_completion_fields_guard();
CREATE TRIGGER admin_batch_closed_lifecycle_guard BEFORE INSERT OR UPDATE ON public.production_pieces FOR EACH ROW EXECUTE FUNCTION private.admin_batch_closed_lifecycle_guard();
CREATE TRIGGER admin_batch_closed_lifecycle_guard BEFORE INSERT OR UPDATE ON public.production_lots FOR EACH ROW EXECUTE FUNCTION private.admin_batch_closed_lifecycle_guard();
CREATE TRIGGER admin_batch_closed_lifecycle_guard BEFORE INSERT OR UPDATE ON public.production_stage_readings FOR EACH ROW EXECUTE FUNCTION private.admin_batch_closed_lifecycle_guard();
CREATE TRIGGER admin_batch_closed_lifecycle_guard BEFORE INSERT OR UPDATE ON public.replacement_orders FOR EACH ROW EXECUTE FUNCTION private.admin_batch_closed_lifecycle_guard();
CREATE TRIGGER admin_batch_closed_lifecycle_guard BEFORE INSERT OR UPDATE ON public.rework_orders FOR EACH ROW EXECUTE FUNCTION private.admin_batch_closed_lifecycle_guard();
CREATE TRIGGER admin_batch_closed_lifecycle_guard BEFORE INSERT OR UPDATE ON public.quality_nonconformities FOR EACH ROW EXECUTE FUNCTION private.admin_batch_closed_lifecycle_guard();
CREATE TRIGGER admin_batch_closed_lifecycle_guard BEFORE INSERT OR UPDATE ON public.quality_actions FOR EACH ROW EXECUTE FUNCTION private.admin_batch_closed_lifecycle_guard();

CREATE OR REPLACE VIEW sector_workspace.promob_import_batches AS  SELECT id,
    integration_id,
    source_type,
    file_name,
    file_hash,
    promob_project_code,
    promob_project_name,
    customer_name,
    order_code,
    raw_xml_storage_path,
    raw_json_storage_path,
    status,
    error_message,
    imported_by,
    imported_at,
    created_at,
    file_size,
    total_parts,
    total_errors,
    total_warnings,
    validated_at,
    generated_op_id,
    retention_until,
    backup_status,
    notes,
    source_format,
    mapping_profile,
    mapping_version,
    total_lines,
    valid_lines,
    empty_lines,
    duplicate_lines,
    error_details,
    general_lot_code,
    completed_parts,
    pending_parts,
    progress_percent,
    total_operations,
    completed_operations,
    client_lots_count,
    customers_count,
    original_storage_path,
    normalized_storage_prefix,
    manifest_storage_path,
    parser_version,
    backup_verified_at,
    collection_snapshot_updated_at,
    production_closed_at,
    production_closed_by,
    production_closed_reason,
    production_closure_pending,
    production_archived
   FROM promob_import_batches r
  WHERE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'promob_import_batches'::text, to_jsonb(r.*));
CREATE VIEW public.active_traceability_lots WITH(security_barrier=true,security_invoker=true) AS
 SELECT lot.* FROM sector_workspace.production_lots lot
 LEFT JOIN sector_workspace.promob_import_batches batch ON batch.id=lot.pcp_import_batch_id
 WHERE (coalesce(batch.production_closure_pending,false) OR lower(coalesce(lot.status,'')) NOT IN('closed','completed','shipped','cancelled','canceled'))
  AND (lot.pcp_import_batch_id IS NULL OR (batch.id IS NOT NULL AND NOT batch.production_archived));
CREATE VIEW public.active_traceability_pieces WITH(security_barrier=true,security_invoker=true) AS
 SELECT piece.* FROM sector_workspace.production_pieces piece
 LEFT JOIN sector_workspace.promob_import_batches batch ON batch.id=piece.pcp_import_batch_id
 LEFT JOIN public.active_traceability_lots lot ON lot.id=piece.lot_id
 WHERE (piece.lot_id IS NULL OR lot.id IS NOT NULL)
  AND (piece.pcp_import_batch_id IS NULL OR (batch.id IS NOT NULL AND NOT batch.production_archived));
REVOKE ALL ON public.active_traceability_lots,public.active_traceability_pieces FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.active_traceability_lots,public.active_traceability_pieces TO authenticated,service_role;
$admin_ddl$;
 FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_completion_authorize' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_completion_authorize' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_effective_route' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_effective_route' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_quality_in_scope' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_quality_in_scope' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_piece_state' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_piece_state' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_normalize_rows' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_normalize_rows' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_parent_state' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_parent_state' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_completion_plan' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_completion_plan' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_record_change' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_record_change' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='has_admin_batch_completion_root_v1' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='has_admin_batch_completion_root_v1' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_close_quality' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_close_quality' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_completion_import_guard' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_completion_import_guard' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_completion_fields_guard' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_completion_fields_guard' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_closed_lifecycle_guard' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_closed_lifecycle_guard' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_completion_summary' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target);  END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_completion_summary' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (false)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='get_admin_batch_completion_v1' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',target); END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='get_admin_batch_completion_v1' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (grant_row.grantee='authenticated'::regrole AND grant_row.privilege_type='EXECUTE' AND NOT grant_row.is_grantable)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
 target:=to_regprocedure('private.external_packaging_apply(uuid)'); SELECT prosrc INTO old_body FROM pg_proc WHERE oid=target; current_meta:=(SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target); definition:=pg_get_functiondef(target); EXECUTE replace(definition,'$function$'||old_body||'$function$', '$function$'||(overlay(old_body placing '
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE id=p_import_id AND source_kind=''admin_confirmation'') THEN
  RAISE EXCEPTION ''Use o fluxo administrativo de encerramento.'' USING errcode=''42501''; END IF;
' from 287 for 0))||'$function$'); IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target)<>'d9d0135f13f36a282795d0624df21439' OR (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM current_meta THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_PATCH_FAILED'; END IF; after_objects:=after_objects||jsonb_build_array(jsonb_build_object('identity',target::text,'new',false,'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_proc p WHERE p.oid=target)));
target:=to_regprocedure('private.external_packaging_confirm(uuid,text)'); SELECT prosrc INTO old_body FROM pg_proc WHERE oid=target; current_meta:=(SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target); definition:=pg_get_functiondef(target); EXECUTE replace(definition,'$function$'||old_body||'$function$', '$function$'||(overlay(old_body placing '
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE id=p_import_id AND source_kind=''admin_confirmation'') THEN
  RAISE EXCEPTION ''Use o fluxo administrativo de encerramento.'' USING errcode=''42501''; END IF;
' from 76 for 0))||'$function$'); IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target)<>'54a9eecbce4dd620db74f6890625a78e' OR (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM current_meta THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_PATCH_FAILED'; END IF; after_objects:=after_objects||jsonb_build_array(jsonb_build_object('identity',target::text,'new',false,'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_proc p WHERE p.oid=target)));
target:=to_regprocedure('private.external_packaging_file(uuid)'); SELECT prosrc INTO old_body FROM pg_proc WHERE oid=target; current_meta:=(SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target); definition:=pg_get_functiondef(target); EXECUTE replace(definition,'$function$'||old_body||'$function$', '$function$'||(overlay(old_body placing '
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE id=p_import_id AND source_kind=''admin_confirmation'') THEN
  RAISE EXCEPTION ''Use o fluxo administrativo de encerramento.'' USING errcode=''42501''; END IF;
' from 52 for 0))||'$function$'); IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target)<>'36ec8f3c11b2e14f53904a16126eac83' OR (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM current_meta THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_PATCH_FAILED'; END IF; after_objects:=after_objects||jsonb_build_array(jsonb_build_object('identity',target::text,'new',false,'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_proc p WHERE p.oid=target)));
target:=to_regprocedure('private.external_packaging_get(uuid,integer)'); SELECT prosrc INTO old_body FROM pg_proc WHERE oid=target; current_meta:=(SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target); definition:=pg_get_functiondef(target); EXECUTE replace(definition,'$function$'||old_body||'$function$', '$function$'||(replace(old_body,'private.external_packaging_imports','private.external_packaging_official_imports'))||'$function$'); IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target)<>'c4f4edabfe614931d95a59f542867fa4' OR (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM current_meta THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_PATCH_FAILED'; END IF; after_objects:=after_objects||jsonb_build_array(jsonb_build_object('identity',target::text,'new',false,'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_proc p WHERE p.oid=target)));
target:=to_regprocedure('private.external_packaging_stop(uuid)'); SELECT prosrc INTO old_body FROM pg_proc WHERE oid=target; current_meta:=(SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target); definition:=pg_get_functiondef(target); EXECUTE replace(definition,'$function$'||old_body||'$function$', '$function$'||(overlay(old_body placing '
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE id=p_import_id AND source_kind=''admin_confirmation'') THEN
  RAISE EXCEPTION ''Use o fluxo administrativo de encerramento.'' USING errcode=''42501''; END IF;
' from 53 for 0))||'$function$'); IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target)<>'7efcb21826c50ec4928980bd1500a7bd' OR (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM current_meta THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_PATCH_FAILED'; END IF; after_objects:=after_objects||jsonb_build_array(jsonb_build_object('identity',target::text,'new',false,'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_proc p WHERE p.oid=target)));
target:=to_regprocedure('public.get_external_packaging_resolution_v1(uuid,integer)'); SELECT prosrc INTO old_body FROM pg_proc WHERE oid=target; current_meta:=(SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target); definition:=pg_get_functiondef(target); EXECUTE replace(definition,'$function$'||old_body||'$function$', '$function$'||(overlay(old_body placing '
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE id=p_import_id AND source_kind=''admin_confirmation'') THEN
  RAISE EXCEPTION ''Use o fluxo administrativo de encerramento.'' USING errcode=''42501''; END IF;
' from 92 for 0))||'$function$'); IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target)<>'3701d7bb78f22f40b34ed9058a1ea4eb' OR (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM current_meta THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_PATCH_FAILED'; END IF; after_objects:=after_objects||jsonb_build_array(jsonb_build_object('identity',target::text,'new',false,'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_proc p WHERE p.oid=target)));
target:=to_regprocedure('public.refresh_external_packaging_preview_v1(uuid)'); SELECT prosrc INTO old_body FROM pg_proc WHERE oid=target; current_meta:=(SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target); definition:=pg_get_functiondef(target); EXECUTE replace(definition,'$function$'||old_body||'$function$', '$function$'||(overlay(old_body placing '
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE id=p_import_id AND source_kind=''admin_confirmation'') THEN
  RAISE EXCEPTION ''Use o fluxo administrativo de encerramento.'' USING errcode=''42501''; END IF;
' from 52 for 0))||'$function$'); IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target)<>'38f731dedb8d9b7b629075d7ce269d20' OR (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM current_meta THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_PATCH_FAILED'; END IF; after_objects:=after_objects||jsonb_build_array(jsonb_build_object('identity',target::text,'new',false,'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_proc p WHERE p.oid=target)));
target:=to_regprocedure('public.resolve_external_packaging_many_v1(uuid,integer[],text)'); SELECT prosrc INTO old_body FROM pg_proc WHERE oid=target; current_meta:=(SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target); definition:=pg_get_functiondef(target); EXECUTE replace(definition,'$function$'||old_body||'$function$', '$function$'||(overlay(old_body placing '
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE id=p_import_id AND source_kind=''admin_confirmation'') THEN
  RAISE EXCEPTION ''Use o fluxo administrativo de encerramento.'' USING errcode=''42501''; END IF;
' from 109 for 0))||'$function$'); IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target)<>'0ac4a55561056c706c94edeaec59cd24' OR (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM current_meta THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_PATCH_FAILED'; END IF; after_objects:=after_objects||jsonb_build_array(jsonb_build_object('identity',target::text,'new',false,'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_proc p WHERE p.oid=target)));
target:=to_regprocedure('public.resolve_external_packaging_v1(uuid,integer,text,uuid[],text)'); SELECT prosrc INTO old_body FROM pg_proc WHERE oid=target; current_meta:=(SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target); definition:=pg_get_functiondef(target); EXECUTE replace(definition,'$function$'||old_body||'$function$', '$function$'||(overlay(old_body placing '
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE id=p_import_id AND source_kind=''admin_confirmation'') THEN
  RAISE EXCEPTION ''Use o fluxo administrativo de encerramento.'' USING errcode=''42501''; END IF;
' from 109 for 0))||'$function$'); IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target)<>'1323274fae5a3ca38fd99aaf40d4b61c' OR (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM current_meta THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_PATCH_FAILED'; END IF; after_objects:=after_objects||jsonb_build_array(jsonb_build_object('identity',target::text,'new',false,'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_proc p WHERE p.oid=target)));
target:=to_regprocedure('private.external_packaging_history_v1(uuid,uuid)'); SELECT prosrc INTO old_body FROM pg_proc WHERE oid=target; current_meta:=(SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target); definition:=pg_get_functiondef(target); EXECUTE replace(definition,'$function$'||old_body||'$function$', '$function$'||(replace(replace(old_body,'      jsonb_build_object(
        ''id'',''external-packaging-''','      CASE WHEN i.source_kind=''admin_confirmation'' THEN jsonb_build_object(
        ''id'',''admin-completion-''||d.id::text,''piece_id'',p.id,''lot_id'',p.lot_id,
        ''event_type'',''external_reconciliation'',''event_label'',''Encerramento administrativo da produção'',
        ''created_at'',d.processed_at,''step_name'',''Encerramento administrativo'',''step_code'',NULL,
        ''source'',''admin_production_confirmation'',''quantity'',0,
        ''notes'',''Declaração administrativa: ''||coalesce(i.admin_reason,'''')||''. Etapas e pendências encerradas por confirmação administrativa. Não representa coleta de operador nem comprovação física de embalagem.'',
        ''metadata'',jsonb_build_object(''import_id'',i.id,''file_name'',i.file_name,''file_hash'',i.file_hash,
          ''source_kind'',i.source_kind,''declared_by'',i.admin_declaration->>''declared_by'',''reason'',i.admin_reason,
          ''route_prefix'',d.route_prefix,''declared_stages'',CASE WHEN d.result=''admin_closed'' THEN ''{}''::text[] ELSE d.route_prefix END,
          ''proven_stage'',NULL,''unit_identity_proven'',false,''aggregate_packaging_proven'',false,
          ''collector_reading_created'',false,''oee_time_inferred'',false,''action'',d.action,''result'',d.result))
      ELSE jsonb_build_object(
        ''id'',''external-packaging-'''),'      ) event','      ) END event'))||'$function$'); IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target)<>'3978363d105ba666e0474debff962768' OR (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM current_meta THEN RAISE EXCEPTION 'ADMIN_COMPLETION_LEGACY_PATCH_FAILED'; END IF; after_objects:=after_objects||jsonb_build_array(jsonb_build_object('identity',target::text,'new',false,'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_proc p WHERE p.oid=target)));
target:='public.refresh_pcp_batch_progress(uuid)'::regprocedure; SELECT prosrc INTO old_body FROM pg_proc WHERE oid=target; current_meta:=(SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target); definition:=pg_get_functiondef(target); IF strpos(old_body,'count(*) FILTER(WHERE NOT root.replacement_pending AND root.has_required_steps
      AND (root.is_complete OR (coalesce(lot.is_complete,false) AND NOT root.unprojected_pending)))::bigint')=0 THEN RAISE EXCEPTION 'ADMIN_COMPLETION_PROGRESS_ANCHOR_DRIFT'; END IF; EXECUTE replace(definition,'count(*) FILTER(WHERE NOT root.replacement_pending AND root.has_required_steps
      AND (root.is_complete OR (coalesce(lot.is_complete,false) AND NOT root.unprojected_pending)))::bigint','count(*) FILTER(WHERE NOT root.replacement_pending AND ((root.has_required_steps
      AND (root.is_complete OR (coalesce(lot.is_complete,false) AND NOT root.unprojected_pending)))
      OR private.has_admin_batch_completion_root_v1(root.id)))::bigint'); IF (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM current_meta THEN RAISE EXCEPTION 'ADMIN_COMPLETION_PROGRESS_METADATA_DRIFT'; END IF; after_objects:=after_objects||jsonb_build_array(jsonb_build_object('identity',target::text,'new',false,'metadata',(SELECT to_jsonb(p)-'oid' FROM pg_proc p WHERE p.oid=target)));
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) grant_row WHERE n.nspname='private' AND c.relname IN('admin_batch_completion_changes','admin_batch_completion_context','admin_batch_completion_rollout_v1','external_packaging_official_imports') AND grant_row.grantee<>c.relowner) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_RELATION_ACL_UNEXPECTED'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) grant_row WHERE n.nspname='public' AND c.relname IN('active_traceability_lots','active_traceability_pieces') AND grant_row.grantee<>c.relowner AND NOT(grant_row.grantee IN('authenticated'::regrole,'service_role'::regrole) AND grant_row.privilege_type='SELECT' AND NOT grant_row.is_grantable)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_VIEW_ACL_UNEXPECTED'; END IF;
 FOR target_name IN SELECT value FROM jsonb_array_elements_text('["private.admin_batch_completion_authorize", "private.admin_batch_effective_route", "private.admin_batch_quality_in_scope", "private.admin_batch_piece_state", "private.admin_batch_normalize_rows", "private.admin_batch_parent_state", "private.admin_batch_completion_plan", "private.admin_batch_record_change", "private.has_admin_batch_completion_root_v1", "private.admin_batch_close_quality", "private.admin_batch_completion_import_guard", "private.admin_batch_completion_fields_guard", "private.admin_batch_closed_lifecycle_guard", "private.admin_batch_completion_summary", "public.get_admin_batch_completion_v1"]'::jsonb) LOOP
  FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace=split_part(target_name,'.',1)::regnamespace AND proname=split_part(target_name,'.',2) LOOP
   after_objects:=after_objects||jsonb_build_array(jsonb_build_object('identity',target::text,'new',true,'metadata',
    (SELECT to_jsonb(p)-'oid' FROM pg_proc p WHERE p.oid=target)));
  END LOOP;
 END LOOP;
 INSERT INTO private.admin_batch_completion_rollout_v1(phase,payload) VALUES('foundation',jsonb_build_object('before_functions',snapshot,
  'after_functions',after_objects,'relation_contract',(SELECT jsonb_agg(jsonb_build_object('name',n.nspname||'.'||c.relname,'owner',pg_get_userbyid(c.relowner),'kind',c.relkind,'acl',c.relacl,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'options',c.reloptions,'view',CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid,true) END,'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'acl',a.attacl,'type',format_type(a.atttypid,a.atttypmod),'null',a.attnotnull,'generated',a.attgenerated,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),'constraints',(SELECT jsonb_agg(jsonb_build_object('name',con.conname,'type',con.contype,'validated',con.convalidated,'def',pg_get_constraintdef(con.oid,true)) ORDER BY con.conname) FROM pg_constraint con WHERE con.conrelid=c.oid),'policies',(SELECT jsonb_agg(to_jsonb(p)-'oid' ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid),'triggers',(SELECT jsonb_agg(jsonb_build_object('name',t.tgname,'enabled',t.tgenabled,'def',pg_get_triggerdef(t.oid,true)) ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal)) ORDER BY n.nspname,c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname||'.'||c.relname=ANY('{private.admin_batch_completion_rollout_v1,private.admin_batch_completion_changes,private.admin_batch_completion_context,private.external_packaging_official_imports,public.active_traceability_lots,public.active_traceability_pieces,sector_workspace.promob_import_batches,private.external_packaging_imports,public.promob_import_batches}'::text[])),'before_batch_view',' SELECT id,
    integration_id,
    source_type,
    file_name,
    file_hash,
    promob_project_code,
    promob_project_name,
    customer_name,
    order_code,
    raw_xml_storage_path,
    raw_json_storage_path,
    status,
    error_message,
    imported_by,
    imported_at,
    created_at,
    file_size,
    total_parts,
    total_errors,
    total_warnings,
    validated_at,
    generated_op_id,
    retention_until,
    backup_status,
    notes,
    source_format,
    mapping_profile,
    mapping_version,
    total_lines,
    valid_lines,
    empty_lines,
    duplicate_lines,
    error_details,
    general_lot_code,
    completed_parts,
    pending_parts,
    progress_percent,
    total_operations,
    completed_operations,
    client_lots_count,
    customers_count,
    original_storage_path,
    normalized_storage_prefix,
    manifest_storage_path,
    parser_version,
    backup_verified_at,
    collection_snapshot_updated_at
   FROM promob_import_batches r
  WHERE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), ''promob_import_batches''::text, to_jsonb(r.*));','created_names','["private.admin_batch_completion_authorize", "private.admin_batch_effective_route", "private.admin_batch_quality_in_scope", "private.admin_batch_piece_state", "private.admin_batch_normalize_rows", "private.admin_batch_parent_state", "private.admin_batch_completion_plan", "private.admin_batch_record_change", "private.has_admin_batch_completion_root_v1", "private.admin_batch_close_quality", "private.admin_batch_completion_import_guard", "private.admin_batch_completion_fields_guard", "private.admin_batch_closed_lifecycle_guard", "private.admin_batch_completion_summary", "public.get_admin_batch_completion_v1"]'::jsonb));
END;
$admin_install$;
NOTIFY pgrst,'reload schema';
COMMIT;
