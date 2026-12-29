-- Reverte supabase/migrations/20261229220000_packaging_packed_report_v1.sql. A função só lê; nenhum dado muda.
BEGIN;
SET LOCAL lock_timeout='8s';
DROP FUNCTION IF EXISTS public.get_packaging_packed_report_v1(uuid,text,boolean);
COMMIT;
