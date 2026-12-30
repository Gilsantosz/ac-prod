-- Desfaz 20261230120000_absence_time_bank_v1.sql. As ausências continuam registradas como falta ou falta
-- parcial; só a marca de banco de horas (minutos abatidos) se perde. Rode antes o rollback de
-- 20261230121000_report_absence_details_and_lot_stages_v1.sql, que lê esta coluna.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $patch$
DECLARE target regprocedure:='private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure; body text; edit record;
BEGIN
 IF to_regprocedure('private.report_absence_occurrences_v1(uuid,date,jsonb,text,uuid)') IS NOT NULL THEN RAISE EXCEPTION 'TIME_BANK_STILL_IN_USE'; END IF;
 body:=pg_get_functiondef(target);
 FOR edit IN SELECT * FROM (VALUES
  ($e$starts_at,ends_at,type,status,expected_return_at,actual_return_at,source,time_bank_minutes','defaults',jsonb_build_object('status','confirmed','source','declared'))$e$,
   $e$starts_at,ends_at,type,status,expected_return_at,actual_return_at,source','defaults',jsonb_build_object('status','confirmed','source','declared'))$e$),
  ($e$ IF p_entity='absence' THEN
  IF body->>'type'='afastamento' OR nullif(body->>'time_bank_minutes','') IS NULL THEN body:=body||jsonb_build_object('time_bank_minutes',NULL);
  ELSIF (CASE WHEN body->>'time_bank_minutes' ~ '^[0-9]{1,5}$' AND nullif(body->>'ends_at','') IS NOT NULL THEN
    (body->>'time_bank_minutes')::integer NOT BETWEEN 1 AND least(14400,ceil(extract(epoch FROM (body->>'ends_at')::timestamptz-(body->>'starts_at')::timestamptz)/60))
   ELSE true END) THEN RAISE EXCEPTION 'HR_TIME_BANK_INVALID'; END IF;
  IF body->>'actual_return_at' IS NOT NULL$e$,
   $e$ IF p_entity='absence' THEN
  IF body->>'actual_return_at' IS NOT NULL$e$)
 ) v(old_text,new_text) LOOP
  IF length(body)-length(replace(body,edit.old_text,''))<>length(edit.old_text) THEN RAISE EXCEPTION 'TIME_BANK_COMMAND_DRIFT'; END IF;
  body:=replace(body,edit.old_text,edit.new_text);
 END LOOP;
 EXECUTE body;
END $patch$;
DROP FUNCTION public.get_time_bank_v1();
DROP FUNCTION private.time_bank_v1();
ALTER TABLE public.hr_absences DROP CONSTRAINT hr_absences_time_bank_check;
ALTER TABLE public.hr_absences DROP COLUMN time_bank_minutes;
NOTIFY pgrst,'reload schema';
COMMIT;
