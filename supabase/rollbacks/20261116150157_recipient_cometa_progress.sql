BEGIN;
-- Restore the preceding Edge bundle before removing the additive reader.
DROP FUNCTION public.report_recipient_lot_progress_v1(uuid,uuid,uuid,uuid,text[]);
NOTIFY pgrst,'reload schema';
COMMIT;
