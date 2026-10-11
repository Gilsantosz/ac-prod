-- Distribution contacts are separate from Auth accounts. No login or page access
-- is created. Sector and allowed cells are explicit; transport uses the existing bot.
CREATE TABLE public.report_contacts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 report_phone text NOT NULL CHECK(report_phone ~ '^\+[1-9][0-9]{7,14}$'),
 report_email text CHECK(report_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
 managed_cells text[] NOT NULL CHECK(cardinality(managed_cells)>0),
 report_delivery_enabled boolean NOT NULL DEFAULT false, active boolean NOT NULL DEFAULT true,
 created_by uuid NOT NULL REFERENCES public.profiles(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(sector_id,report_phone)
);
ALTER TABLE public.report_contacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.report_contacts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.report_contacts TO authenticated;
GRANT ALL ON public.report_contacts TO service_role;
CREATE POLICY report_contacts_read ON public.report_contacts FOR SELECT TO authenticated
 USING((public.get_my_role() IN('admin','manager') OR public.has_permission('send_reports') OR public.has_permission('schedule_reports') OR public.has_permission('manage_report_recipients'))
 AND private.ws_matches_in_sector(private.ws_requested_sector(),'report_contacts',to_jsonb(report_contacts)));
INSERT INTO private.ws_relations(relation_name,kind) VALUES('report_contacts','r');
CREATE TRIGGER ws_sector_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.report_contacts FOR EACH ROW EXECUTE FUNCTION private.ws_guard_write();
CREATE VIEW sector_workspace.report_contacts WITH(security_invoker=true) AS SELECT * FROM public.report_contacts WHERE private.ws_matches('report_contacts',to_jsonb(report_contacts));
GRANT SELECT ON sector_workspace.report_contacts TO service_role,authenticated;

ALTER TABLE public.email_recipient_group_members ADD COLUMN contact_id uuid REFERENCES public.report_contacts(id) ON DELETE RESTRICT;
ALTER TABLE public.email_recipient_group_members DROP CONSTRAINT chk_group_member_type;
ALTER TABLE public.email_recipient_group_members ADD CONSTRAINT chk_group_member_type CHECK(num_nonnulls(profile_id,external_email,contact_id)=1);
CREATE UNIQUE INDEX report_group_contact_unique ON public.email_recipient_group_members(group_id,contact_id) WHERE contact_id IS NOT NULL;
INSERT INTO private.ws_edges(relation_name,column_name,parent_relation) VALUES('email_recipient_group_members','contact_id','report_contacts');
ALTER TABLE public.report_schedules ADD COLUMN recipient_contact_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE public.telegram_destinations ADD COLUMN contact_id uuid REFERENCES public.report_contacts(id) ON DELETE RESTRICT;
ALTER TABLE public.telegram_destinations ADD CONSTRAINT telegram_contact_identity CHECK(num_nonnulls(profile_id,contact_id)<=1);
INSERT INTO private.ws_edges(relation_name,column_name,parent_relation) VALUES('telegram_destinations','contact_id','report_contacts');
ALTER TABLE public.report_deliveries ADD COLUMN contact_id uuid REFERENCES public.report_contacts(id) ON DELETE RESTRICT;
ALTER TABLE private.telegram_report_links ALTER COLUMN profile_id DROP NOT NULL;
ALTER TABLE private.telegram_report_links ADD COLUMN contact_id uuid REFERENCES public.report_contacts(id) ON DELETE RESTRICT;
ALTER TABLE private.telegram_report_links ADD CONSTRAINT telegram_link_identity CHECK(num_nonnulls(profile_id,contact_id)=1);

CREATE FUNCTION private.report_contact_cells(p_contact uuid,p_sector uuid,p_cells text[] DEFAULT '{}') RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT ARRAY(SELECT c.name FROM public.report_contacts r JOIN public.sector_cells sc ON sc.sector_id=r.sector_id
 JOIN public.cells c ON c.id=sc.cell_id AND c.active WHERE r.id=p_contact AND r.sector_id=p_sector AND r.active AND r.report_delivery_enabled
 AND c.name=ANY(r.managed_cells) AND (coalesce(cardinality(p_cells),0)=0 OR c.name=ANY(p_cells)) ORDER BY c.name)
$$;
CREATE FUNCTION private.report_contact_ids(p_schedule public.report_schedules) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT unnest(p_schedule.recipient_contact_ids) UNION
 SELECT m.contact_id FROM public.email_recipient_group_members m JOIN public.email_recipient_groups g ON g.id=m.group_id AND g.active
 WHERE g.id=ANY(p_schedule.recipient_group_ids) AND m.contact_id IS NOT NULL AND EXISTS(SELECT 1 FROM private.ws_ownership w
 WHERE w.relation_name='email_recipient_groups' AND w.resource_id=g.id::text AND w.sector_id=private.ws_requested_sector())
$$;
REVOKE ALL ON FUNCTION private.report_contact_cells(uuid,uuid,text[]),private.report_contact_ids(public.report_schedules) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.report_external_contact_v1(p_actor uuid,p_sector uuid,p_name text,p_phone text,p_email text,p_cells text[],p_enabled boolean,p_id uuid DEFAULT NULL) RETURNS jsonb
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
 OR actor.role<>'admin' AND coalesce(cardinality(actor.managed_cells),0)>0 AND NOT p_cells<@actor.managed_cells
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

CREATE FUNCTION private.report_external_phone_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.report_phone IS DISTINCT FROM OLD.report_phone OR NEW.report_delivery_enabled IS NOT TRUE THEN
  -- Pause while OLD still has its authorized cells and enabled contact state.
  UPDATE public.report_schedules s SET enabled=false,paused_reason='REPORT_CONTACT_CHANGED'
   WHERE s.enabled IS TRUE AND (NEW.id=ANY(s.recipient_contact_ids) OR EXISTS(SELECT 1 FROM public.email_recipient_group_members m WHERE m.contact_id=NEW.id AND m.group_id=ANY(s.recipient_group_ids)));
  UPDATE public.telegram_destinations SET active=false,link_verified_at=CASE WHEN NEW.report_phone IS DISTINCT FROM OLD.report_phone THEN NULL ELSE link_verified_at END,
   verified_at=CASE WHEN NEW.report_phone IS DISTINCT FROM OLD.report_phone THEN NULL ELSE verified_at END,tested_at=CASE WHEN NEW.report_phone IS DISTINCT FROM OLD.report_phone THEN NULL ELSE tested_at END WHERE contact_id=NEW.id;
  IF NEW.report_phone IS DISTINCT FROM OLD.report_phone THEN DELETE FROM private.telegram_report_links WHERE contact_id=NEW.id AND consumed_at IS NULL; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER report_external_phone_guard BEFORE UPDATE ON public.report_contacts FOR EACH ROW EXECUTE FUNCTION private.report_external_phone_guard();

CREATE FUNCTION private.report_profile_external_phone_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.report_phone IS NULL OR TG_OP='UPDATE' AND NEW.report_phone IS NOT DISTINCT FROM OLD.report_phone THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('report-phone:'||NEW.report_phone,0));
 IF EXISTS(SELECT 1 FROM public.report_contacts WHERE report_phone=NEW.report_phone AND active) THEN RAISE EXCEPTION 'REPORT_PHONE_ALREADY_REGISTERED'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.report_profile_external_phone_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER report_profile_external_phone_guard BEFORE INSERT OR UPDATE OF report_phone ON public.profiles FOR EACH ROW EXECUTE FUNCTION private.report_profile_external_phone_guard();

