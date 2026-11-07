DO $r$ DECLARE def text; BEGIN
  def := pg_get_functiondef('private.hr_supervisor_can_view(uuid,uuid)'::regprocedure);
  EXECUTE replace(def, $a$OR p.role IN('supervisor','manager')$a$, $b$OR p.role IN('supervisor','manager') AND NOT EXISTS(SELECT 1 FROM private.hr_employee_supervisors b WHERE b.sector_id=p_sector AND b.supervisor_id=p.id)$b$);
END $r$;
