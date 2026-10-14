-- Keep Kanban reads SECURITY INVOKER and preserve every existing authorization boundary.
-- Only the actual authenticated SQL role with selected scope and active RLS can
-- avoid the identical extra workspace-view predicate. All other cases fall back.
SET LOCAL lock_timeout='2s';
CREATE TABLE IF NOT EXISTS private.kanban_authenticated_rls_rollback_v1(
 signature text PRIMARY KEY,original_definition text NOT NULL,optimized_definition text NOT NULL,
 original_metadata jsonb NOT NULL,source_guards jsonb NOT NULL
);
ALTER TABLE private.kanban_authenticated_rls_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.kanban_authenticated_rls_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;
DO $patch$
DECLARE identity regprocedure:='public.get_traceability_piece_groups_v1(uuid[])'::regprocedure;
 body text:=pg_get_functiondef(identity);saved record;metadata jsonb;
 candidate text:=$candidate$CREATE OR REPLACE FUNCTION public.get_traceability_piece_groups_v1(p_lot_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
BEGIN
 PERFORM private.assert_sector_global_read();
  IF coalesce(cardinality(p_lot_ids), 0) > 500 THEN
    RAISE EXCEPTION 'TRACEABILITY_LOT_LIMIT' USING ERRCODE = '22023';
  END IF;
  -- The actual authenticated SQL role retains every existing table RLS policy.
  -- Other SQL roles retain the original view-based contract.
  IF current_user = 'authenticated'
     AND private.ws_requested_sector() IS NOT NULL
     AND pg_catalog.has_table_privilege(current_user, 'sector_workspace.production_pieces', 'SELECT')
     AND pg_catalog.has_table_privilege(current_user, 'sector_workspace.production_stage_readings', 'SELECT')
     AND pg_catalog.row_security_active('public.production_pieces'::regclass)
     AND pg_catalog.row_security_active('public.production_stage_readings'::regclass) THEN
    RETURN (
    WITH scope AS MATERIALIZED (
      SELECT p.id, p.lot_id, p.production_order_id, p.status, p.route_steps, p.completed_steps
      FROM public.production_pieces p
      WHERE p.lot_id = ANY(p_lot_ids)
    ), reading_states AS MATERIALIZED (
      SELECT r.lot_id, r.piece_id, r.status, r.step_name, count(*) AS reading_count
      FROM public.production_stage_readings r
      WHERE r.lot_id = ANY(p_lot_ids)
      GROUP BY r.lot_id, r.piece_id, r.status, r.step_name
    ), approved_steps AS (
      SELECT lot_id, piece_id, array_agg(DISTINCT step_name ORDER BY step_name) AS steps
      FROM reading_states WHERE status = 'approved' AND piece_id IS NOT NULL
      GROUP BY lot_id, piece_id
    ), groups AS (
      SELECT p.lot_id, p.production_order_id, p.status, p.route_steps, p.completed_steps,
        coalesce(a.steps, '{}'::text[]) AS approved_steps, count(*) AS piece_count
      FROM scope p LEFT JOIN approved_steps a ON a.piece_id = p.id AND a.lot_id = p.lot_id
      GROUP BY p.lot_id, p.production_order_id, p.status, p.route_steps, p.completed_steps, a.steps
    ), rejected AS (
      SELECT lot_id, step_name, 'rejected'::text AS status, sum(reading_count) AS reading_count
      FROM reading_states WHERE status = 'rejected' GROUP BY lot_id, step_name
    ), latest AS (
      SELECT DISTINCT ON (r.lot_id) r."id", r."lot_id", r."item_id", r."tag_id", r."tag_value", r."reader_type", r."reader_id", r."reader_name", r."station_id", r."station_name", r."step_name", r."cell_name", r."operator", r."user_id", r."shift", r."date", r."hour", r."status", r."event_type", r."quantity", r."occurrence_id", r."notes", r."rssi", r."antenna_port", r."read_count", r."first_seen_at", r."last_seen_at", r."created_at", r."production_order_id", r."order_item_id", r."client_event_id", r."production_entry_id", r."operator_id", r."lot_code", r."load_number", r."order_number", r."customer_name", r."environment_name", r."operation_name", r."piece_code", r."machine_id", r."machine_name", r."is_rework", r."rework_of_reading_id", r."rework_reason", r."piece_id", r."production_cycle", r."tag_type", r."operator_name_snapshot", r."entry_type", r."traceability_type", r."is_manual", r."unit_of_measure", r."general_lot_code", r."lot_state_version", r."raw_value", r."traceability_code", r."pipeline_version" FROM public.production_stage_readings r
      WHERE r.lot_id = ANY(p_lot_ids) AND r.status = 'approved'
      ORDER BY r.lot_id, r.created_at DESC, r.id DESC
    )
    SELECT jsonb_build_object(
      'version', 1,
      'piece_count', (SELECT count(*) FROM scope),
      'groups', coalesce((SELECT jsonb_agg(to_jsonb(g)) FROM groups g), '[]'::jsonb),
      'rejected', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM rejected r), '[]'::jsonb),
      'latest_approved', coalesce((SELECT jsonb_agg(to_jsonb(l)) FROM latest l), '[]'::jsonb)
    )
    );
  END IF;
  RETURN (
    WITH scope AS MATERIALIZED (
      SELECT p.id, p.lot_id, p.production_order_id, p.status, p.route_steps, p.completed_steps
      FROM sector_workspace.production_pieces p
      WHERE p.lot_id = ANY(p_lot_ids)
    ), reading_states AS MATERIALIZED (
      SELECT r.lot_id, r.piece_id, r.status, r.step_name, count(*) AS reading_count
      FROM sector_workspace.production_stage_readings r
      WHERE r.lot_id = ANY(p_lot_ids)
      GROUP BY r.lot_id, r.piece_id, r.status, r.step_name
    ), approved_steps AS (
      SELECT lot_id, piece_id, array_agg(DISTINCT step_name ORDER BY step_name) AS steps
      FROM reading_states WHERE status = 'approved' AND piece_id IS NOT NULL
      GROUP BY lot_id, piece_id
    ), groups AS (
      SELECT p.lot_id, p.production_order_id, p.status, p.route_steps, p.completed_steps,
        coalesce(a.steps, '{}'::text[]) AS approved_steps, count(*) AS piece_count
      FROM scope p LEFT JOIN approved_steps a ON a.piece_id = p.id AND a.lot_id = p.lot_id
      GROUP BY p.lot_id, p.production_order_id, p.status, p.route_steps, p.completed_steps, a.steps
    ), rejected AS (
      SELECT lot_id, step_name, 'rejected'::text AS status, sum(reading_count) AS reading_count
      FROM reading_states WHERE status = 'rejected' GROUP BY lot_id, step_name
    ), latest AS (
      SELECT DISTINCT ON (r.lot_id) r.* FROM sector_workspace.production_stage_readings r
      WHERE r.lot_id = ANY(p_lot_ids) AND r.status = 'approved'
      ORDER BY r.lot_id, r.created_at DESC, r.id DESC
    )
    SELECT jsonb_build_object(
      'version', 1,
      'piece_count', (SELECT count(*) FROM scope),
      'groups', coalesce((SELECT jsonb_agg(to_jsonb(g)) FROM groups g), '[]'::jsonb),
      'rejected', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM rejected r), '[]'::jsonb),
      'latest_approved', coalesce((SELECT jsonb_agg(to_jsonb(l)) FROM latest l), '[]'::jsonb)
    )
  );
