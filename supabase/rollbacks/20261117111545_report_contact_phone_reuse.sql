-- Restaura exatamente as definições anteriores. Contatos reativados permanecem como estão.
BEGIN;
CREATE OR REPLACE FUNCTION public.report_external_contact_v1(p_actor uuid,p_sector uuid,p_name text,p_phone text,p_email text,p_cells text[],p_enabled boolean,p_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result public.report_contacts; actor public.profiles; headers text; BEGIN
 PERFORM private.telegram_actor_guard(p_actor,p_sector);
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 SELECT * INTO actor FROM public.profiles WHERE id=p_actor;
 IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 IF p_phone IS NULL OR p_phone !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'REPORT_PHONE_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('report-phone:'||p_phone,0));
 IF p_email IS NOT NULL AND p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN RAISE EXCEPTION 'REPORT_EMAIL_INVALID'; END IF;
 IF coalesce(cardinality(p_cells),0)=0 OR EXISTS(SELECT 1 FROM unnest(p_cells) x WHERE NOT EXISTS(SELECT 1 FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=p_sector AND c.active AND c.name=x))
 OR actor.role<>'admin' AND (
   coalesce(cardinality(actor.managed_cells),0)>0 AND NOT p_cells<@actor.managed_cells
   OR coalesce(cardinality(actor.managed_cells),0)=0 AND nullif(btrim(actor.cell),'') IS NOT NULL AND NOT p_cells<@ARRAY[actor.cell]
   OR actor.role='operator' AND coalesce(cardinality(actor.managed_cells),0)=0 AND nullif(btrim(actor.cell),'') IS NULL)
 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
 IF EXISTS(SELECT 1 FROM public.profiles p WHERE p.report_phone=p_phone AND (p.role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles sp WHERE sp.profile_id=p.id AND sp.sector_id=p_sector)))
 OR EXISTS(SELECT 1 FROM public.report_contacts c WHERE c.sector_id=p_sector AND c.report_phone=p_phone AND c.id IS DISTINCT FROM p_id) THEN RAISE EXCEPTION 'REPORT_PHONE_ALREADY_REGISTERED'; END IF;
 IF p_id IS NOT NULL THEN
  SELECT * INTO result FROM public.report_contacts WHERE id=p_id AND sector_id=p_sector FOR UPDATE;
  IF result.id IS NULL THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
  UPDATE public.report_contacts SET name=btrim(p_name),report_phone=p_phone,report_email=p_email,managed_cells=ARRAY(SELECT DISTINCT unnest(p_cells)),report_delivery_enabled=p_enabled,updated_at=now() WHERE id=p_id RETURNING * INTO result;
 ELSE INSERT INTO public.report_contacts(sector_id,name,report_phone,report_email,managed_cells,report_delivery_enabled,created_by)
 VALUES(p_sector,btrim(p_name),p_phone,p_email,ARRAY(SELECT DISTINCT unnest(p_cells)),p_enabled,p_actor) RETURNING * INTO result;
 END IF;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success) VALUES(p_actor,'reports.external_contact_saved','report_contacts',result.id::text,jsonb_build_object('sector_id',p_sector),true);
 RETURN to_jsonb(result);
