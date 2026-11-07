-- Pessoas como controle de gestão: cadastro pelo modal do operador sem permissão
-- separada de RH, empresa padrão do setor e supervisores sem equipe definida
-- vendo o setor (até definirem a equipe ou receberem vínculos explícitos).
DO $migration$
DECLARE def text; patched text;
BEGIN
  -- 1. Quem gerencia operadores (admin, gerente, manage_operators/manage_users) também
  --    gerencia o cadastro de pessoas, salvo negação explícita em manage_hr_records.
  def := pg_get_functiondef('private.hr_permissions(uuid)'::regprocedure);
  patched := replace(def,
    $a$allowed:=coalesce(p.permissions->'manage_hr_records'='true'::jsonb,false);$a$,
    $b$allowed:=coalesce(p.permissions->'manage_hr_records'='true'::jsonb,false) OR (coalesce(p.permissions->'manage_hr_records'<>'false'::jsonb,true)
  AND (p.role IN('admin','manager') OR coalesce(p.permissions->'manage_operators'='true'::jsonb,false) OR coalesce(p.permissions->'manage_users'='true'::jsonb,false)));$b$);
  IF patched = def THEN RAISE EXCEPTION 'PEOPLE_PATCH_NOT_APPLIED: hr_permissions'; END IF;
  EXECUTE patched;

  -- 2. Supervisor/gerente sem equipe configurada e sem vínculos explícitos vê o setor.
  def := pg_get_functiondef('private.hr_supervisor_can_view(uuid,uuid)'::regprocedure);
  patched := replace(def,
    $a$p.role='admin' OR EXISTS(SELECT 1 FROM private.hr_employee_supervisors a WHERE a.employee_id=p_employee AND a.sector_id=p_sector AND a.supervisor_id=p.id)$a$,
    $b$p.role='admin' OR EXISTS(SELECT 1 FROM private.hr_employee_supervisors a WHERE a.employee_id=p_employee AND a.sector_id=p_sector AND a.supervisor_id=p.id)
   OR p.role IN('supervisor','manager') AND NOT EXISTS(SELECT 1 FROM private.hr_employee_supervisors b WHERE b.sector_id=p_sector AND b.supervisor_id=p.id)$b$);
  IF patched = def THEN RAISE EXCEPTION 'PEOPLE_PATCH_NOT_APPLIED: hr_supervisor_can_view'; END IF;
  EXECUTE patched;

  -- 3. O modal do operador cria a pessoa (não só admin) e cria a empresa padrão do setor
  --    quando não há nenhuma; com mais de uma empresa a escolha continua obrigatória.
  def := pg_get_functiondef('private.hr_link_operator(uuid,jsonb,uuid,integer,uuid)'::regprocedure);
  patched := replace(def, $a$p_employee_id IS NULL AND p_operator_id IS NULL OR
   $a$, '');
  patched := replace(patched,
    $a$if employer_count<>1 then raise exception 'Selecione a empresa do colaborador.'; end if;$a$,
    $b$if employer_count=0 then
   insert into public.hr_employers(sector_id,name,created_by)
    select s,coalesce((select x.name from public.sectors x where x.id=s),'Setor')||' · empresa',actor returning id into employer;
  elsif employer_count>1 then raise exception 'Selecione a empresa do colaborador.'; end if;$b$);
  IF patched = def OR position('p_employee_id IS NULL AND p_operator_id IS NULL' in patched) > 0 OR position('employer_count=0' in patched) = 0 THEN
    RAISE EXCEPTION 'PEOPLE_PATCH_NOT_APPLIED: hr_link_operator'; END IF;
  EXECUTE patched;
END $migration$;
