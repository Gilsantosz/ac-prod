-- Edge GETs use the public ws_data_* projection, not just sector_workspace.
-- PostgreSQL expands SELECT * when the view is created; refresh both layers
-- after adding columns and enroll the new contact table in the same read path.
DO $views$ DECLARE relation text; BEGIN
 FOREACH relation IN ARRAY ARRAY['report_contacts','telegram_destinations','report_schedules','report_deliveries','email_recipient_group_members'] LOOP
  EXECUTE format('CREATE OR REPLACE VIEW sector_workspace.%I WITH(security_barrier=true,security_invoker=true) AS SELECT r.* FROM public.%I r WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),%L,to_jsonb(r))',relation,relation,relation);
  EXECUTE format('CREATE OR REPLACE VIEW public.ws_data_%I WITH(security_invoker=true,security_barrier=true) AS SELECT * FROM sector_workspace.%I',relation,relation);
  EXECUTE format('REVOKE ALL ON public.ws_data_%I FROM PUBLIC,anon,authenticated',relation);
  EXECUTE format('GRANT SELECT ON public.ws_data_%I TO service_role',relation);
 END LOOP;
END $views$;
SELECT pg_notify('pgrst','reload schema');

-- Apply the creator cell fallback also used by existing profile scopes.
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
