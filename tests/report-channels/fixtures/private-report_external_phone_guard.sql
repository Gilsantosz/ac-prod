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
