-- Restore the previous Edge Function bundle before dropping this additive RPC.
-- Existing schedules remain stored; the new daily renderer requires this source.
BEGIN;
-- Restore the preceding Edge bundle first: its recipient preview must no longer
-- depend on this RPC. This rollback never broadens the generic manual API.
DROP FUNCTION public.report_recipient_manual_source_v1(uuid,uuid,uuid,uuid,date,text[],text[]);
NOTIFY pgrst,'reload schema';
COMMIT;
