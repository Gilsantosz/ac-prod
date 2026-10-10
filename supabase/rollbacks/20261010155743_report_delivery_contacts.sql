-- Operational rollback: pause Telegram, preserve contacts, links, immutable history and e-mail.
DO $$ BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' AND current_user NOT IN('postgres','supabase_admin') THEN RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED'; END IF;
 PERFORM set_config('request.headers','{}',true);
 UPDATE public.report_schedules SET enabled=false,paused_reason='REPORT_DISTRIBUTION_ROLLBACK' WHERE channel='telegram';
 UPDATE public.telegram_destinations SET active=false;
END $$;