END;
$function$;$candidate$;
 source_guards jsonb:=$sourceguards${"canonical_candidate":"kanban-function-candidate-public-rls.sql","candidate_sha256":"6304818361e22c1c264fd8f4c2508e54ce606a84894e764adb8b117ca4867d42","source_function_md5":"1480bf02bb3dd3b0888df0f3fdd0a85c","view_hashes":{"production_pieces":"fb8ce77657bef3e48a6830de13dd8361","production_stage_readings":"ee7c82e6b779be80a7f73f483b2cdd53"},"policy_contract":{"table_rls":[{"rls":true,"table":"production_pieces","forced":false},{"rls":true,"table":"production_stage_readings","forced":false}],"policy_kind":[{"qual":"((( SELECT auth.uid() AS uid) IS NOT NULL) AND (( SELECT current_profile_has_global_cell_access() AS current_profile_has_global_cell_access) OR (lot_id IN ( SELECT current_profile_readable_lot_ids() AS current_profile_readable_lot_ids)) OR (production_order_id IN ( SELECT current_profile_readable_order_ids() AS current_profile_readable_order_ids)) OR (id IN ( SELECT current_profile_readable_recorded_piece_ids() AS current_profile_readable_recorded_piece_ids))))","roles":["authenticated"],"table":"production_pieces","policy":"production_pieces_scoped_read","command":"SELECT","qual_md5":"80e97529fd6e6a8b91f48864793e2dd0","permissive":"PERMISSIVE"},{"qual":"((EXISTS ( SELECT 1\n   FROM private.ws_authorized_ownership_v2 a\n  WHERE ((a.relation_name = 'production_pieces'::text) AND (a.resource_id = (production_pieces.id)::text)))) OR (EXISTS ( SELECT 1\n   FROM private.ws_authorized_unowned_v2 u\n  WHERE ((u.relation_name = 'production_pieces'::text) AND (u.resource_id = production_pieces.id)))))","roles":["authenticated"],"table":"production_pieces","policy":"workspace_selected_read","command":"SELECT","qual_md5":"f5b4b1199e7325c018d93965a87f993b","permissive":"RESTRICTIVE"},{"qual":"(( SELECT current_profile_has_global_cell_access() AS current_profile_has_global_cell_access) OR (cell_name IN ( SELECT current_profile_readable_cell_names() AS current_profile_readable_cell_names)) OR ((NULLIF(btrim(cell_name), ''::text) IS NULL) AND (piece_id IS NOT NULL) AND can_access_production_piece(piece_id)) OR ((NULLIF(btrim(cell_name), ''::text) IS NULL) AND (piece_id IS NULL) AND can_access_production_lot(lot_id)))","roles":["authenticated"],"table":"production_stage_readings","policy":"production_stage_readings_scoped_read","command":"SELECT","qual_md5":"34e5e70204c1a86b2d076e13b32b1952","permissive":"PERMISSIVE"},{"qual":"((NOT ( SELECT private.sector_access_is_enforced() AS sector_access_is_enforced)) OR ( SELECT private.sector_is_admin() AS sector_is_admin) OR (lower(regexp_replace(btrim(cell_name), '\\s+'::text, ' '::text, 'g'::text)) IN ( SELECT private.sector_readable_cell_keys() AS sector_readable_cell_keys)))","roles":["authenticated"],"table":"production_stage_readings","policy":"sector_read_boundary","command":"SELECT","qual_md5":"cf9848ba9b9482f220c7ff4c431610cb","permissive":"RESTRICTIVE"},{"qual":"((EXISTS ( SELECT 1\n   FROM private.ws_authorized_ownership_v2 a\n  WHERE ((a.relation_name = 'production_stage_readings'::text) AND (a.resource_id = (production_stage_readings.id)::text)))) OR (EXISTS ( SELECT 1\n   FROM private.ws_authorized_unowned_v2 u\n  WHERE ((u.relation_name = 'production_stage_readings'::text) AND (u.resource_id = production_stage_readings.id)))))","roles":["authenticated"],"table":"production_stage_readings","policy":"workspace_selected_read","command":"SELECT","qual_md5":"08a22b3b448bfac86dc2fe67b5ae5b09","permissive":"RESTRICTIVE"}]},"role_relation_contract":{"role":{"name":"authenticated","inherit":true,"bypassrls":false,"superuser":false},"relations":[{"acl":"{postgres=a*r*w*d*D*x*t*m/postgres,anon=arwdDxt/postgres,authenticated=arwdDxt/postgres,service_role=arwdDxt/postgres}","rls":true,"owner":"postgres","table":"production_pieces","forced":false,"schema":"public","options":null},{"acl":"{postgres=a*r*w*d*D*x*t*m/postgres,anon=arwdDxt/postgres,authenticated=arwdDxt/postgres,service_role=arwdDxt/postgres}","rls":true,"owner":"postgres","table":"production_stage_readings","forced":false,"schema":"public","options":null},{"acl":"{postgres=a*r*w*d*D*x*t*m/postgres,authenticated=r/postgres,service_role=r/postgres}","rls":false,"owner":"postgres","table":"production_pieces","forced":false,"schema":"sector_workspace","options":["security_barrier=true","security_invoker=true"]},{"acl":"{postgres=a*r*w*d*D*x*t*m/postgres,authenticated=r/postgres,service_role=r/postgres}","rls":false,"owner":"postgres","table":"production_stage_readings","forced":false,"schema":"sector_workspace","options":["security_barrier=true","security_invoker=true"]}]},"fast_branch":["current_user=authenticated","selected workspace sector IS NOT NULL","row_security_active for both base tables","SELECT privilege on both original workspace views"],"fallback":"original view query for all other cases","preserved":["SECURITY INVOKER","assert_sector_global_read","500-lot limit","58-column latest reading projection","all input/output keys","all existing base table RLS/ACL"],"array_order":"Original jsonb_agg has no ORDER BY. Equivalence compares groups/rejected/latest multisets in both directions; raw array order can vary without a promised order.","no_remote_ddl":true,"original_harness_array_not_recorded":true,"params":"24 lots reconstructed now using same initial query sorted created_at DESC; equal created_at ties may change order.","function_contract":{"acl":"{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}","owner":"postgres","volatility":"s","anon_execute":false,"configuration":["search_path=\"\""],"security_definer":false,"service_role_execute":true,"authenticated_execute":true}}$sourceguards$::jsonb;
