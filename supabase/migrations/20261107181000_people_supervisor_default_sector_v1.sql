-- Supervisor/gerente sem equipe configurada vê o setor inteiro; vínculos explícitos
-- de superior continuam registrando o responsável, mas não restringem a visão.
DO $m$ DECLARE def text; patched text; BEGIN
  def := pg_get_functiondef('private.hr_supervisor_can_view(uuid,uuid)'::regprocedure);
  patched := replace(def, $a$ AND NOT EXISTS(SELECT 1 FROM private.hr_employee_supervisors b WHERE b.sector_id=p_sector AND b.supervisor_id=p.id)$a$, '');
  IF patched = def THEN RAISE EXCEPTION 'PEOPLE_PATCH_NOT_APPLIED: hr_supervisor_can_view'; END IF;
  EXECUTE patched;
END $m$;
