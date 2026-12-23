-- Reverte supabase/migrations/20261223050000_manual_leave_return_v1.sql.
-- As datas de retorno já gravadas ficam no cadastro; só a ação da página deixa de existir.
BEGIN;
SET LOCAL lock_timeout='5s';
DROP FUNCTION IF EXISTS public.manual_report_leave_return_v1(uuid,date,integer);
NOTIFY pgrst,'reload schema';
COMMIT;
