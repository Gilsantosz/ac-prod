-- Volta o comando de pessoas ao que era antes de 20261230131000. Nenhuma pessoa cadastrada é apagada.
BEGIN;
SET LOCAL lock_timeout='4s';
DO $do$
DECLARE target regprocedure := 'private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure; current_sql text;
BEGIN
  current_sql := pg_get_functiondef(target);
  IF position($old$IF employee IS NOT NULL AND NOT (p_entity='employee' AND old_body IS NULL) AND NOT private.hr_supervisor_can_view(employee,s) THEN$old$ IN current_sql) = 0 THEN RETURN; END IF;
  IF position($old$IF employee IS NOT NULL AND NOT (p_entity='employee' AND old_body IS NULL) AND NOT private.hr_supervisor_can_view(employee,s) THEN$old$ IN current_sql) = 0 OR position($old$INSERT INTO public.hr_employee_sectors(employee_id,sector_id) VALUES(id,s);
  IF NOT private.hr_supervisor_can_view(id,s) THEN INSERT INTO private.hr_launch_scope(sector_id,profile_id,employee_id) VALUES(s,actor,id) ON CONFLICT DO NOTHING; END IF; END IF;$old$ IN current_sql) = 0 THEN RAISE EXCEPTION 'PEOPLE_NEW_EMPLOYEE_ROLLBACK_DRIFT'; END IF;
  EXECUTE replace(replace(current_sql, $old$IF employee IS NOT NULL AND NOT (p_entity='employee' AND old_body IS NULL) AND NOT private.hr_supervisor_can_view(employee,s) THEN$old$, $new$IF employee IS NOT NULL AND NOT private.hr_supervisor_can_view(employee,s) THEN$new$), $old$INSERT INTO public.hr_employee_sectors(employee_id,sector_id) VALUES(id,s);
  IF NOT private.hr_supervisor_can_view(id,s) THEN INSERT INTO private.hr_launch_scope(sector_id,profile_id,employee_id) VALUES(s,actor,id) ON CONFLICT DO NOTHING; END IF; END IF;$old$, $new$INSERT INTO public.hr_employee_sectors(employee_id,sector_id) VALUES(id,s); END IF;$new$);
END $do$;
COMMIT;