CREATE FUNCTION public.telegram_contact_link_create_v1(p_actor uuid,p_contact uuid,p_sector uuid,p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE config private.telegram_report_config; BEGIN
 PERFORM private.telegram_actor_guard(p_actor,p_sector);
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector OR NOT EXISTS(SELECT 1 FROM public.report_contacts WHERE id=p_contact AND sector_id=p_sector AND active AND report_delivery_enabled) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
 SELECT * INTO config FROM private.telegram_report_config;
 IF config.bot_username IS NULL OR config.webhook_ready_at IS NULL OR config.webhook_token_version IS DISTINCT FROM config.token_version THEN RAISE EXCEPTION 'TELEGRAM_TOKEN_NOT_CONFIGURED'; END IF;
 IF p_hash !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'TELEGRAM_LINK_INVALID'; END IF;
 DELETE FROM private.telegram_report_links WHERE contact_id=p_contact AND consumed_at IS NULL;
 INSERT INTO private.telegram_report_links(token_hash,contact_id,sector_id,token_version) VALUES(p_hash,p_contact,p_sector,config.token_version);
 RETURN jsonb_build_object('botUsername',config.bot_username,'expiresAt',now()+interval '24 hours');
END $$;

CREATE OR REPLACE FUNCTION public.save_report_distribution_group_v1(p_actor uuid,p_sector uuid,p_name text,p_description text,p_members jsonb,p_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE member jsonb; result public.email_recipient_groups; BEGIN
 PERFORM private.telegram_actor_guard(p_actor,p_sector);
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector OR length(btrim(p_name)) NOT BETWEEN 1 AND 120 OR jsonb_typeof(p_members) IS DISTINCT FROM 'array' OR jsonb_array_length(p_members)=0 THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 IF jsonb_array_length(p_members)>50 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_LIMIT'; END IF;
 IF p_id IS NOT NULL THEN
  SELECT * INTO result FROM sector_workspace.email_recipient_groups WHERE id=p_id FOR UPDATE;
  IF result.id IS NULL THEN RAISE EXCEPTION 'REPORT_GROUP_SECTOR_MISMATCH'; END IF;
  UPDATE public.email_recipient_groups SET name=btrim(p_name),description=left(p_description,2000),updated_at=now() WHERE id=p_id RETURNING * INTO result;
 ELSE INSERT INTO public.email_recipient_groups(name,description,created_by) VALUES(btrim(p_name),left(p_description,2000),p_actor) RETURNING * INTO result;
 END IF;
 DELETE FROM public.email_recipient_group_members WHERE group_id=result.id;
 FOR member IN SELECT DISTINCT value FROM jsonb_array_elements(p_members) LOOP
  IF num_nonnulls(nullif(member->>'profile_id',''),nullif(member->>'contact_id',''))<>1 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
  IF nullif(member->>'contact_id','') IS NOT NULL THEN
   IF NOT EXISTS(SELECT 1 FROM public.report_contacts c WHERE c.id=(member->>'contact_id')::uuid AND c.sector_id=p_sector AND c.active) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
   INSERT INTO public.email_recipient_group_members(group_id,contact_id,recipient_name_snapshot,recipient_email_snapshot)
   SELECT result.id,c.id,c.name,c.report_email FROM public.report_contacts c WHERE c.id=(member->>'contact_id')::uuid;
  ELSE
   IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=(member->>'profile_id')::uuid AND p.active AND (p.role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles sp WHERE sp.profile_id=p.id AND sp.sector_id=p_sector))) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
   INSERT INTO public.email_recipient_group_members(group_id,profile_id,recipient_name_snapshot,recipient_email_snapshot)
   SELECT result.id,p.id,p.name,coalesce(p.report_email,p.email) FROM public.profiles p WHERE p.id=(member->>'profile_id')::uuid;
  END IF;
 END LOOP;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success) VALUES(p_actor,'reports.group_saved','email_recipient_groups',result.id::text,jsonb_build_object('sector_id',p_sector,'members',jsonb_array_length(p_members)),true);
 RETURN to_jsonb(result);
