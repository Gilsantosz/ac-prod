BEGIN;
CREATE TABLE private.report_removed_profiles(
 sector_id uuid NOT NULL REFERENCES public.sectors(id),profile_id uuid NOT NULL REFERENCES public.profiles(id),
 removed_by uuid NOT NULL REFERENCES public.profiles(id),removed_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(sector_id,profile_id)
);
ALTER TABLE private.report_removed_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.report_removed_profiles FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.report_removed_profiles_v1(p_actor uuid,p_sector uuid) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM private.telegram_actor_guard(p_actor,p_sector);
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 RETURN ARRAY(SELECT profile_id FROM private.report_removed_profiles WHERE sector_id=p_sector);
END $$;

CREATE FUNCTION public.report_recipient_remove_v1(p_actor uuid,p_sector uuid,p_profile uuid DEFAULT NULL,p_contact uuid DEFAULT NULL,p_restore boolean DEFAULT false) RETURNS jsonb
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

CREATE OR REPLACE FUNCTION public.telegram_manual_report_v1(p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); result jsonb;
BEGIN
 PERFORM private.telegram_service_guard();
 IF p_date IS NULL OR s IS NULL THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 SELECT jsonb_build_object('id',r.id,'revision',r.revision,'updated_at',r.updated_at,'report',jsonb_build_object(
  'date',r.productive_date,'shift',r.body->>'shift','supervisors',r.body->'supervisors','evidencePattern',r.body->>'evidencePattern','atrLots',r.body->>'atrLots',
  'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('key',x->'key','label',x->'label','section',x->'section','kind',x->'kind','unit',x->'unit','cell_id',x->'cell_id','cellAliases',x->'cellAliases','values',x->'values','total',x->'total')) FROM jsonb_array_elements(r.body->'rows') x),'[]'),
  'absences',coalesce((SELECT jsonb_agg(jsonb_build_object('cell_name',cell_name,'shift',shift,'type',type,'count',n)) FROM (SELECT x->>'cell_name' cell_name,x->>'shift' shift,x->>'type' type,count(*) n FROM jsonb_array_elements(r.body->'absences') x GROUP BY 1,2,3) a),'[]')))
 INTO result FROM private.manual_daily_reports r WHERE r.sector_id=s AND r.productive_date=p_date;
 RETURN result;
END $$;

CREATE FUNCTION public.report_message_recipient_cells_v1(p_actor uuid,p_sector uuid,p_profile uuid DEFAULT NULL,p_contact uuid DEFAULT NULL) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE cells text[];
BEGIN
 PERFORM private.telegram_actor_guard(p_actor,p_sector);
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector OR num_nonnulls(p_profile,p_contact)<>1 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
 cells:=CASE WHEN p_contact IS NOT NULL THEN private.report_contact_cells(p_contact,p_sector) ELSE private.report_recipient_cells(p_profile,p_sector) END;
 IF cardinality(cells)=0 OR NOT private.telegram_cells_allowed(p_actor,cells) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
 RETURN cells;
END $$;

DO $patch$
DECLARE definition text;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.report_recipient_cells(uuid,uuid,text[])'::regprocedure)<>'d1f134efd8026e4129ff5dd25c5341c0' THEN RAISE EXCEPTION 'REPORT_RECIPIENT_SOURCE_DRIFT'; END IF;
 SELECT pg_get_functiondef('private.report_recipient_cells(uuid,uuid,text[])'::regprocedure) INTO definition;
 definition:=replace(definition,'WHERE sc.sector_id=p_sector AND c.active AND','WHERE sc.sector_id=p_sector AND c.active AND NOT EXISTS(SELECT 1 FROM private.report_removed_profiles r WHERE r.sector_id=p_sector AND r.profile_id=p_profile) AND');
 EXECUTE definition;
 IF (SELECT prosrc NOT LIKE '%private.report_removed_profiles%' FROM pg_proc WHERE oid='private.report_recipient_cells(uuid,uuid,text[])'::regprocedure) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_PATCH_TARGET'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.report_external_phone_guard()'::regprocedure)<>'ef98427c006c4a5f3ecc7494d7b0b0ad' THEN RAISE EXCEPTION 'REPORT_PHONE_GUARD_SOURCE_DRIFT'; END IF;
 SELECT pg_get_functiondef('private.report_external_phone_guard()'::regprocedure) INTO definition;
 definition:=regexp_replace(definition,E'  -- Pause while OLD[^\n]*\n  UPDATE public.report_schedules s SET enabled=false,paused_reason=''REPORT_CONTACT_CHANGED''\n   WHERE[^;]*;\n','');
 EXECUTE definition;
 IF (SELECT prosrc LIKE '%SET enabled=false%' FROM pg_proc WHERE oid='private.report_external_phone_guard()'::regprocedure) THEN RAISE EXCEPTION 'REPORT_PHONE_PATCH_TARGET'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.telegram_secret(text,uuid,uuid,boolean)'::regprocedure)<>'7d1a7811b654a2d4d8d55e59ad44e6a9' THEN RAISE EXCEPTION 'REPORT_BOT_SOURCE_DRIFT'; END IF;
 SELECT pg_get_functiondef('private.telegram_secret(text,uuid,uuid,boolean)'::regprocedure) INTO definition;
 definition:=replace(definition,'   UPDATE public.report_schedules SET enabled=false,paused_reason=''TELEGRAM_TOKEN_CHANGED'' WHERE channel=''telegram'';','   -- Destination verification blocks delivery while automation intent is preserved.');
 EXECUTE definition;
 IF (SELECT prosrc LIKE '%SET enabled=false%' FROM pg_proc WHERE oid='private.telegram_secret(text,uuid,uuid,boolean)'::regprocedure) THEN RAISE EXCEPTION 'REPORT_BOT_PATCH_TARGET'; END IF;
END $patch$;

REVOKE ALL ON FUNCTION public.report_removed_profiles_v1(uuid,uuid),public.report_recipient_remove_v1(uuid,uuid,uuid,uuid,boolean),public.telegram_manual_report_v1(date),public.report_message_recipient_cells_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.report_removed_profiles_v1(uuid,uuid),public.report_recipient_remove_v1(uuid,uuid,uuid,uuid,boolean),public.telegram_manual_report_v1(date),public.report_message_recipient_cells_v1(uuid,uuid,uuid,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
