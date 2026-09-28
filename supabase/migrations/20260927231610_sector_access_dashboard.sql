-- Sector authorization for AC.Prod2 installs in preparation mode.
-- After explicit activation, non-admin accounts need a grant by an active administrator.
-- A cell belongs to one sector; operators and profiles may belong to several.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

CREATE SCHEMA IF NOT EXISTS private;
-- Preserve the exact pre-release definitions for a data-preserving rollback.
CREATE TABLE private.sector_access_rollback_functions (
 signature text PRIMARY KEY, definition text NOT NULL
);
REVOKE ALL ON private.sector_access_rollback_functions FROM PUBLIC,anon,authenticated;
INSERT INTO private.sector_access_rollback_functions(signature,definition)
 SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid)
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE (n.nspname='public' AND p.proname=ANY(ARRAY[
  'profile_can_access_cell','current_profile_has_global_cell_access','current_profile_has_unrestricted_entry_access',
  'get_general_lot_tracking','get_general_lot_tracking_base','get_general_lot_tracking_bundle_v1',
  'get_lot_route_stage_progress','get_lot_route_completion_metrics','get_lot_route_metrics_bundle_v1',
  'get_authorized_tracking_group_snapshots','get_traceability_piece_groups_v1',
  'get_collection_context_summary','get_cover_progress','calcular_integridade_do_lote',
  'get_collection_dashboard_snapshot_v2','get_collection_dashboard_snapshot_v3','get_operator_shift_kpis_v2']))
 OR (n.nspname='private' AND p.proname IN ('current_profile_authorized_cells','assert_collection_read_scope'));
CREATE TABLE private.sector_access_rollback_policies AS
 SELECT schemaname,tablename,policyname,qual FROM pg_policies
 WHERE schemaname='public' AND (tablename,policyname) IN (
  ('cells','cells_scoped_read'),('production_entries','production_entries_scoped_read'));
REVOKE ALL ON private.sector_access_rollback_policies FROM PUBLIC,anon,authenticated;

-- Installation prepares the registry without changing legacy access. Only an
-- explicit active-admin activation enables the new production boundaries.
CREATE TABLE private.sector_access_control (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 enforced boolean NOT NULL DEFAULT false,
 enforced_at timestamptz,
 enforced_by uuid REFERENCES public.profiles(id)
);
INSERT INTO private.sector_access_control(singleton) VALUES (true);
REVOKE ALL ON private.sector_access_control FROM PUBLIC,anon,authenticated;
CREATE FUNCTION private.sector_access_is_enforced() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT coalesce((SELECT enforced FROM private.sector_access_control WHERE singleton),false);
$fn$;
REVOKE ALL ON FUNCTION private.sector_access_is_enforced() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.sector_access_is_enforced() TO authenticated,service_role;

-- Keep the original authorization code callable only by our guarded helpers.
DO $legacy$
DECLARE f record; definition text; clone_signature text;
BEGIN
 FOR f IN SELECT p.oid,p.proname,n.nspname,pg_get_function_identity_arguments(p.oid) args
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE (n.nspname='public' AND p.proname IN ('profile_can_access_cell','current_profile_has_global_cell_access','current_profile_has_unrestricted_entry_access'))
    OR (n.nspname='private' AND p.proname IN ('current_profile_authorized_cells','assert_collection_read_scope'))
 LOOP
   definition:=replace(pg_get_functiondef(f.oid),format('FUNCTION %I.%I(',f.nspname,f.proname),format('FUNCTION private.sector_legacy_%I(',f.proname));
   IF definition=pg_get_functiondef(f.oid) THEN RAISE EXCEPTION 'SECTOR_LEGACY_CLONE_MISMATCH: %',f.proname; END IF;
   EXECUTE definition;
   clone_signature:=format('private.sector_legacy_%I(%s)',f.proname,f.args);
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',clone_signature);
 END LOOP;
END;
$legacy$;

CREATE TABLE public.sectors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES public.profiles(id)
);
-- Normalize cell labels consistently without allowing two sectors to claim
-- different raw spellings of the same cell. Existing collisions fail the release.
CREATE UNIQUE INDEX cells_sector_canonical_name_key ON public.cells
 (lower(regexp_replace(btrim(name),'\s+',' ','g')));
