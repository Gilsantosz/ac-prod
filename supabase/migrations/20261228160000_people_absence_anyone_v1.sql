-- Lançar falta, atraso ou afastamento de qualquer pessoa, com ou sem cadastro (28/12/2026).
--
-- O módulo é híbrido: serve para acompanhar a folha de ponto e também para lançar sem ela, comparando
-- depois, quando a folha é carregada. Duas travas impediam o lançamento:
--
-- 1. Quem vem do cadastro de Operador entra em Pessoas (hr_employees, origem operator_directory) mas não
--    ganhava o vínculo (hr_employments), e ausência, alocação, escala e jornada só listam e só aceitam
--    vínculo. Na produção, em 28/12: 82 colaboradores ativos, 42 com vínculo e 40 sem.
--    Agora o vínculo de referência nasce junto com a pessoa, como o planejamento de férias já fazia
--    (20261023162527): situação "pending" e admissão em branco, sem inventar data.
-- 2. Quem não está na lista (sem cadastro, ou cadastrado fora da equipe de quem lança) não podia ser
--    lançado. register_absence_anyone_v1 recebe o nome, procura o cadastro antes de criar outro e grava
--    pessoa, vínculo e ausência na mesma transação, com a mesma validação de sempre (private.hr_command).
--
-- Quem lança passa a ver a pessoa lançada (private.hr_launch_scope). Só o administrador, que já define as
-- equipes, lança alguém cadastrado fora da própria equipe; os demais lançam a sua equipe e quem não tem
-- cadastro nenhum. Quem já tem qualquer vínculo não é tocado; inativos sem vínculo continuam sem.
-- Revertível por supabase/rollbacks/20261228160000_people_absence_anyone_v1.sql
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

DO $guard$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.hr_supervisor_can_view(uuid,uuid)'::regprocedure)<>'50a36e5deee17b4fc05c68f0e719abcb'
 THEN RAISE EXCEPTION 'PEOPLE_ABSENCE_ANYONE_SOURCE_DRIFT'; END IF;
END $guard$;

-- ---------------------------------------------------------------- 1. Vínculo de quem vem do Operador

CREATE FUNCTION private.hr_ensure_link_v1(p_employee uuid, p_publish boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE person public.hr_employees%ROWTYPE; link public.hr_employments%ROWTYPE; actor uuid; workspace_revision integer;
BEGIN
 SELECT * INTO person FROM public.hr_employees WHERE id=p_employee FOR UPDATE;
 IF NOT FOUND OR NOT person.active THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_employments m WHERE m.employee_id=person.id) THEN RETURN NULL; END IF;
 actor:=coalesce(auth.uid(),person.created_by);
 INSERT INTO public.hr_employments(sector_id,employee_id,employer_id,status,source,validation_status,created_by)
  VALUES(person.sector_id,person.id,person.employer_id,'pending',person.source,'pending',actor) RETURNING * INTO link;
 IF actor IS NOT NULL THEN
  INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,current_data)
   VALUES(link.sector_id,'employment',link.id,link.revision,actor,'create_reference_link',to_jsonb(link));
 END IF;
 -- Só fora do cadastro do Operador, que já avisa as telas abertas por conta própria.
 IF p_publish THEN
  UPDATE public.hr_workspace_settings SET revision=revision+1,updated_at=now() WHERE sector_id=link.sector_id RETURNING revision INTO workspace_revision;
  IF workspace_revision IS NOT NULL THEN
   INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision)
    VALUES(link.sector_id,workspace_revision,'employment',link.id,link.revision);
  END IF;
 END IF;
 RETURN link.id;
END $$;
REVOKE ALL ON FUNCTION private.hr_ensure_link_v1(uuid,boolean) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.hr_operator_link_trigger_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN PERFORM private.hr_ensure_link_v1(NEW.id); RETURN NULL; END $$;
REVOKE ALL ON FUNCTION private.hr_operator_link_trigger_v1() FROM PUBLIC,anon,authenticated;

-- No fim da transação: se quem cadastrou também criou um vínculo próprio, este não é duplicado.
CREATE CONSTRAINT TRIGGER hr_operator_link AFTER INSERT OR UPDATE OF active ON public.hr_employees
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.active AND NEW.source='operator_directory')
 EXECUTE FUNCTION private.hr_operator_link_trigger_v1();