BEGIN
 IF EXISTS (SELECT 1 FROM pg_proc WHERE oid='public.get_traceability_piece_groups_v1(uuid[])'::regprocedure AND (prosecdef OR provolatile<>'s' OR pg_get_userbyid(proowner)<>'postgres')) THEN RAISE EXCEPTION 'KANBAN_FUNCTION_CONTRACT_DRIFT'; END IF;
 IF NOT has_function_privilege('authenticated','public.get_traceability_piece_groups_v1(uuid[])','EXECUTE') OR NOT has_function_privilege('service_role','public.get_traceability_piece_groups_v1(uuid[])','EXECUTE') OR has_function_privilege('anon','public.get_traceability_piece_groups_v1(uuid[])','EXECUTE') THEN RAISE EXCEPTION 'KANBAN_FUNCTION_ACL_DRIFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated' AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'KANBAN_AUTHENTICATED_ROLE_DRIFT'; END IF;
 IF md5(pg_get_viewdef('sector_workspace.production_pieces'::regclass,true))<>'fb8ce77657bef3e48a6830de13dd8361' THEN RAISE EXCEPTION 'KANBAN_VIEW_PRODUCTION_PIECES_DRIFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.production_pieces'::regclass AND pg_get_userbyid(relowner)='postgres' AND relrowsecurity AND NOT relforcerowsecurity) THEN RAISE EXCEPTION 'KANBAN_RELATION_PUBLIC_PRODUCTION_PIECES_DRIFT'; END IF;
 IF NOT has_table_privilege('authenticated','public.production_pieces','SELECT') THEN RAISE EXCEPTION 'KANBAN_RELATION_ACL_DRIFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='sector_workspace.production_pieces'::regclass AND pg_get_userbyid(relowner)='postgres' AND reloptions @> ARRAY['security_barrier=true','security_invoker=true']::text[]) THEN RAISE EXCEPTION 'KANBAN_RELATION_SECTOR_WORKSPACE_PRODUCTION_PIECES_DRIFT'; END IF;
 IF NOT has_table_privilege('authenticated','sector_workspace.production_pieces','SELECT') THEN RAISE EXCEPTION 'KANBAN_RELATION_ACL_DRIFT'; END IF;
 IF md5(pg_get_viewdef('sector_workspace.production_stage_readings'::regclass,true))<>'ee7c82e6b779be80a7f73f483b2cdd53' THEN RAISE EXCEPTION 'KANBAN_VIEW_PRODUCTION_STAGE_READINGS_DRIFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.production_stage_readings'::regclass AND pg_get_userbyid(relowner)='postgres' AND relrowsecurity AND NOT relforcerowsecurity) THEN RAISE EXCEPTION 'KANBAN_RELATION_PUBLIC_PRODUCTION_STAGE_READINGS_DRIFT'; END IF;
 IF NOT has_table_privilege('authenticated','public.production_stage_readings','SELECT') THEN RAISE EXCEPTION 'KANBAN_RELATION_ACL_DRIFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='sector_workspace.production_stage_readings'::regclass AND pg_get_userbyid(relowner)='postgres' AND reloptions @> ARRAY['security_barrier=true','security_invoker=true']::text[]) THEN RAISE EXCEPTION 'KANBAN_RELATION_SECTOR_WORKSPACE_PRODUCTION_STAGE_READINGS_DRIFT'; END IF;
 IF NOT has_table_privilege('authenticated','sector_workspace.production_stage_readings','SELECT') THEN RAISE EXCEPTION 'KANBAN_RELATION_ACL_DRIFT'; END IF;
 IF (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename IN ('production_pieces','production_stage_readings') AND cmd IN ('SELECT','ALL'))<>5 THEN RAISE EXCEPTION 'KANBAN_SELECT_POLICY_SET_DRIFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='production_pieces' AND policyname='production_pieces_scoped_read' AND cmd='SELECT' AND permissive='PERMISSIVE' AND roles=ARRAY['authenticated']::name[] AND md5(qual)='80e97529fd6e6a8b91f48864793e2dd0') THEN RAISE EXCEPTION 'KANBAN_POLICY_PRODUCTION_PIECES_PRODUCTION_PIECES_SCOPED_READ_DRIFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='production_pieces' AND policyname='workspace_selected_read' AND cmd='SELECT' AND permissive='RESTRICTIVE' AND roles=ARRAY['authenticated']::name[] AND md5(qual)='f5b4b1199e7325c018d93965a87f993b') THEN RAISE EXCEPTION 'KANBAN_POLICY_PRODUCTION_PIECES_WORKSPACE_SELECTED_READ_DRIFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='production_stage_readings' AND policyname='production_stage_readings_scoped_read' AND cmd='SELECT' AND permissive='PERMISSIVE' AND roles=ARRAY['authenticated']::name[] AND md5(qual)='34e5e70204c1a86b2d076e13b32b1952') THEN RAISE EXCEPTION 'KANBAN_POLICY_PRODUCTION_STAGE_READINGS_PRODUCTION_STAGE_READINGS_SCOPED_READ_DRIFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='production_stage_readings' AND policyname='sector_read_boundary' AND cmd='SELECT' AND permissive='RESTRICTIVE' AND roles=ARRAY['authenticated']::name[] AND md5(qual)='cf9848ba9b9482f220c7ff4c431610cb') THEN RAISE EXCEPTION 'KANBAN_POLICY_PRODUCTION_STAGE_READINGS_SECTOR_READ_BOUNDARY_DRIFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='production_stage_readings' AND policyname='workspace_selected_read' AND cmd='SELECT' AND permissive='RESTRICTIVE' AND roles=ARRAY['authenticated']::name[] AND md5(qual)='08a22b3b448bfac86dc2fe67b5ae5b09') THEN RAISE EXCEPTION 'KANBAN_POLICY_PRODUCTION_STAGE_READINGS_WORKSPACE_SELECTED_READ_DRIFT'; END IF;
 IF ARRAY(SELECT attname::text FROM pg_attribute WHERE attrelid='sector_workspace.production_stage_readings'::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum) IS DISTINCT FROM ARRAY['id','lot_id','item_id','tag_id','tag_value','reader_type','reader_id','reader_name','station_id','station_name','step_name','cell_name','operator','user_id','shift','date','hour','status','event_type','quantity','occurrence_id','notes','rssi','antenna_port','read_count','first_seen_at','last_seen_at','created_at','production_order_id','order_item_id','client_event_id','production_entry_id','operator_id','lot_code','load_number','order_number','customer_name','environment_name','operation_name','piece_code','machine_id','machine_name','is_rework','rework_of_reading_id','rework_reason','piece_id','production_cycle','tag_type','operator_name_snapshot','entry_type','traceability_type','is_manual','unit_of_measure','general_lot_code','lot_state_version','raw_value','traceability_code','pipeline_version']::text[] THEN RAISE EXCEPTION 'KANBAN_READING_PROJECTION_DRIFT'; END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO metadata FROM pg_proc WHERE oid=identity;
 SELECT * INTO saved FROM private.kanban_authenticated_rls_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN
  IF metadata IS DISTINCT FROM saved.original_metadata OR source_guards IS DISTINCT FROM saved.source_guards THEN RAISE EXCEPTION 'KANBAN_AUTH_RLS_METADATA_OR_CONTRACT_DRIFT'; END IF;
  RETURN;
 END IF;
 IF FOUND OR md5(body)<>'1480bf02bb3dd3b0888df0f3fdd0a85c' THEN RAISE EXCEPTION 'KANBAN_AUTH_RLS_BASELINE_DRIFT'; END IF;
 INSERT INTO private.kanban_authenticated_rls_rollback_v1 VALUES(identity::text,body,'',metadata,source_guards);
 EXECUTE candidate;
 UPDATE private.kanban_authenticated_rls_rollback_v1 SET optimized_definition=pg_get_functiondef(identity) WHERE signature=identity::text;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity) IS DISTINCT FROM metadata THEN RAISE EXCEPTION 'KANBAN_AUTH_RLS_METADATA_CHANGED'; END IF;
END;$patch$;