CREATE UNIQUE INDEX sectors_name_key ON public.sectors (lower(btrim(name)));
CREATE TABLE public.sector_cells (
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  cell_id uuid NOT NULL REFERENCES public.cells(id) ON DELETE RESTRICT,
  PRIMARY KEY (sector_id,cell_id),
  UNIQUE (cell_id)
);
CREATE TABLE public.sector_operators (
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE RESTRICT,
  PRIMARY KEY (sector_id,operator_id)
);
CREATE INDEX sector_operators_operator_idx ON public.sector_operators(operator_id,sector_id);
CREATE TABLE public.sector_profiles (
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  PRIMARY KEY (sector_id,profile_id)
);
CREATE INDEX sector_profiles_profile_idx ON public.sector_profiles(profile_id,sector_id);

CREATE FUNCTION private.sector_is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT coalesce((SELECT p.active IS TRUE AND p.role='admin'
    FROM public.profiles p WHERE p.id=(SELECT auth.uid())),false);
$fn$;
CREATE FUNCTION private.sector_can_read(p_sector_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT private.sector_is_admin() OR EXISTS (
    SELECT 1 FROM public.sector_profiles grant_row
    JOIN public.sectors s ON s.id=grant_row.sector_id AND s.active
    JOIN public.profiles p ON p.id=grant_row.profile_id AND p.active IS TRUE
    WHERE grant_row.profile_id=(SELECT auth.uid()) AND s.id=p_sector_id
  );
$fn$;
CREATE FUNCTION private.sector_can_read_cell(p_cell text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT private.sector_is_admin() OR EXISTS (
    SELECT 1 FROM public.sector_profiles grant_row
    JOIN public.profiles p ON p.id=grant_row.profile_id AND p.active IS TRUE
    JOIN public.sectors s ON s.id=grant_row.sector_id AND s.active
    JOIN public.sector_cells sc ON sc.sector_id=s.id
    JOIN public.cells c ON c.id=sc.cell_id
    WHERE grant_row.profile_id=(SELECT auth.uid()) AND lower(regexp_replace(btrim(c.name),'\s+',' ','g'))=lower(regexp_replace(btrim(p_cell),'\s+',' ','g'))
  );
$fn$;
CREATE FUNCTION private.sector_can_read_operator(p_operator_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT private.sector_is_admin() OR EXISTS (
    SELECT 1 FROM public.sector_operators so
    WHERE so.operator_id=p_operator_id AND private.sector_can_read(so.sector_id)
  );
$fn$;
REVOKE ALL ON FUNCTION private.sector_is_admin(),private.sector_can_read(uuid),
  private.sector_can_read_cell(text),private.sector_can_read_operator(uuid) FROM PUBLIC,anon;
GRANT USAGE ON SCHEMA private TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.sector_is_admin(),private.sector_can_read(uuid),
  private.sector_can_read_cell(text),private.sector_can_read_operator(uuid) TO authenticated,service_role;

ALTER TABLE public.sectors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sector_cells ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sector_operators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sector_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sectors,public.sector_cells,public.sector_operators,public.sector_profiles FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.sectors,public.sector_cells,public.sector_operators,public.sector_profiles TO authenticated;
GRANT ALL ON public.sectors,public.sector_cells,public.sector_operators,public.sector_profiles TO service_role;
CREATE POLICY sectors_read ON public.sectors FOR SELECT TO authenticated USING (private.sector_can_read(id));
CREATE POLICY sector_cells_read ON public.sector_cells FOR SELECT TO authenticated USING (private.sector_can_read(sector_id));
CREATE POLICY sector_operators_read ON public.sector_operators FOR SELECT TO authenticated USING (private.sector_can_read(sector_id));
CREATE POLICY sector_profiles_read ON public.sector_profiles FOR SELECT TO authenticated
  USING ((SELECT private.sector_is_admin()) OR (profile_id=(SELECT auth.uid()) AND private.sector_can_read(sector_id)));

-- A single authoritative cell scope is shared by RLS and existing guarded RPCs.
CREATE OR REPLACE FUNCTION public.profile_can_access_cell(p_cell text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT CASE WHEN NOT private.sector_access_is_enforced() THEN private.sector_legacy_profile_can_access_cell(p_cell)
    ELSE nullif(btrim(p_cell),'') IS NOT NULL AND private.sector_can_read_cell(p_cell) END;
$fn$;
CREATE OR REPLACE FUNCTION public.current_profile_has_global_cell_access() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT CASE WHEN NOT private.sector_access_is_enforced() THEN private.sector_legacy_current_profile_has_global_cell_access() ELSE private.sector_is_admin() END;
$fn$;
CREATE OR REPLACE FUNCTION public.current_profile_has_unrestricted_entry_access() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT CASE WHEN NOT private.sector_access_is_enforced() THEN private.sector_legacy_current_profile_has_unrestricted_entry_access() ELSE private.sector_is_admin() END;
$fn$;
CREATE OR REPLACE FUNCTION private.current_profile_authorized_cells() RETURNS SETOF text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  IF NOT private.sector_access_is_enforced() THEN
    RETURN QUERY SELECT private.sector_legacy_current_profile_authorized_cells(); RETURN;
  END IF;
  RETURN QUERY SELECT DISTINCT c.name FROM public.sector_profiles grant_row
  JOIN public.profiles p ON p.id=grant_row.profile_id AND p.active IS TRUE
  JOIN public.sectors s ON s.id=grant_row.sector_id AND s.active
  JOIN public.sector_cells sc ON sc.sector_id=s.id
  JOIN public.cells c ON c.id=sc.cell_id
  WHERE grant_row.profile_id=(SELECT auth.uid());
END;
$fn$;
REVOKE ALL ON FUNCTION private.current_profile_authorized_cells() FROM PUBLIC,anon,authenticated;

-- Materialize the allowed canonical cell set once per statement in the large
-- fact-table policies, instead of scanning memberships for each production row.
CREATE FUNCTION private.sector_readable_cell_keys() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT lower(regexp_replace(btrim(name),'\s+',' ','g'))
 FROM private.current_profile_authorized_cells() AS allowed(name);
$fn$;
REVOKE ALL ON FUNCTION private.sector_readable_cell_keys() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.sector_readable_cell_keys() TO authenticated,service_role;

-- Restrictive policies are ANDed with every pre-existing permissive policy,
-- including view_cells/manage_cells and historical SELECT true policies.
DO $policies$
DECLARE item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('cells','name'),('production_entries','cell'),('production_daily_goals','cell_name'),
    ('daily_goals','cell'),('monthly_goals','cell'),('workday_calendar','cell'),
    ('production_events','cell_name'),('production_stage_readings','cell_name'),
    ('production_collection_events','cell_name'),('manual_production_records','cell_name'),
    ('production_machines','cell_name'),('production_cell_active_contexts','cell_name'),
    ('production_cell_lot_states','cell_name'),('production_realtime_counters','cell_name'),
    ('quality_nonconformities','cell_name'),('occurrences','cell'),
    ('replacement_orders','origin_cell_name'),('lot_step_events','cell'),('alert_logs','cell'),
    ('production_routes','cell_name'),('operator_sessions','cell_name_snapshot')
  ) AS scopes(table_name,column_name)
  LOOP
    -- The audited installation has these tables. Fail if schema drift would
    -- silently omit protection on a deployed data source.
    IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
      AND table_name=item.table_name AND column_name=item.column_name) THEN
      RAISE EXCEPTION 'SECTOR_SCHEMA_MISMATCH: %.%',item.table_name,item.column_name;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',item.table_name);
    IF item.table_name='workday_calendar' THEN
      EXECUTE 'CREATE POLICY sector_read_boundary ON public.workday_calendar AS RESTRICTIVE FOR SELECT TO authenticated USING (NOT (SELECT private.sector_access_is_enforced()) OR private.sector_can_read_cell(cell) OR (nullif(btrim(cell),'''') IS NULL AND EXISTS(SELECT 1 FROM public.sectors s WHERE private.sector_can_read(s.id))))';
    ELSE
      EXECUTE format('CREATE POLICY sector_read_boundary ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (NOT (SELECT private.sector_access_is_enforced()) OR (SELECT private.sector_is_admin()) OR lower(regexp_replace(btrim(%I),''\s+'','' '',''g'')) IN (SELECT private.sector_readable_cell_keys()))',item.table_name,item.column_name);
    END IF;
  END LOOP;
END;
$policies$;
DO $permissive$
DECLARE item record; column_name text;
BEGIN
 FOR item IN SELECT * FROM private.sector_access_rollback_policies LOOP
  column_name:=CASE WHEN item.tablename='cells' THEN 'name' ELSE 'cell' END;
  EXECUTE format('ALTER POLICY %I ON public.%I USING (CASE WHEN (SELECT private.sector_access_is_enforced()) THEN ((SELECT private.sector_is_admin()) OR lower(regexp_replace(btrim(%I),''\s+'','' '',''g'')) IN (SELECT private.sector_readable_cell_keys())) ELSE (%s) END)',item.policyname,item.tablename,column_name,item.qual);
 END LOOP;
END;
$permissive$;

-- This projection is labeled by cell but filled from whole-stage metrics.
-- Its numbers must not escape through direct SELECT for restricted accounts.
CREATE POLICY sector_shared_cache_boundary ON public.production_cell_lot_states
 AS RESTRICTIVE FOR SELECT TO authenticated USING (NOT (SELECT private.sector_access_is_enforced()) OR (SELECT private.sector_is_admin()));
CREATE POLICY sector_shared_cache_boundary ON public.production_lot_stage_aggregates
 AS RESTRICTIVE FOR SELECT TO authenticated USING (NOT (SELECT private.sector_access_is_enforced()) OR (SELECT private.sector_is_admin()));
CREATE POLICY sector_shared_cache_boundary ON public.production_lot_stage_counter_shards
 AS RESTRICTIVE FOR SELECT TO authenticated USING (NOT (SELECT private.sector_access_is_enforced()) OR (SELECT private.sector_is_admin()));

CREATE POLICY sector_operator_boundary ON public.operators AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.sector_access_is_enforced()) OR (profile_id=(SELECT auth.uid())) OR private.sector_can_read_operator(id));

-- Collection read helpers previously permitted unscoped managers. Preserve
-- existing permission checks, but require a named authorized cell for nonadmins.
CREATE OR REPLACE FUNCTION private.assert_collection_read_scope(p_cell_id uuid DEFAULT NULL,p_cell_name text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE cell_from_id text; cell_from_name text; requested_cell text;
BEGIN
  IF NOT private.sector_access_is_enforced() THEN
    PERFORM private.sector_legacy_assert_collection_read_scope(p_cell_id,p_cell_name); RETURN;
  END IF;
  IF auth.role()='service_role' THEN RETURN; END IF;
  IF auth.uid() IS NULL OR NOT (public.has_permission('view_collection') OR public.has_permission('register_production')
    OR public.has_permission('view_traceability') OR public.has_permission('view_dashboards')) THEN
    RAISE EXCEPTION 'COLLECTION_VIEW_PERMISSION_REQUIRED' USING errcode='42501';
  END IF;
  IF p_cell_id IS NOT NULL THEN
    SELECT c.name INTO cell_from_id FROM public.cells c WHERE c.id=p_cell_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'COLLECTION_CELL_NOT_FOUND' USING errcode='22023'; END IF;
  END IF;
  IF nullif(btrim(p_cell_name),'') IS NOT NULL THEN
    SELECT c.name INTO cell_from_name FROM public.cells c WHERE lower(regexp_replace(btrim(c.name),'\s+',' ','g'))=lower(regexp_replace(btrim(p_cell_name),'\s+',' ','g')) ORDER BY c.active DESC,c.name LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'COLLECTION_CELL_NOT_FOUND' USING errcode='22023'; END IF;
  END IF;
  IF cell_from_id IS NOT NULL AND cell_from_name IS NOT NULL AND cell_from_id<>cell_from_name THEN
    RAISE EXCEPTION 'COLLECTION_CELL_FILTER_MISMATCH' USING errcode='22023';
  END IF;
  requested_cell:=coalesce(cell_from_id,cell_from_name);
  IF requested_cell IS NOT NULL THEN
    IF NOT public.profile_can_access_cell(requested_cell) THEN RAISE EXCEPTION 'COLLECTION_OUTSIDE_CELL_SCOPE' USING errcode='42501'; END IF;
  ELSIF NOT private.sector_is_admin() THEN
    RAISE EXCEPTION 'COLLECTION_CELL_SCOPE_REQUIRED' USING errcode='42501';
  END IF;
END;
$fn$;

CREATE FUNCTION private.list_sectors_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'id',s.id,'name',s.name,'description',s.description,'active',s.active,'updated_at',s.updated_at,
   'cells',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'active',c.active,'shift_hours',c.shift_hours) ORDER BY c.name)
     FROM public.sector_cells sc JOIN public.cells c ON c.id=sc.cell_id WHERE sc.sector_id=s.id),'[]'::jsonb),
   'operators',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'active',o.active) ORDER BY o.name)
     FROM public.sector_operators so JOIN public.operators o ON o.id=so.operator_id WHERE so.sector_id=s.id),'[]'::jsonb),
   'profile_ids',CASE WHEN private.sector_is_admin() THEN coalesce((SELECT jsonb_agg(sp.profile_id ORDER BY sp.profile_id)
     FROM public.sector_profiles sp WHERE sp.sector_id=s.id),'[]'::jsonb) ELSE '[]'::jsonb END
 ) ORDER BY s.name),'[]'::jsonb)
 FROM public.sectors s WHERE private.sector_can_read(s.id);
$fn$;
CREATE FUNCTION public.list_sectors_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT private.list_sectors_v1();
$fn$;

CREATE FUNCTION private.get_sector_options_v1() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF NOT private.sector_is_admin() THEN RAISE EXCEPTION 'SECTOR_ADMIN_REQUIRED' USING errcode='42501'; END IF;
 RETURN jsonb_build_object(
   'cells',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'active',c.active,'sector_id',sc.sector_id) ORDER BY c.name)
     FROM public.cells c LEFT JOIN public.sector_cells sc ON sc.cell_id=c.id),'[]'::jsonb),
   'operators',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'active',o.active,'profile_id',o.profile_id) ORDER BY o.name)
     FROM public.operators o),'[]'::jsonb),
   'profiles',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'email',p.email,'active',p.active,'role',p.role) ORDER BY p.name)
     FROM public.profiles p),'[]'::jsonb));
END;
$fn$;
CREATE FUNCTION public.get_sector_options_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT private.get_sector_options_v1();
$fn$;

CREATE FUNCTION private.save_sector_v1(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector_id uuid; cell_ids uuid[]; operator_ids uuid[]; profile_ids uuid[]; current_updated timestamptz; result jsonb;
BEGIN
 IF NOT private.sector_is_admin() THEN RAISE EXCEPTION 'SECTOR_ADMIN_REQUIRED' USING errcode='42501'; END IF;
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR nullif(btrim(p_payload->>'name'),'') IS NULL THEN
   RAISE EXCEPTION 'SECTOR_NAME_REQUIRED' USING errcode='22023'; END IF;
 IF jsonb_typeof(p_payload->'cell_ids') IS DISTINCT FROM 'array'
   OR jsonb_typeof(p_payload->'operator_ids') IS DISTINCT FROM 'array'
   OR jsonb_typeof(p_payload->'profile_ids') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'SECTOR_LINK_ARRAYS_REQUIRED' USING errcode='22023'; END IF;
 v_sector_id:=nullif(p_payload->>'id','')::uuid;
 SELECT coalesce(array_agg(DISTINCT value::uuid),'{}'::uuid[]) INTO cell_ids FROM jsonb_array_elements_text(p_payload->'cell_ids');
 SELECT coalesce(array_agg(DISTINCT value::uuid),'{}'::uuid[]) INTO operator_ids FROM jsonb_array_elements_text(p_payload->'operator_ids');
 SELECT coalesce(array_agg(DISTINCT value::uuid),'{}'::uuid[]) INTO profile_ids FROM jsonb_array_elements_text(p_payload->'profile_ids');
 IF EXISTS(SELECT 1 FROM unnest(cell_ids) x WHERE NOT EXISTS(SELECT 1 FROM public.cells c WHERE c.id=x))
   OR EXISTS(SELECT 1 FROM unnest(operator_ids) x WHERE NOT EXISTS(SELECT 1 FROM public.operators o WHERE o.id=x))
   OR EXISTS(SELECT 1 FROM unnest(profile_ids) x WHERE NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=x)) THEN
   RAISE EXCEPTION 'SECTOR_INVALID_LINK' USING errcode='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.sector_cells sc WHERE sc.cell_id=ANY(cell_ids) AND sc.sector_id IS DISTINCT FROM v_sector_id) THEN
   RAISE EXCEPTION 'SECTOR_CELL_ALREADY_ASSIGNED' USING errcode='23505'; END IF;
 IF v_sector_id IS NULL THEN
   INSERT INTO public.sectors(name,description,active,created_by)
   VALUES (btrim(p_payload->>'name'),coalesce(p_payload->>'description',''),coalesce((p_payload->>'active')::boolean,true),auth.uid())
   RETURNING id INTO v_sector_id;
 ELSE
   SELECT s.updated_at INTO current_updated FROM public.sectors s WHERE s.id=v_sector_id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'SECTOR_NOT_FOUND' USING errcode='P0002'; END IF;
   IF nullif(p_payload->>'expected_updated_at','') IS NULL OR (p_payload->>'expected_updated_at')::timestamptz<>current_updated THEN
     RAISE EXCEPTION 'SECTOR_EDIT_CONFLICT' USING errcode='40001'; END IF;
   UPDATE public.sectors s SET name=btrim(p_payload->>'name'),description=coalesce(p_payload->>'description',''),
     active=coalesce((p_payload->>'active')::boolean,true),updated_at=clock_timestamp() WHERE s.id=v_sector_id;
 END IF;
 DELETE FROM public.sector_cells sc WHERE sc.sector_id=v_sector_id AND NOT sc.cell_id=ANY(cell_ids);
 INSERT INTO public.sector_cells SELECT v_sector_id,unnest(cell_ids) ON CONFLICT (sector_id,cell_id) DO NOTHING;
 DELETE FROM public.sector_operators so WHERE so.sector_id=v_sector_id AND NOT so.operator_id=ANY(operator_ids);
 INSERT INTO public.sector_operators SELECT v_sector_id,unnest(operator_ids) ON CONFLICT DO NOTHING;
 DELETE FROM public.sector_profiles sp WHERE sp.sector_id=v_sector_id AND NOT sp.profile_id=ANY(profile_ids);
 INSERT INTO public.sector_profiles SELECT v_sector_id,unnest(profile_ids) ON CONFLICT DO NOTHING;
 SELECT item INTO result FROM jsonb_array_elements(private.list_sectors_v1()) item WHERE item->>'id'=v_sector_id::text;
 RETURN result;
END;
$fn$;
CREATE FUNCTION public.save_sector_v1(p_payload jsonb) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT private.save_sector_v1(p_payload);
$fn$;
REVOKE ALL ON FUNCTION private.list_sectors_v1(),private.get_sector_options_v1(),private.save_sector_v1(jsonb),
 public.list_sectors_v1(),public.get_sector_options_v1(),public.save_sector_v1(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.list_sectors_v1(),private.get_sector_options_v1(),private.save_sector_v1(jsonb),
 public.list_sectors_v1(),public.get_sector_options_v1(),public.save_sector_v1(jsonb) TO authenticated,service_role;

CREATE FUNCTION private.get_sector_access_status_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('enforced',private.sector_access_is_enforced(),'can_manage',private.sector_is_admin(),
   'can_activate',private.sector_is_admin() AND EXISTS(SELECT 1 FROM public.sectors s
     JOIN public.sector_cells sc ON sc.sector_id=s.id
     JOIN public.sector_profiles sp ON sp.sector_id=s.id
     JOIN public.profiles p ON p.id=sp.profile_id AND p.active IS TRUE WHERE s.active),
   'active_sector_count',CASE WHEN private.sector_is_admin() THEN (SELECT count(*) FROM public.sectors WHERE active) END,
   'assigned_cell_count',CASE WHEN private.sector_is_admin() THEN (SELECT count(*) FROM public.sector_cells sc JOIN public.sectors s ON s.id=sc.sector_id WHERE s.active) END,
   'authorized_profile_count',CASE WHEN private.sector_is_admin() THEN (SELECT count(DISTINCT sp.profile_id) FROM public.sector_profiles sp JOIN public.sectors s ON s.id=sp.sector_id AND s.active JOIN public.profiles p ON p.id=sp.profile_id AND p.active IS TRUE) END,
   'unassigned_profile_count',CASE WHEN private.sector_is_admin() THEN (SELECT count(*) FROM public.profiles p WHERE p.active IS TRUE AND p.role<>'admin' AND NOT EXISTS(SELECT 1 FROM public.sector_profiles sp JOIN public.sectors s ON s.id=sp.sector_id AND s.active JOIN public.sector_cells sc ON sc.sector_id=s.id WHERE sp.profile_id=p.id)) END);
$fn$;
CREATE FUNCTION public.get_sector_access_status_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT private.get_sector_access_status_v1();
$fn$;
CREATE FUNCTION private.activate_sector_access_v1() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF NOT private.sector_is_admin() THEN RAISE EXCEPTION 'SECTOR_ADMIN_REQUIRED' USING errcode='42501'; END IF;
 PERFORM 1 FROM private.sector_access_control WHERE singleton FOR UPDATE;
 IF private.sector_access_is_enforced() THEN RETURN private.get_sector_access_status_v1(); END IF;
 IF NOT (private.get_sector_access_status_v1()->>'can_activate')::boolean THEN
   RAISE EXCEPTION 'SECTOR_SETUP_REQUIRED' USING errcode='22023';
 END IF;
 UPDATE private.sector_access_control SET enforced=true,enforced_at=clock_timestamp(),enforced_by=auth.uid() WHERE singleton;
 RETURN private.get_sector_access_status_v1();
END;
$fn$;
CREATE FUNCTION public.activate_sector_access_v1() RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT private.activate_sector_access_v1();
$fn$;
REVOKE ALL ON FUNCTION private.get_sector_access_status_v1(),public.get_sector_access_status_v1(),
 private.activate_sector_access_v1(),public.activate_sector_access_v1() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.get_sector_access_status_v1(),public.get_sector_access_status_v1(),
 private.activate_sector_access_v1(),public.activate_sector_access_v1() TO authenticated,service_role;

-- Whole-lot payloads contain completion of other cells, so they are not a
-- sector KPI source. Explicitly deny these global RPCs for restricted accounts,
-- including callable base/cache paths. No data is returned before the guard.
CREATE FUNCTION private.assert_sector_global_read() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF NOT private.sector_access_is_enforced() OR auth.role()='service_role' OR private.sector_is_admin() THEN RETURN; END IF;
 RAISE EXCEPTION 'SECTOR_GLOBAL_AGGREGATE_FORBIDDEN' USING errcode='42501';
END;
$fn$;
REVOKE ALL ON FUNCTION private.assert_sector_global_read() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.assert_sector_global_read() TO authenticated,service_role;
DO $guard_rpcs$
DECLARE f record; definition text; body text; expected_count integer:=0;
BEGIN
 FOR f IN SELECT p.oid,p.proname,p.prosrc,l.lanname,pg_get_function_result(p.oid) result
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
   WHERE n.nspname='public' AND p.proname=ANY(ARRAY[
    'get_general_lot_tracking','get_general_lot_tracking_base','get_general_lot_tracking_bundle_v1',
    'get_lot_route_stage_progress','get_lot_route_completion_metrics','get_lot_route_metrics_bundle_v1',
    'get_authorized_tracking_group_snapshots','get_traceability_piece_groups_v1',
    'get_collection_context_summary','get_cover_progress','calcular_integridade_do_lote',
    'get_collection_dashboard_snapshot_v2','get_collection_dashboard_snapshot_v3'])
 LOOP
   expected_count:=expected_count+1;
   definition:=pg_get_functiondef(f.oid);
   IF f.lanname='plpgsql' THEN
     IF f.prosrc !~* '\mBEGIN\M' THEN RAISE EXCEPTION 'SECTOR_RPC_BODY_MISMATCH: %',f.proname; END IF;
     body:=regexp_replace(f.prosrc,'\mBEGIN\M',E'BEGIN\n PERFORM private.assert_sector_global_read();','i');
   ELSIF f.lanname='sql' AND f.result='jsonb' THEN
     body:=E'BEGIN\n PERFORM private.assert_sector_global_read();\n RETURN ('||regexp_replace(f.prosrc,';\s*$','')||E');\nEND;';
   ELSIF f.lanname='sql' AND f.proname='get_authorized_tracking_group_snapshots' THEN
     body:=E'BEGIN\n PERFORM private.assert_sector_global_read();\n RETURN QUERY '||regexp_replace(f.prosrc,';\s*$','')||E';\nEND;';
   ELSE RAISE EXCEPTION 'SECTOR_RPC_SIGNATURE_MISMATCH: %',f.proname;
   END IF;
   definition:=replace(definition,'LANGUAGE sql','LANGUAGE plpgsql');
   definition:=replace(definition,f.prosrc,body);
   EXECUTE definition;
 END LOOP;
 IF expected_count<>14 THEN RAISE EXCEPTION 'SECTOR_RPC_COVERAGE_MISMATCH: %',expected_count; END IF;
END;
$guard_rpcs$;
NOTIFY pgrst,'reload schema';
COMMIT;
