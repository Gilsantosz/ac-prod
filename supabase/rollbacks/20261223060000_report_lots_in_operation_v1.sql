-- Reverte supabase/migrations/20261223060000_report_lots_in_operation_v1.sql.
-- As funções v2 não foram alteradas; as funções publicadas voltam a usá-las sozinhas e a
-- tela do relatório manual mostra só os lotes digitados.
BEGIN;
SET LOCAL lock_timeout='5s';
DROP FUNCTION IF EXISTS public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[]);
DROP FUNCTION IF EXISTS public.telegram_manual_report_v3(date,boolean);
DROP FUNCTION IF EXISTS public.get_manual_report_lots_v1(date);
DROP FUNCTION IF EXISTS private.report_lots_in_operation_v1(uuid,date);
NOTIFY pgrst,'reload schema';
COMMIT;