END $$;

CREATE OR REPLACE FUNCTION public.report_distribution_targets_v1(p_schedule uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.report_schedules; result jsonb; BEGIN
 PERFORM private.telegram_service_guard();
 SELECT * INTO s FROM sector_workspace.report_schedules WHERE id=p_schedule;
 IF s.id IS NULL THEN RAISE EXCEPTION 'REPORT_SCHEDULE_NOT_FOUND'; END IF;
 SELECT coalesce(jsonb_agg(t ORDER BY coalesce(t->>'profile_id',t->>'contact_id')),'[]') INTO result FROM (
 SELECT jsonb_build_object('profile_id',p.id,'name',p.name,'email',coalesce(nullif(p.report_email,''),p.email),
 'cells',private.report_recipient_cells(p.id,private.ws_requested_sector(),s.cell_filter),'destination_id',d.id) t
 FROM private.report_recipient_ids(s) ids(id) JOIN public.profiles p ON p.id=ids.id
 LEFT JOIN public.telegram_destinations d ON d.profile_id=p.id AND EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='telegram_destinations' AND w.resource_id=d.id::text AND w.sector_id=private.ws_requested_sector())
 UNION ALL
 SELECT jsonb_build_object('contact_id',c.id,'name',c.name,'email',c.report_email,'cells',private.report_contact_cells(c.id,private.ws_requested_sector(),s.cell_filter),'destination_id',d.id)
 FROM private.report_contact_ids(s) ids(id) JOIN public.report_contacts c ON c.id=ids.id AND c.sector_id=private.ws_requested_sector()
 LEFT JOIN public.telegram_destinations d ON d.contact_id=c.id AND EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='telegram_destinations' AND w.resource_id=d.id::text AND w.sector_id=private.ws_requested_sector())
 ) audience;
 -- An invalid direct ID must not silently disappear from the selected audience.
 IF EXISTS(SELECT 1 FROM unnest(s.recipient_contact_ids) x WHERE NOT EXISTS(SELECT 1 FROM public.report_contacts c WHERE c.id=x AND c.sector_id=private.ws_requested_sector() AND c.active)) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION private.telegram_recipient_delivery_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE run public.report_schedule_runs; dest public.telegram_destinations; s public.report_schedules; cells text[]; BEGIN
 IF NEW.channel<>'telegram' OR NEW.telegram_parts IS NOT DISTINCT FROM OLD.telegram_parts OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.telegram_parts) p WHERE p->>'state'='inflight') THEN RETURN NEW; END IF;
 SELECT * INTO dest FROM public.telegram_destinations WHERE id=(NEW.destination_snapshot->>'id')::uuid;
 IF dest.profile_id IS NULL AND dest.contact_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO run FROM public.report_schedule_runs WHERE id=NEW.run_id;
 SELECT * INTO s FROM sector_workspace.report_schedules WHERE id=run.schedule_id;
 IF s.id IS NULL OR dest.link_verified_at IS NULL THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
 IF dest.contact_id IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM private.report_contact_ids(s) i WHERE i=dest.contact_id) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
  cells:=private.report_contact_cells(dest.contact_id,private.ws_requested_sector(),s.cell_filter);
 ELSE
  IF NOT EXISTS(SELECT 1 FROM private.report_recipient_ids(s) i WHERE i=dest.profile_id) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
  cells:=private.report_recipient_cells(dest.profile_id,private.ws_requested_sector(),s.cell_filter);
 END IF;
 IF cardinality(cells)=0 OR NOT ARRAY(SELECT jsonb_array_elements_text(run.report_snapshot->'filters'->'cells'))<@cells THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
 RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.report_external_contact_v1(uuid,uuid,text,text,text,text[],boolean,uuid),public.telegram_contact_link_create_v1(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.report_external_contact_v1(uuid,uuid,text,text,text,text[],boolean,uuid),public.telegram_contact_link_create_v1(uuid,uuid,uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION private.telegram_schedule_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE selected uuid; dest public.telegram_destinations; recipient uuid; cells text[]; config private.telegram_report_config; count_targets int:=0; BEGIN
 IF NEW.channel<>'telegram' THEN RETURN NEW; END IF;
 selected:=coalesce((SELECT sector_id FROM private.ws_ownership WHERE relation_name='report_schedules' AND resource_id=NEW.id::text),private.ws_requested_sector());
 IF selected IS NULL THEN RAISE EXCEPTION 'WORKSPACE_CONTEXT_REQUIRED'; END IF;
 SELECT * INTO config FROM private.telegram_report_config;
 IF NEW.telegram_destination_id IS NOT NULL THEN
  IF cardinality(NEW.recipient_profile_ids)>0 OR cardinality(NEW.recipient_contact_ids)>0 OR cardinality(NEW.recipient_group_ids)>0 THEN RAISE EXCEPTION 'REPORT_TARGET_MODE_INVALID'; END IF;
  SELECT * INTO dest FROM public.telegram_destinations d WHERE id=NEW.telegram_destination_id AND EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='telegram_destinations' AND w.resource_id=d.id::text AND w.sector_id=selected);
  IF dest.id IS NULL THEN RAISE EXCEPTION 'TELEGRAM_DESTINATION_SECTOR_MISMATCH'; END IF;
  IF dest.profile_id IS NOT NULL OR dest.contact_id IS NOT NULL THEN RAISE EXCEPTION 'REPORT_PRIVATE_TARGET_REQUIRED'; END IF;
  IF NEW.enabled AND (NOT dest.active OR dest.verified_at IS NULL OR dest.tested_at IS NULL OR dest.token_version IS DISTINCT FROM config.token_version) THEN RAISE EXCEPTION 'TELEGRAM_DESTINATION_NOT_READY'; END IF;
 ELSE
  IF EXISTS(SELECT 1 FROM unnest(NEW.recipient_group_ids) g(id) WHERE NOT EXISTS(SELECT 1 FROM public.email_recipient_groups eg JOIN private.ws_ownership w ON w.relation_name='email_recipient_groups' AND w.resource_id=eg.id::text AND w.sector_id=selected WHERE eg.id=g.id AND eg.active)) THEN RAISE EXCEPTION 'REPORT_GROUP_SECTOR_MISMATCH'; END IF;
  IF EXISTS(SELECT 1 FROM public.email_recipient_group_members WHERE group_id=ANY(NEW.recipient_group_ids) AND profile_id IS NULL AND contact_id IS NULL) THEN RAISE EXCEPTION 'TELEGRAM_GROUP_PROFILE_REQUIRED'; END IF;
  FOR recipient IN SELECT private.report_recipient_ids(NEW) LOOP
   count_targets:=count_targets+1;
   cells:=private.report_recipient_cells(recipient,selected,NEW.cell_filter);
   IF cardinality(cells)=0 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
   IF NEW.enabled THEN
    SELECT * INTO dest FROM public.telegram_destinations d WHERE profile_id=recipient AND EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='telegram_destinations' AND w.resource_id=d.id::text AND w.sector_id=selected);
    IF dest.id IS NULL OR NOT dest.active OR dest.link_verified_at IS NULL OR dest.tested_at IS NULL OR dest.token_version IS DISTINCT FROM config.token_version THEN RAISE EXCEPTION 'TELEGRAM_RECIPIENT_NOT_READY'; END IF;
   END IF;
  END LOOP;
  FOR recipient IN SELECT private.report_contact_ids(NEW) LOOP
   count_targets:=count_targets+1;
   cells:=private.report_contact_cells(recipient,selected,NEW.cell_filter);
   IF cardinality(cells)=0 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
   IF NEW.enabled THEN
    SELECT * INTO dest FROM public.telegram_destinations d WHERE contact_id=recipient AND EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='telegram_destinations' AND w.resource_id=d.id::text AND w.sector_id=selected);
    IF dest.id IS NULL OR NOT dest.active OR dest.link_verified_at IS NULL OR dest.verified_at IS NULL OR dest.tested_at IS NULL OR dest.token_version IS DISTINCT FROM config.token_version THEN RAISE EXCEPTION 'TELEGRAM_RECIPIENT_NOT_READY'; END IF;
   END IF;
  END LOOP;
  IF count_targets>50 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_LIMIT'; END IF;
  IF NEW.enabled AND count_targets=0 THEN RAISE EXCEPTION 'REPORT_RECIPIENTS_EMPTY'; END IF;
 END IF;
 IF NEW.enabled AND config.capacity_confirmed_at IS NULL THEN RAISE EXCEPTION 'TELEGRAM_CAPACITY_NOT_CONFIRMED'; END IF;
 RETURN NEW;
