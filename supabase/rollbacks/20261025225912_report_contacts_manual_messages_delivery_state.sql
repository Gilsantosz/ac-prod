BEGIN;
-- Never make a removed profile eligible again during a code rollback.
DO $guard$ BEGIN IF EXISTS(SELECT 1 FROM private.report_removed_profiles) THEN RAISE EXCEPTION 'REPORT_ROLLBACK_REQUIRES_RECIPIENT_RESTORE'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION private.report_external_phone_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
END $function$;
CREATE OR REPLACE FUNCTION private.telegram_secret(p_token text DEFAULT NULL::text, p_actor uuid DEFAULT NULL::uuid, p_sector uuid DEFAULT NULL::uuid, p_confirm_capacity boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE secret_id uuid; version integer; token text; previous_headers text; BEGIN
 PERFORM private.telegram_service_guard();
 IF p_token IS NOT NULL OR p_confirm_capacity THEN
  PERFORM private.telegram_actor_guard(p_actor,p_sector,true);
  IF p_token IS NOT NULL THEN
   IF p_token !~ '^[0-9]+:[A-Za-z0-9_-]{25,}$' OR length(p_token)>250 THEN RAISE EXCEPTION 'TELEGRAM_TOKEN_INVALID'; END IF;
   SELECT id INTO secret_id FROM vault.secrets WHERE name='leoflow_telegram_bot_token';
   IF secret_id IS NULL THEN PERFORM vault.create_secret(p_token,'leoflow_telegram_bot_token','LeoFlow production report bot');
   ELSE PERFORM vault.update_secret(secret_id,p_token); END IF;
   UPDATE private.telegram_report_config SET token_version=token_version+1,updated_at=now() WHERE id=true;
   previous_headers:=current_setting('request.headers',true);
   PERFORM set_config('request.headers','{}',true);
   UPDATE public.report_schedules SET enabled=false,paused_reason='TELEGRAM_TOKEN_CHANGED' WHERE channel='telegram';
   PERFORM set_config('request.headers',coalesce(previous_headers,'{}'),true);
  END IF;
  IF p_confirm_capacity THEN UPDATE private.telegram_report_config SET capacity_confirmed_at=now(),capacity_confirmed_by=p_actor WHERE id=true; END IF;
  INSERT INTO public.system_audit_logs(user_id,action,entity,metadata,success)
  VALUES(p_actor,CASE WHEN p_token IS NOT NULL THEN 'telegram.token_configured' ELSE 'telegram.capacity_confirmed' END,'report_schedules',jsonb_build_object('sector_id',p_sector),true);
  RETURN jsonb_build_object('configured',true);
 END IF;
 SELECT decrypted_secret INTO token FROM vault.decrypted_secrets WHERE name='leoflow_telegram_bot_token';
 SELECT token_version INTO version FROM private.telegram_report_config;
 RETURN jsonb_build_object('token',token,'tokenVersion',version,'capacityConfirmed',(SELECT capacity_confirmed_at IS NOT NULL FROM private.telegram_report_config));
END $function$;
CREATE OR REPLACE FUNCTION private.report_recipient_cells(p_profile uuid, p_sector uuid, p_cells text[] DEFAULT '{}'::text[])
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT ARRAY(SELECT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
 JOIN public.profiles p ON p.id=p_profile AND p.active
 WHERE sc.sector_id=p_sector AND c.active AND
 (p.role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles sp WHERE sp.profile_id=p.id AND sp.sector_id=p_sector))
 AND (p.role IN('admin','manager','supervisor') OR p.report_delivery_enabled)
 AND (coalesce(cardinality(p_cells),0)=0 OR c.name=ANY(p_cells))
 AND (p.role='admin' OR c.name=ANY(coalesce(nullif(p.managed_cells,'{}'),CASE WHEN nullif(btrim(p.cell),'') IS NOT NULL THEN ARRAY[p.cell] END))
 OR coalesce(cardinality(p.managed_cells),0)=0 AND nullif(btrim(p.cell),'') IS NULL AND p.role<>'operator') ORDER BY c.name)
$function$;
DROP FUNCTION public.report_message_recipient_cells_v1(uuid,uuid,uuid,uuid),public.report_removed_profiles_v1(uuid,uuid),public.report_recipient_remove_v1(uuid,uuid,uuid,uuid,boolean),public.telegram_manual_report_v1(date);
DROP TABLE private.report_removed_profiles;
NOTIFY pgrst,'reload schema';
COMMIT;
