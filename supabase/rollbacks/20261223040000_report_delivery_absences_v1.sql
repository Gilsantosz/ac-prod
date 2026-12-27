-- Reverte supabase/migrations/20261223040000_report_delivery_absences_v1.sql.
-- As funções v1 não foram alteradas; as funções publicadas voltam a usá-las sozinhas.
BEGIN;
SET LOCAL lock_timeout='5s';
DROP FUNCTION IF EXISTS public.report_recipient_manual_source_v2(uuid,uuid,uuid,uuid,date,text[],text[]);
DROP FUNCTION IF EXISTS public.telegram_manual_report_v2(date,boolean);
DROP FUNCTION IF EXISTS private.report_delivery_absences_v1(uuid,date);
NOTIFY pgrst,'reload schema';
COMMIT;
