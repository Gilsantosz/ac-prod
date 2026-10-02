-- Additive API: uses existing public.sector_profiles. Does not grant access on install.
-- The active-sector data boundary is a separate rollout; this file does not claim to enable it.
CREATE OR REPLACE FUNCTION private.get_profile_sector_access_v1(p_profile_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $fn$
DECLARE v_ids uuid[]; v_revision text; v_role text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE
  ) THEN RAISE EXCEPTION 'ACTIVE_PROFILE_REQUIRED' USING errcode='42501'; END IF;
  IF p_profile_id IS NULL OR (p_profile_id<>auth.uid() AND NOT private.sector_is_admin()) THEN
    RAISE EXCEPTION 'SECTOR_ADMIN_REQUIRED' USING errcode='42501';
  END IF;
  SELECT role INTO v_role FROM public.profiles WHERE id=p_profile_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROFILE_NOT_FOUND' USING errcode='P0002'; END IF;
  SELECT coalesce(array_agg(sector_id ORDER BY sector_id),'{}'::uuid[]) INTO v_ids
  FROM public.sector_profiles WHERE profile_id=p_profile_id;
  -- Conservative optimistic revision: an edit in Setores invalidates a previously opened account editor.
  SELECT md5(jsonb_build_object('profile_id',p_profile_id,'ids',v_ids,'sectors',
    coalesce(jsonb_agg(jsonb_build_array(s.id,s.updated_at,s.active) ORDER BY s.id),'[]'::jsonb))::text)
  INTO v_revision FROM public.sectors s;
  RETURN jsonb_build_object('profile_id',p_profile_id,'sector_ids',v_ids,
    'revision',v_revision,'global_admin',v_role='admin');
END; $fn$;

CREATE OR REPLACE FUNCTION private.set_profile_sector_access_v1(
  p_profile_id uuid, p_sector_ids uuid[], p_expected_revision text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog' SET lock_timeout TO '3s'
AS $fn$
DECLARE v_before jsonb; v_result jsonb; v_ids uuid[]; v_old_ids uuid[];
BEGIN
  IF auth.uid() IS NULL OR NOT private.sector_is_admin() THEN
    RAISE EXCEPTION 'SECTOR_ADMIN_REQUIRED' USING errcode='42501';
  END IF;
  IF p_profile_id IS NULL OR p_sector_ids IS NULL OR array_position(p_sector_ids,NULL) IS NOT NULL
     OR cardinality(p_sector_ids)>200 THEN
    RAISE EXCEPTION 'SECTOR_INVALID_LINK' USING errcode='22023';
  END IF;
  IF nullif(btrim(p_expected_revision),'') IS NULL THEN
    RAISE EXCEPTION 'SECTOR_EDIT_CONFLICT' USING errcode='40001';
  END IF;
  SELECT coalesce(array_agg(DISTINCT x ORDER BY x),'{}'::uuid[]) INTO v_ids FROM unnest(p_sector_ids) x;
  -- Serialize with existing save_sector_v1, which locks its sector row before changing links.
  -- Lock sectors in deterministic order BEFORE touching membership rows. No production tables are locked.
  PERFORM s.id FROM public.sectors s ORDER BY s.id FOR UPDATE;
  v_before:=private.get_profile_sector_access_v1(p_profile_id);
  IF v_before->>'revision' IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'SECTOR_EDIT_CONFLICT' USING errcode='40001';
  END IF;
  SELECT coalesce(array_agg(value::uuid ORDER BY value::uuid),'{}'::uuid[]) INTO v_old_ids
  FROM jsonb_array_elements_text(v_before->'sector_ids');
  IF EXISTS (SELECT 1 FROM unnest(v_ids) x WHERE NOT EXISTS (
    SELECT 1 FROM public.sectors s WHERE s.id=x AND (s.active OR x=ANY(v_old_ids))
  )) THEN RAISE EXCEPTION 'SECTOR_INVALID_LINK' USING errcode='22023'; END IF;
  IF v_ids=v_old_ids THEN RETURN v_before; END IF;
  DELETE FROM public.sector_profiles sp WHERE sp.profile_id=p_profile_id AND NOT sp.sector_id=ANY(v_ids);
  INSERT INTO public.sector_profiles(sector_id,profile_id)
    SELECT unnest(v_ids),p_profile_id ON CONFLICT DO NOTHING;
  -- Existing sector forms already compare this timestamp; prevent stale forms overwriting the new grant.
  UPDATE public.sectors s SET updated_at=greatest(clock_timestamp(),s.updated_at+interval '1 microsecond')
  WHERE (s.id=ANY(v_ids)) IS DISTINCT FROM (s.id=ANY(v_old_ids));
  INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,old_value,new_value,metadata,success)
  VALUES(auth.uid(),'profile_sector_access_changed','sector_profiles',p_profile_id::text,
    jsonb_build_object('sector_ids',v_old_ids),jsonb_build_object('sector_ids',v_ids),
    jsonb_build_object('source','account_sector_editor_v1'),true);
  v_result:=private.get_profile_sector_access_v1(p_profile_id);
  RETURN v_result;