-- Quem já está cadastrado e ativo ganha o vínculo agora.
DO $backfill$
DECLARE before_total integer; created integer; missing integer; sector_key text;
BEGIN
 FOR sector_key IN SELECT sector_id::text FROM public.hr_workspace_settings ORDER BY 1 LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||sector_key,0));
 END LOOP;
 SELECT count(*) INTO before_total FROM public.hr_employments;
 SELECT count(private.hr_ensure_link_v1(e.id,true)) INTO created
  FROM (SELECT id FROM public.hr_employees WHERE active AND source='operator_directory' ORDER BY name,id) e;
 SELECT count(*) INTO missing FROM public.hr_employees e WHERE e.active AND e.source='operator_directory'
  AND NOT EXISTS(SELECT 1 FROM public.hr_employments m WHERE m.employee_id=e.id);
 IF missing<>0 OR (SELECT count(*) FROM public.hr_employments)<>before_total+created THEN RAISE EXCEPTION 'PEOPLE_OPERATOR_LINK_VERIFY_FAILED'; END IF;
 RAISE NOTICE 'Vínculos de referência criados: %',created;
END $backfill$;

-- ---------------------------------------------------------------- 2. Lançar quem não está na lista
CREATE TABLE private.hr_launch_scope (
 sector_id uuid NOT NULL REFERENCES public.sectors(id), profile_id uuid NOT NULL REFERENCES public.profiles(id),
 employee_id uuid NOT NULL REFERENCES public.hr_employees(id), created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(profile_id,sector_id,employee_id)
);
CREATE INDEX hr_launch_scope_employee ON private.hr_launch_scope(employee_id);
CREATE INDEX hr_launch_scope_sector ON private.hr_launch_scope(sector_id);
ALTER TABLE private.hr_launch_scope ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.hr_launch_scope FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE private.hr_launch_scope IS 'Pessoas fora da equipe que o usuário lançou em Ausências e por isso passa a ver.';

