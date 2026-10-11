-- Authenticated identity is verified by admin-users. Only that service can call
-- this operation; phone and profile edits share one transaction and all guards.
CREATE FUNCTION public.admin_edit_profile_contact_v1(p_actor uuid,p_sector uuid,p_target uuid,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE target public.profiles; candidate public.profiles; BEGIN
 PERFORM private.telegram_actor_guard(p_actor,p_sector,true);
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'PROFILE_FIELDS_INVALID'; END IF;
 IF NOT p_payload ? 'report_phone' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) k WHERE k<>ALL(ARRAY['name','role','cell','managed_cells','access_scope','permissions','report_phone','report_email','report_delivery_enabled','receives_daily_report'])) THEN RAISE EXCEPTION 'PROFILE_FIELDS_INVALID'; END IF;
 SELECT * INTO target FROM public.profiles WHERE id=p_target FOR UPDATE;
 IF target.id IS NULL OR NOT(target.role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles sp WHERE sp.profile_id=p_target AND sp.sector_id=p_sector)) THEN RAISE EXCEPTION 'PROFILE_NOT_IN_SELECTED_SECTOR'; END IF;
 SELECT * INTO candidate FROM jsonb_populate_record(target,p_payload);
 IF candidate.name IS NULL OR length(btrim(candidate.name)) NOT BETWEEN 1 AND 120 OR candidate.role IS NULL OR candidate.role NOT IN('operator','viewer','supervisor','quality_manager','manager','admin') THEN RAISE EXCEPTION 'PROFILE_FIELDS_INVALID'; END IF;
 IF p_actor=p_target AND candidate.role IS DISTINCT FROM target.role THEN RAISE EXCEPTION 'SELF_ROLE_CHANGE_DENIED'; END IF;
 IF candidate.report_phone IS NOT NULL AND candidate.report_phone !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'REPORT_PHONE_INVALID'; END IF;
 IF candidate.report_email IS NOT NULL AND candidate.report_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RAISE EXCEPTION 'REPORT_EMAIL_INVALID'; END IF;
 IF candidate.permissions IS NOT NULL AND jsonb_typeof(candidate.permissions)<>'object' OR candidate.access_scope IS NOT NULL AND jsonb_typeof(candidate.access_scope)<>'object' OR candidate.access_scope ? 'cells' AND jsonb_typeof(candidate.access_scope->'cells')<>'array' THEN RAISE EXCEPTION 'PROFILE_FIELDS_INVALID'; END IF;
 IF candidate.role='operator' AND coalesce(cardinality(candidate.managed_cells),0)=0 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
 IF candidate.role<>'admin' AND EXISTS(
  SELECT 1 FROM (SELECT unnest(candidate.managed_cells) name UNION SELECT jsonb_array_elements_text(coalesce(candidate.access_scope->'cells','[]'::jsonb)) UNION SELECT candidate.cell WHERE nullif(btrim(candidate.cell),'') IS NOT NULL) requested
  WHERE NOT EXISTS(SELECT 1 FROM (SELECT unnest(target.managed_cells) name UNION SELECT jsonb_array_elements_text(coalesce(target.access_scope->'cells','[]'::jsonb)) UNION SELECT target.cell WHERE nullif(btrim(target.cell),'') IS NOT NULL) existing WHERE existing.name=requested.name)
  AND NOT EXISTS(SELECT 1 FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id JOIN public.sector_profiles sp ON sp.sector_id=sc.sector_id AND sp.profile_id=p_target WHERE c.name=requested.name AND c.active)
 ) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
 UPDATE public.profiles SET name=btrim(candidate.name),role=candidate.role,cell=candidate.cell,managed_cells=candidate.managed_cells,access_scope=candidate.access_scope,permissions=candidate.permissions,report_phone=candidate.report_phone,report_email=candidate.report_email,report_delivery_enabled=candidate.report_delivery_enabled,receives_daily_report=candidate.receives_daily_report WHERE id=p_target RETURNING * INTO candidate;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success) VALUES(p_actor,'users.profile_contact_updated','profiles',p_target::text,jsonb_build_object('sector_id',p_sector,'phone_changed',target.report_phone IS DISTINCT FROM candidate.report_phone),true);
 RETURN to_jsonb(candidate);
END $$;
REVOKE ALL ON FUNCTION public.admin_edit_profile_contact_v1(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_edit_profile_contact_v1(uuid,uuid,uuid,jsonb) TO service_role;