END $$;
CREATE OR REPLACE FUNCTION public.report_recipient_remove_v1(p_actor uuid,p_sector uuid,p_profile uuid DEFAULT NULL,p_contact uuid DEFAULT NULL,p_restore boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor public.profiles; target_cells text[]; found_id uuid; removed boolean;
BEGIN
 PERFORM private.telegram_actor_guard(p_actor,p_sector);
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector OR num_nonnulls(p_profile,p_contact)<>1 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
 SELECT * INTO actor FROM public.profiles WHERE id=p_actor;
 PERFORM pg_advisory_xact_lock(hashtextextended('report-recipient:'||p_sector||':'||coalesce(p_profile,p_contact),0));
 IF p_contact IS NOT NULL THEN
  SELECT id,managed_cells,NOT active INTO found_id,target_cells,removed FROM public.report_contacts WHERE id=p_contact AND sector_id=p_sector FOR UPDATE;
 ELSE
  SELECT p.id,CASE WHEN p.role='admin' OR cardinality(p.managed_cells)=0 AND nullif(btrim(p.cell),'') IS NULL AND p.role<>'operator'
    THEN ARRAY(SELECT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=p_sector AND c.active)
    ELSE coalesce(nullif(p.managed_cells,'{}'),ARRAY[p.cell]) END,EXISTS(SELECT 1 FROM private.report_removed_profiles r WHERE r.sector_id=p_sector AND r.profile_id=p.id)
   INTO found_id,target_cells,removed FROM public.profiles p WHERE p.id=p_profile AND (p.role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles sp WHERE sp.sector_id=p_sector AND sp.profile_id=p.id)) FOR UPDATE;
 END IF;
 IF found_id IS NULL OR NOT private.telegram_cells_allowed(p_actor,target_cells) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
 IF p_restore IS DISTINCT FROM removed THEN RETURN jsonb_build_object('success',true,'unchanged',true,'id',found_id); END IF;
 IF p_restore THEN
  IF p_contact IS NOT NULL THEN UPDATE public.report_contacts SET active=true,report_delivery_enabled=false,updated_at=now() WHERE id=p_contact;
  ELSE DELETE FROM private.report_removed_profiles WHERE sector_id=p_sector AND profile_id=p_profile; END IF;
 ELSE
  DELETE FROM public.email_recipient_group_members m USING private.ws_ownership w
   WHERE w.relation_name='email_recipient_groups' AND w.resource_id=m.group_id::text AND w.sector_id=p_sector
    AND (m.profile_id=p_profile OR m.contact_id=p_contact);
  -- Remove direct selections when an alternative remains. A last recipient is
  -- retained as a blocked reference so existing target constraints stay valid.
  UPDATE public.report_schedules s SET recipient_profile_ids=array_remove(s.recipient_profile_ids,p_profile),recipient_contact_ids=array_remove(s.recipient_contact_ids,p_contact),updated_by=p_actor
   WHERE EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='report_schedules' AND w.resource_id=s.id::text AND w.sector_id=p_sector)
    AND (p_profile=ANY(s.recipient_profile_ids) OR p_contact=ANY(s.recipient_contact_ids))
    AND (cardinality(array_remove(s.recipient_profile_ids,p_profile))>0 OR cardinality(array_remove(s.recipient_contact_ids,p_contact))>0
      OR EXISTS(SELECT 1 FROM public.email_recipient_group_members m WHERE m.group_id=ANY(s.recipient_group_ids)));
  UPDATE public.telegram_destinations d SET active=false,verified_at=NULL,tested_at=NULL,link_verified_at=NULL,token_version=NULL
   WHERE (d.profile_id=p_profile OR d.contact_id=p_contact) AND EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='telegram_destinations' AND w.resource_id=d.id::text AND w.sector_id=p_sector);
  UPDATE private.telegram_report_links SET expires_at=least(expires_at,now()) WHERE sector_id=p_sector AND (profile_id=p_profile OR contact_id=p_contact) AND consumed_at IS NULL;
  IF p_contact IS NOT NULL THEN UPDATE public.report_contacts SET active=false,report_delivery_enabled=false,updated_at=now() WHERE id=p_contact;
  ELSE INSERT INTO private.report_removed_profiles(sector_id,profile_id,removed_by) VALUES(p_sector,p_profile,p_actor) ON CONFLICT(sector_id,profile_id) DO NOTHING; END IF;
 END IF;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
 VALUES(p_actor,CASE WHEN p_restore THEN 'reports.recipient_restored' ELSE 'reports.recipient_removed' END,CASE WHEN p_contact IS NULL THEN 'profiles' ELSE 'report_contacts' END,found_id::text,jsonb_build_object('sector_id',p_sector),true);
 RETURN jsonb_build_object('success',true,'restored',p_restore,'id',found_id);
END $$;
REVOKE ALL ON FUNCTION public.report_external_contact_v1(uuid,uuid,text,text,text,text[],boolean,uuid),public.report_recipient_remove_v1(uuid,uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.report_external_contact_v1(uuid,uuid,text,text,text,text[],boolean,uuid),public.report_recipient_remove_v1(uuid,uuid,uuid,uuid,boolean) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