-- Igual à versão em vigor, com uma condição a mais: quem eu lancei.
CREATE OR REPLACE FUNCTION private.hr_supervisor_can_view(p_employee uuid,p_sector uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p
 WHERE p.id=auth.uid() AND p.active AND p_sector IS NOT NULL AND private.sector_can_read(p_sector)
 AND private.hr_employee_in_sector(p_employee,p_sector)
 AND CASE WHEN p.access_scope#>ARRAY['people_teams',p_sector::text] IS NULL THEN
   p.role='admin' OR EXISTS(SELECT 1 FROM private.hr_employee_supervisors a WHERE a.employee_id=p_employee AND a.sector_id=p_sector AND a.supervisor_id=p.id)
   OR p.role IN('supervisor','manager')
 ELSE EXISTS(SELECT 1 FROM public.hr_employees e LEFT JOIN public.operators o ON o.id=e.operator_id
  CROSS JOIN LATERAL(SELECT p.access_scope#>ARRAY['people_teams',p_sector::text] team) t
  WHERE e.id=p_employee AND e.active AND (
   team->>'mode'='sector'
   OR team->'employee_ids' @> jsonb_build_array(e.id::text)
   OR team->>'mode'='shifts' AND EXISTS(SELECT 1 FROM public.sector_operators so WHERE so.operator_id=o.id AND so.sector_id=p_sector)
    AND team->'shifts' @> jsonb_build_array(o.shift)
    AND (team->'cell_ids'='[]'::jsonb OR team->'cell_ids' @> jsonb_build_array(o.primary_cell_id::text))
   OR EXISTS(SELECT 1 FROM private.hr_launch_scope l WHERE l.profile_id=p.id AND l.sector_id=p_sector AND l.employee_id=e.id)
  )) END);
$$;

CREATE FUNCTION private.hr_person_name_key(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT translate(lower(regexp_replace(btrim(coalesce(p_name,'')),'\s+',' ','g')),'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ','aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn');
$$;
REVOKE ALL ON FUNCTION private.hr_person_name_key(text) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.hr_absence_anyone(p_request_id uuid,p_person jsonb,p_absence jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb; person public.hr_employees%ROWTYPE; previous jsonb;
 person_name text; number_text text; v_shift text; v_cell uuid; v_cell_name text; employer uuid; employer_count integer; found_ids uuid[];
 link uuid; first_day date; new_person boolean:=false; workspace_revision integer; sector_key text; saved jsonb;
BEGIN
 perms:=private.hr_permissions(s);
 IF (perms->>'manage_hr_records')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR jsonb_typeof(p_person) IS DISTINCT FROM 'object' OR jsonb_typeof(p_absence) IS DISTINCT FROM 'object' OR length(p_person::text)>4096
  OR p_absence ?| ARRAY['id','employee_id','employment_id']
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_person) k WHERE k NOT IN('employee_id','name','corporate_id','cell_id','shift')) THEN RAISE EXCEPTION 'HR_INVALID_COMMAND'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor||'/'||p_request_id,0));
 -- A mesma trava do cadastro de Operador: ninguém cria a mesma pessoa duas vezes ao mesmo tempo.
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/operator-directory/'||s,0));

 IF nullif(p_person->>'employee_id','') IS NOT NULL THEN
  SELECT e.* INTO person FROM public.hr_employees e WHERE e.id=(p_person->>'employee_id')::uuid AND private.hr_employee_in_sector(e.id,s);
  IF NOT FOUND THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 ELSE
  person_name:=regexp_replace(btrim(coalesce(p_person->>'name','')),'\s+',' ','g');
  number_text:=nullif(btrim(coalesce(p_person->>'corporate_id','')),'');
  IF length(person_name) NOT BETWEEN 3 AND 160 OR person_name !~ '[[:alpha:]]' THEN RAISE EXCEPTION 'HR_PERSON_NAME_REQUIRED'; END IF;
  IF number_text IS NOT NULL AND number_text !~ '^[0-9]{1,40}$' THEN RAISE EXCEPTION 'HR_PERSON_NUMBER_INVALID'; END IF;
  v_shift:=nullif(btrim(coalesce(p_person->>'shift','')),'');
  IF v_shift IN('1','2','3') THEN v_shift:=v_shift||'º Turno'; END IF;
  IF v_shift IS NOT NULL AND v_shift NOT IN('1º Turno','2º Turno','3º Turno') THEN RAISE EXCEPTION 'HR_INVALID_COMMAND'; END IF;
  v_cell:=nullif(p_person->>'cell_id','')::uuid;
  IF v_cell IS NOT NULL THEN
   SELECT c.name INTO v_cell_name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id AND sc.sector_id=s WHERE c.id=v_cell AND private.hr_cell_visible(s,c.id);
   IF v_cell_name IS NULL THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
  END IF;
  -- Procura antes de criar: primeiro a matrícula, depois o nome completo.
  IF number_text IS NOT NULL THEN
   SELECT coalesce(array_agg(e.id),'{}') INTO found_ids FROM public.hr_employees e
    WHERE private.hr_employee_in_sector(e.id,s) AND ltrim(e.corporate_id,'0')=ltrim(number_text,'0');
   IF cardinality(found_ids)>1 THEN RAISE EXCEPTION 'HR_PERSON_AMBIGUOUS'; END IF;
   SELECT e.* INTO person FROM public.hr_employees e WHERE e.id=found_ids[1];
   IF person.id IS NOT NULL AND private.hr_person_name_key(person.name)<>private.hr_person_name_key(person_name) THEN RAISE EXCEPTION 'HR_PERSON_NUMBER_IN_USE'; END IF;
  END IF;
  IF person.id IS NULL THEN
   SELECT coalesce(array_agg(e.id),'{}') INTO found_ids FROM public.hr_employees e
    WHERE private.hr_employee_in_sector(e.id,s) AND e.active AND private.hr_person_name_key(e.name)=private.hr_person_name_key(person_name)
     AND (number_text IS NULL OR e.corporate_id IS NULL);
   IF cardinality(found_ids)>1 THEN RAISE EXCEPTION 'HR_PERSON_AMBIGUOUS'; END IF;
   SELECT e.* INTO person FROM public.hr_employees e WHERE e.id=found_ids[1];
  END IF;
 END IF;

 -- Travas na mesma ordem de private.hr_command e do cadastro de Operador (pessoa, depois setor).
 IF person.id IS NOT NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('hr/person/'||person.id,0));
  SELECT e.* INTO person FROM public.hr_employees e WHERE e.id=person.id FOR UPDATE;
 END IF;
 FOR sector_key IN SELECT DISTINCT x.sector_id::text FROM (SELECT sector_id FROM public.hr_employee_sectors WHERE employee_id=person.id UNION SELECT s) x ORDER BY 1 LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||sector_key,0));
 END LOOP;
 IF person.id IS NOT NULL THEN
  IF NOT person.active THEN RAISE EXCEPTION 'HR_PERSON_INACTIVE'; END IF;
  IF NOT private.hr_supervisor_can_view(person.id,s) THEN
   IF NOT private.hr_can_manage_supervisors(s) THEN RAISE EXCEPTION 'HR_PERSON_REGISTERED_OUTSIDE_TEAM' USING ERRCODE='42501'; END IF;
   INSERT INTO private.hr_launch_scope(sector_id,profile_id,employee_id) VALUES(s,actor,person.id) ON CONFLICT DO NOTHING;
  END IF;
  -- Quem tinha sido lançado só pelo nome ganha a matrícula quando ela é informada.
  IF number_text IS NOT NULL AND person.corporate_id IS NULL AND person.employer_id IS NOT NULL THEN
   previous:=to_jsonb(person);
   UPDATE public.hr_employees SET corporate_id=number_text,revision=revision+1,updated_at=now() WHERE id=person.id RETURNING * INTO person;
  END IF;
 ELSE
  SELECT count(*),(array_agg(id ORDER BY id))[1] INTO employer_count,employer FROM public.hr_employers WHERE sector_id=s;
  IF employer_count<>1 THEN employer:=NULL; END IF;
  IF number_text IS NOT NULL AND employer IS NULL THEN RAISE EXCEPTION 'HR_PERSON_EMPLOYER_REQUIRED'; END IF;
  INSERT INTO public.hr_employees(sector_id,name,corporate_id,employer_id,active,source,source_details,created_by)
   VALUES(s,person_name,number_text,employer,true,'absence_entry',jsonb_strip_nulls(jsonb_build_object('cell_name',v_cell_name,'shift',v_shift)),actor) RETURNING * INTO person;
  INSERT INTO public.hr_employee_sectors(employee_id,sector_id) VALUES(person.id,s) ON CONFLICT DO NOTHING;
  INSERT INTO private.hr_launch_scope(sector_id,profile_id,employee_id) VALUES(s,actor,person.id) ON CONFLICT DO NOTHING;
  new_person:=true;
 END IF;
 IF new_person OR previous IS NOT NULL THEN
  INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data)
   VALUES(s,'employee',person.id,person.revision,actor,CASE WHEN new_person THEN 'create_from_absence' ELSE 'save_from_absence' END,previous,to_jsonb(person));
  INSERT INTO public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) VALUES(s,1,now(),actor)
   ON CONFLICT(sector_id) DO UPDATE SET revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor RETURNING revision INTO workspace_revision;
  INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(s,workspace_revision,'employee',person.id,person.revision);
 END IF;

 PERFORM private.hr_ensure_link_v1(person.id);
 first_day:=(nullif(p_absence->>'starts_at','')::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date;
 SELECT m.id INTO link FROM public.hr_employments m WHERE m.employee_id=person.id
  ORDER BY (coalesce(m.admission_date,'-infinity')<=first_day AND coalesce(m.termination_date,'infinity')>=first_day) DESC,
   array_position(ARRAY['active','pending','inactive','terminated'],m.status),m.created_at DESC,m.id LIMIT 1;
 -- Validação, sobreposição, recibo e reenvio continuam no comando de sempre.
 saved:=private.hr_command(p_request_id,'absence','save',p_absence||jsonb_build_object('employment_id',link),NULL);
 RETURN saved||jsonb_build_object('person',jsonb_build_object('id',person.id,'name',person.name,'corporate_id',person.corporate_id,'created',new_person));
END $$;
CREATE FUNCTION public.register_absence_anyone_v1(p_request_id uuid,p_person jsonb,p_absence jsonb) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$ SELECT private.hr_absence_anyone(p_request_id,p_person,p_absence) $$;
REVOKE ALL ON FUNCTION private.hr_absence_anyone(uuid,jsonb,jsonb),public.register_absence_anyone_v1(uuid,jsonb,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.hr_absence_anyone(uuid,jsonb,jsonb),public.register_absence_anyone_v1(uuid,jsonb,jsonb) TO authenticated;
