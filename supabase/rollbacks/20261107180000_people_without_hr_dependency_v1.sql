-- Reverte 20261107180000_people_without_hr_dependency_v1 (empresas padrão criadas permanecem).
DO $rollback$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('private.hr_permissions(uuid)'::regprocedure);
  EXECUTE replace(def, $a$allowed:=coalesce(p.permissions->'manage_hr_records'='true'::jsonb,false) OR (coalesce(p.permissions->'manage_hr_records'<>'false'::jsonb,true)
  AND (p.role IN('admin','manager') OR coalesce(p.permissions->'manage_operators'='true'::jsonb,false) OR coalesce(p.permissions->'manage_users'='true'::jsonb,false)));$a$,
    $b$allowed:=coalesce(p.permissions->'manage_hr_records'='true'::jsonb,false);$b$);
  def := pg_get_functiondef('private.hr_supervisor_can_view(uuid,uuid)'::regprocedure);
  EXECUTE replace(def, $a$
   OR p.role IN('supervisor','manager') AND NOT EXISTS(SELECT 1 FROM private.hr_employee_supervisors b WHERE b.sector_id=p_sector AND b.supervisor_id=p.id)$a$, '');
  -- Run 20261107181000 rollback first.
  def := pg_get_functiondef('private.hr_link_operator(uuid,jsonb,uuid,integer,uuid)'::regprocedure);
  def := replace(def, $a$IF NOT private.hr_can_manage_supervisors(s) AND (
   p_employee_id IS NOT NULL$a$, $b$IF NOT private.hr_can_manage_supervisors(s) AND (
   p_employee_id IS NULL AND p_operator_id IS NULL OR
   p_employee_id IS NOT NULL$b$);
  def := replace(def, $a$if employer_count=0 then
   insert into public.hr_employers(sector_id,name,created_by)
    select s,coalesce((select x.name from public.sectors x where x.id=s),'Setor')||' · empresa',actor returning id into employer;
  elsif employer_count>1 then raise exception 'Selecione a empresa do colaborador.'; end if;$a$, $b$if employer_count<>1 then raise exception 'Selecione a empresa do colaborador.'; end if;$b$);
  EXECUTE def;
END $rollback$;
