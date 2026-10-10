-- Revert the frontend to the previous release first. This function reads only;
-- it creates no production facts, alert occurrences or lifecycle history.
BEGIN;
SET LOCAL lock_timeout = '3s';
DROP FUNCTION public.get_mes_diagnostic_readings_v1(uuid[]);
COMMIT;
