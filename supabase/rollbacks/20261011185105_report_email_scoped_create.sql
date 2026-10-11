-- Revert the frontend RPC caller first. Existing schedules and RLS stay intact.
REVOKE EXECUTE ON FUNCTION public.create_email_report_schedule_v1(jsonb) FROM authenticated;