END $function$;


CREATE OR REPLACE FUNCTION public.telegram_link_receive_v1(p_hash text, p_user text, p_chat text, p_phone text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE link private.telegram_report_links; target record; dest uuid; headers text; BEGIN
 PERFORM private.telegram_service_guard();
 IF p_user IS DISTINCT FROM p_chat OR p_user !~ '^[0-9]+$' THEN RAISE EXCEPTION 'TELEGRAM_PRIVATE_CHAT_REQUIRED'; END IF;
 IF p_phone IS NULL THEN
  SELECT * INTO link FROM private.telegram_report_links WHERE token_hash=p_hash AND consumed_at IS NULL AND expires_at>now() AND token_version=(SELECT token_version FROM private.telegram_report_config) FOR UPDATE;
 ELSE
  SELECT * INTO link FROM private.telegram_report_links WHERE telegram_user_id=p_user AND chat_id=p_chat AND consumed_at IS NULL AND expires_at>now() AND token_version=(SELECT token_version FROM private.telegram_report_config) ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
 END IF;
 IF link.token_hash IS NULL THEN RAISE EXCEPTION 'TELEGRAM_LINK_EXPIRED'; END IF;
 IF link.contact_id IS NOT NULL THEN
  SELECT id,name,report_phone INTO target FROM public.report_contacts WHERE id=link.contact_id AND sector_id=link.sector_id AND active AND report_delivery_enabled;
 ELSE
  SELECT id,name,report_phone INTO target FROM public.profiles WHERE id=link.profile_id AND active AND (role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles sp WHERE sp.profile_id=link.profile_id AND sp.sector_id=link.sector_id));
 END IF;
 IF target.id IS NULL THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
 IF p_phone IS NULL THEN
  IF link.telegram_user_id IS NOT NULL AND link.telegram_user_id<>p_user THEN RAISE EXCEPTION 'TELEGRAM_LINK_INVALID'; END IF;
  UPDATE private.telegram_report_links SET telegram_user_id=p_user,chat_id=p_chat WHERE token_hash=link.token_hash;
  RETURN jsonb_build_object('contactRequired',true);
 END IF;
 IF target.report_phone IS DISTINCT FROM p_phone THEN RAISE EXCEPTION 'REPORT_PHONE_MISMATCH'; END IF;
 headers:=current_setting('request.headers',true);
 PERFORM set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||link.sector_id)::text,true);
 SELECT d.id INTO dest FROM public.telegram_destinations d JOIN private.ws_ownership w ON w.relation_name='telegram_destinations' AND w.resource_id=d.id::text AND w.sector_id=link.sector_id WHERE (d.profile_id=link.profile_id OR d.contact_id=link.contact_id) FOR UPDATE;
 IF dest IS NULL THEN
  INSERT INTO public.telegram_destinations(name,chat_id,profile_id,contact_id,verified_at,link_verified_at,token_version,bot_username)
  VALUES(left(coalesce(target.name,'Destinatário'),120),p_chat,link.profile_id,link.contact_id,now(),now(),link.token_version,(SELECT bot_username FROM private.telegram_report_config)) RETURNING id INTO dest;
 ELSE UPDATE public.telegram_destinations SET chat_id=p_chat,verified_at=now(),link_verified_at=now(),token_version=link.token_version,tested_at=NULL,active=false WHERE id=dest;
 END IF;
 UPDATE private.telegram_report_links SET consumed_at=now() WHERE token_hash=link.token_hash;
 PERFORM set_config('request.headers',coalesce(headers,'{}'),true);
 RETURN jsonb_build_object('linked',true);