END; $fn$;

CREATE OR REPLACE FUNCTION private.get_active_sector_context_v1(p_sector_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $fn$
DECLARE v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE
  ) THEN RAISE EXCEPTION 'ACTIVE_PROFILE_REQUIRED' USING errcode='42501'; END IF;
  IF p_sector_id IS NULL OR NOT private.sector_can_read(p_sector_id) THEN
    RAISE EXCEPTION 'SECTOR_ACCESS_DENIED' USING errcode='42501';
  END IF;
  SELECT jsonb_build_object('id',s.id,'name',s.name,'active',s.active,'updated_at',s.updated_at,
    'cells',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.name) ORDER BY c.name,c.id)
      FROM public.sector_cells sc JOIN public.cells c ON c.id=sc.cell_id AND c.active IS TRUE
      WHERE sc.sector_id=s.id),'[]'::jsonb),
    'operator_ids',coalesce((SELECT jsonb_agg(o.id ORDER BY o.id)
      FROM public.sector_operators so JOIN public.operators o ON o.id=so.operator_id AND o.active IS TRUE
      WHERE so.sector_id=s.id),'[]'::jsonb)) INTO v_result
  FROM public.sectors s WHERE s.id=p_sector_id AND s.active IS TRUE;
  IF v_result IS NULL THEN RAISE EXCEPTION 'SECTOR_ACCESS_DENIED' USING errcode='42501'; END IF;
  RETURN v_result;
END; $fn$;

CREATE OR REPLACE FUNCTION public.get_profile_sector_access_v1(p_profile_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'pg_catalog'
AS $fn$ SELECT private.get_profile_sector_access_v1(p_profile_id); $fn$;
CREATE OR REPLACE FUNCTION public.set_profile_sector_access_v1(p_profile_id uuid,p_sector_ids uuid[],p_expected_revision text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'pg_catalog'
AS $fn$ SELECT private.set_profile_sector_access_v1(p_profile_id,p_sector_ids,p_expected_revision); $fn$;
CREATE OR REPLACE FUNCTION public.get_active_sector_context_v1(p_sector_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'pg_catalog'
AS $fn$ SELECT private.get_active_sector_context_v1(p_sector_id); $fn$;

REVOKE ALL ON FUNCTION private.get_profile_sector_access_v1(uuid),
  private.set_profile_sector_access_v1(uuid,uuid[],text),private.get_active_sector_context_v1(uuid),
  public.get_profile_sector_access_v1(uuid),public.set_profile_sector_access_v1(uuid,uuid[],text),
  public.get_active_sector_context_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.get_profile_sector_access_v1(uuid),
  private.set_profile_sector_access_v1(uuid,uuid[],text),private.get_active_sector_context_v1(uuid),
  public.get_profile_sector_access_v1(uuid),public.set_profile_sector_access_v1(uuid,uuid[],text),
  public.get_active_sector_context_v1(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
