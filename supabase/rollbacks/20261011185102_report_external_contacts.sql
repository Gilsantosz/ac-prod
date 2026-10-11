-- Operational rollback: retain contacts, groups, phone proof and frozen delivery
-- history. Revert frontend/Edge callers before disabling external registration.
BEGIN;
UPDATE public.report_schedules s SET enabled=false,paused_reason='REPORT_EXTERNAL_CONTACTS_ROLLBACK'
 WHERE s.enabled AND (cardinality(s.recipient_contact_ids)>0 OR EXISTS(SELECT 1 FROM public.email_recipient_group_members m WHERE m.contact_id IS NOT NULL AND m.group_id=ANY(s.recipient_group_ids)));
UPDATE public.report_contacts SET report_delivery_enabled=false WHERE report_delivery_enabled;
UPDATE public.telegram_destinations SET active=false WHERE contact_id IS NOT NULL AND active;
REVOKE EXECUTE ON FUNCTION public.report_external_contact_v1(uuid,uuid,text,text,text,text[],boolean,uuid),public.telegram_contact_link_create_v1(uuid,uuid,uuid,text) FROM service_role;
COMMIT;