END $function$;


CREATE OR REPLACE FUNCTION public.prepare_telegram_distribution_v1(p_schedule uuid, p_actor uuid DEFAULT NULL::uuid, p_run uuid DEFAULT NULL::uuid, p_test boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE s public.report_schedules; parent public.report_schedule_runs; targets jsonb; target jsonb; child uuid; children jsonb:='[]'; BEGIN
 PERFORM private.telegram_service_guard();
 SELECT * INTO s FROM sector_workspace.report_schedules WHERE id=p_schedule AND channel='telegram';
 PERFORM private.telegram_actor_guard(coalesce(p_actor,s.created_by),private.ws_requested_sector());
 IF p_run IS NOT NULL THEN SELECT * INTO parent FROM sector_workspace.report_schedule_runs WHERE id=p_run AND schedule_id=s.id FOR UPDATE; END IF;
 IF parent.distribution_snapshot IS NOT NULL THEN RETURN to_jsonb(parent); END IF;
 targets:=public.report_distribution_targets_v1(p_schedule);
 IF jsonb_array_length(targets)=0 THEN RAISE EXCEPTION 'REPORT_RECIPIENTS_EMPTY'; END IF;
 IF jsonb_array_length(targets)>50 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_LIMIT'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(targets) t WHERE t->>'destination_id' IS NULL OR jsonb_array_length(t->'cells')=0) THEN RAISE EXCEPTION 'TELEGRAM_RECIPIENT_NOT_READY'; END IF;
 IF p_run IS NULL THEN
  INSERT INTO public.report_schedule_runs(schedule_id,channel,trigger_source,status,idempotency_key,requested_by,scheduled_for)
  VALUES(s.id,'telegram',CASE WHEN p_test THEN 'test' ELSE 'manual' END,'preview','distribution:'||gen_random_uuid(),p_actor,now()) RETURNING * INTO parent;
 ELSIF parent.id IS NULL THEN RAISE EXCEPTION 'REPORT_RUN_NOT_FOUND'; END IF;
 FOR target IN SELECT * FROM jsonb_array_elements(targets) LOOP
  INSERT INTO public.report_schedule_runs(schedule_id,channel,trigger_source,status,idempotency_key,requested_by,scheduled_for,parent_run_id)
  VALUES(s.id,'telegram',parent.trigger_source,'processing','distribution-child:'||parent.id||':'||coalesce(target->>'profile_id','contact:'||(target->>'contact_id')),p_actor,parent.scheduled_for,parent.id) RETURNING id INTO child;
  children:=children||jsonb_build_array(target||jsonb_build_object('run_id',child));
 END LOOP;
 UPDATE public.report_schedule_runs SET channel='telegram',status=CASE WHEN parent.trigger_source='scheduled' THEN 'queued' ELSE 'preview' END,
 distribution_snapshot=jsonb_build_object('targets',children,'test',p_test),locked_at=NULL,lock_token=NULL WHERE id=parent.id RETURNING * INTO parent;
 RETURN to_jsonb(parent);
END $function$;


-- Array-valued contact references have no ordinary FK: enforce sector membership
-- for both channels before a draft is persisted, and again before distribution.
CREATE FUNCTION private.report_contact_schedule_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE sector uuid:=coalesce((SELECT sector_id FROM private.ws_ownership WHERE relation_name='report_schedules' AND resource_id=NEW.id::text),private.ws_requested_sector()); BEGIN
 IF EXISTS(SELECT 1 FROM unnest(NEW.recipient_contact_ids) x WHERE NOT EXISTS(SELECT 1 FROM public.report_contacts c WHERE c.id=x AND c.sector_id=sector AND c.active)) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER report_contact_schedule_guard BEFORE INSERT OR UPDATE ON public.report_schedules FOR EACH ROW EXECUTE FUNCTION private.report_contact_schedule_guard();
ALTER TABLE public.report_schedules DROP CONSTRAINT telegram_schedule_format;
ALTER TABLE public.report_schedules ADD CONSTRAINT telegram_schedule_format CHECK(channel<>'telegram' OR
 (format='text' AND (telegram_destination_id IS NOT NULL OR cardinality(recipient_profile_ids)>0 OR cardinality(recipient_contact_ids)>0 OR cardinality(recipient_group_ids)>0)
 AND report_type IN('daily_production','shift_closure') AND frequency IN('daily','workdays') AND timezone='America/Sao_Paulo'
 AND period_mode IN('current_day','previous_day','last_productive_day','closed_shift')));
DO $views$ DECLARE relation text; BEGIN
 FOREACH relation IN ARRAY ARRAY['telegram_destinations','report_schedules','report_deliveries','email_recipient_group_members'] LOOP
  EXECUTE format('CREATE OR REPLACE VIEW sector_workspace.%I WITH(security_invoker=true) AS SELECT t.* FROM public.%I t WHERE private.ws_matches(%L,to_jsonb(t))',relation,relation,relation);
 END LOOP;
END $views$;
REVOKE ALL ON FUNCTION private.report_external_phone_guard(),private.report_contact_schedule_guard() FROM PUBLIC,anon,authenticated;
