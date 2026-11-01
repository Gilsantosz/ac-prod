-- Staging-only restoration of the four exact legacy RPC ACLs captured by
-- the versioned administrative-completion contract. Function bodies, owner,
-- RLS and all ordinary-user grants are checked and retained.
DO $acl_lineage$
DECLARE expected jsonb; identity regprocedure; actual text;
BEGIN
 FOR expected IN SELECT value FROM jsonb_array_elements($expected$[{"identity":"public.get_external_packaging_resolution_v1(uuid,integer)","body_md5":"cdf8ae6d4b881f6d74574e82edc4c703","acl":"{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}"},{"identity":"public.refresh_external_packaging_preview_v1(uuid)","body_md5":"83ed9c7c6c7d6d47892c1e6684d95c0e","acl":"{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}"},{"identity":"public.resolve_external_packaging_many_v1(uuid,integer[],text)","body_md5":"1776a7fbadcca1c64d4c01d76adce695","acl":"{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}"},{"identity":"public.resolve_external_packaging_v1(uuid,integer,text,uuid[],text)","body_md5":"ba750cc093ff7b4651d6745d2c2e3b93","acl":"{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}"}]$expected$::jsonb) LOOP
  identity:=to_regprocedure(expected->>'identity');
  IF identity IS NULL OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=identity)<>expected->>'body_md5'
   OR (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=identity)<>'postgres'
  THEN RAISE EXCEPTION 'CAPACITY_LEGACY_RPC_BODY_DRIFT: %',expected->>'identity'; END IF;
  SELECT proacl::text INTO actual FROM pg_proc WHERE oid=identity;
  IF actual=expected->>'acl' THEN CONTINUE; END IF;
  IF actual<>'{postgres=X/postgres,authenticated=X/postgres}'
  THEN RAISE EXCEPTION 'CAPACITY_LEGACY_RPC_ACL_DRIFT: %: %',expected->>'identity',actual; END IF;
  EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM authenticated',identity);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',identity);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',identity);
  IF (SELECT proacl::text FROM pg_proc WHERE oid=identity)<>expected->>'acl'
  THEN RAISE EXCEPTION 'CAPACITY_LEGACY_RPC_ACL_POSTFLIGHT: %',expected->>'identity'; END IF;
 END LOOP;
END $acl_lineage$;

-- Owner grant-option bits differ in the historical branch restoration. Restore
-- the same effective owner/read grants in canonical order, with exact view guard.
DO $view_acl_lineage$
BEGIN
 IF pg_get_viewdef('sector_workspace.promob_import_batches'::regclass,true) IS DISTINCT FROM $expected_view$ SELECT id,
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
  WHERE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'promob_import_batches'::text, to_jsonb(r.*));$expected_view$
  OR (SELECT pg_get_userbyid(relowner)<>'postgres' OR reloptions IS DISTINCT FROM ARRAY['security_barrier=true','security_invoker=true'] FROM pg_class WHERE oid='sector_workspace.promob_import_batches'::regclass)
 THEN RAISE EXCEPTION 'CAPACITY_BATCH_VIEW_LINEAGE_DRIFT'; END IF;
 IF (SELECT relacl::text FROM pg_class WHERE oid='sector_workspace.promob_import_batches'::regclass)='{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=r/postgres}' THEN RETURN; END IF;
 IF (SELECT relacl::text FROM pg_class WHERE oid='sector_workspace.promob_import_batches'::regclass)<>'{postgres=a*r*w*d*D*x*t*m/postgres,authenticated=r/postgres,service_role=r/postgres}'
 THEN RAISE EXCEPTION 'CAPACITY_BATCH_VIEW_ACL_UNEXPECTED'; END IF;
 REVOKE ALL ON sector_workspace.promob_import_batches FROM postgres,authenticated,service_role;
 GRANT ALL ON sector_workspace.promob_import_batches TO postgres;
 GRANT SELECT ON sector_workspace.promob_import_batches TO authenticated,service_role;
 IF (SELECT relacl::text FROM pg_class WHERE oid='sector_workspace.promob_import_batches'::regclass)<>'{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=r/postgres}'
 THEN RAISE EXCEPTION 'CAPACITY_BATCH_VIEW_ACL_POSTFLIGHT'; END IF;
END $view_acl_lineage$;
