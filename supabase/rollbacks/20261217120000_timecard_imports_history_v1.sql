-- Desfaz 20261217120000_timecard_imports_history_v1: apaga as cargas de cartão de ponto salvas e as funções.
BEGIN;
SET LOCAL lock_timeout='3s';
DROP FUNCTION IF EXISTS public.update_timecard_import_state_v1(uuid,jsonb);
DROP FUNCTION IF EXISTS public.get_timecard_imports_v1(uuid);
DROP FUNCTION IF EXISTS public.save_timecard_import_v1(uuid,text,date,date,integer,jsonb,jsonb,jsonb,jsonb);
DROP FUNCTION IF EXISTS private.timecard_sector();
DROP TABLE IF EXISTS public.hr_timecard_imports;
COMMIT;
