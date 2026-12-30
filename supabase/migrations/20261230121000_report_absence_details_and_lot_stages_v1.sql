-- Relatório de produção: a ausência do cadastro com o que aconteceu e o horário, e o lote selecionado com as
-- etapas produtivas (30/12/2026).
--
-- 1. A ausência lançada em Ausências chegava ao relatório só como "ausência cadastrada": sem tipo, sem horário.
--    private.report_absence_occurrences_v1 compara a ocorrência com o horário do turno (jornada do dia ou o
--    turno cadastrado na Capacidade) e diz se foi atraso, saída antecipada, horas no meio do turno, falta ou
--    afastamento, com horário, duração e, se for o caso, os minutos de banco de horas.
-- 2. O relatório salvo guarda a linha como sempre (a conferência do salvamento exige a linha idêntica). O que
--    aconteceu vem ao lado, em registered_absences.details, e é sempre o do cadastro atual.
-- 3. A mensagem automática lia só o relatório salvo. Ausência lançada depois do último salvamento, ou em dia
--    sem relatório salvo, agora entra; a que já existia e foi retirada do relatório continua fora.
-- 4. As fontes v3 devolvem os lotes selecionados com as etapas do roteiro (até 12 lotes) e lotStages, a escolha
--    de detalhar por etapa. Destinatário sem todas as células do setor não recebe as etapas.
-- Nada é gravado. Depende de 20261230120000_absence_time_bank_v1.sql.
-- Revertível por supabase/rollbacks/20261230121000_report_absence_details_and_lot_stages_v1.sql
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

DO $guard$
DECLARE item record;
BEGIN
 FOR item IN SELECT * FROM (VALUES
   ('private.manual_report_registered_absences(uuid,date)','ece93e2b00076a9297a16dbe2c3de1f1'),
   ('private.report_delivery_absences_v1(uuid,date)','f55b125c2651c6372b208f5314194dbc'),
   ('public.telegram_manual_report_v2(date,boolean)','96a44bc49268b2aaf5df249ade52bcf4'),
   ('public.telegram_manual_report_v3(date,boolean)','c9d43f1dcd299e40917a7cc66da39bab'),
   ('public.report_recipient_manual_source_v2(uuid,uuid,uuid,uuid,date,text[],text[])','1eeefcb6ce17dd8a898cd5d915566873'),
   ('public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[])','bc5751256895b9a4af602cdd8e3cdf81')
  ) v(target,expected) LOOP
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure(item.target)) IS DISTINCT FROM item.expected THEN
   RAISE EXCEPTION 'REPORT_DETAILS_SOURCE_DRIFT: %',item.target; END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.hr_absences'::regclass AND attname='time_bank_minutes' AND NOT attisdropped) THEN RAISE EXCEPTION 'REPORT_DETAILS_TIME_BANK_MISSING'; END IF;
END $guard$;

-- ---------------------------------------------------------------- 1. O que aconteceu, contra o horário do turno
CREATE FUNCTION private.report_absence_occurrences_v1(p_sector uuid,p_date date,p_refs jsonb,p_shift text,p_employee uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH refs AS (
  SELECT DISTINCT (r.value->>'id')::uuid id FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_refs)='array' THEN p_refs ELSE '[]'::jsonb END) r
  WHERE r.value->>'id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
 ), shift_window AS (
  SELECT * FROM (
   SELECT 1 rank,min(sc.starts_at) starts,max(sc.ends_at) ends FROM public.hr_schedules sc
    WHERE sc.employee_id=p_employee AND sc.sector_id=p_sector AND sc.work_date=p_date AND substring(sc.shift FROM '[123]')=substring(p_shift FROM '[123]')
   UNION ALL
   SELECT 2,(p_date+t.starts) AT TIME ZONE 'America/Sao_Paulo',(p_date+t.ends+CASE WHEN t.ends<=t.starts THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE 'America/Sao_Paulo'
    FROM public.cap_shift_templates t WHERE t.sector_id=p_sector AND t.active AND t.code='T'||substring(p_shift FROM '[123]')
  ) w WHERE w.starts IS NOT NULL AND w.ends>w.starts ORDER BY w.rank LIMIT 1
 ), absence AS (
  SELECT h.id,h.type,h.time_bank_minutes,h.starts_at,h.ends_at,coalesce(h.ends_at-h.starts_at<=interval '24 hours',false) one_day,
   (coalesce(h.actual_return_at,h.expected_return_at) AT TIME ZONE 'America/Sao_Paulo')::date return_on
  FROM public.hr_absences h JOIN refs ON refs.id=h.id WHERE h.sector_id=p_sector AND h.status IN('confirmed','closed')
 ), clipped AS (
  -- Só a parte que cai dentro do turno; horário lançado fora dele fica como foi lançado.
  SELECT a.*,w.starts,w.ends,coalesce(a.starts_at<w.ends AND coalesce(a.ends_at,'infinity')>w.starts,false) inside,
   CASE WHEN a.starts_at<w.ends AND coalesce(a.ends_at,'infinity')>w.starts THEN greatest(a.starts_at,w.starts) ELSE a.starts_at END away_from,
   CASE WHEN a.starts_at<w.ends AND coalesce(a.ends_at,'infinity')>w.starts THEN least(coalesce(a.ends_at,w.ends),w.ends) ELSE a.ends_at END away_until
  FROM absence a LEFT JOIN shift_window w ON true
 ), described AS (
  -- 30 minutos de folga: o horário lançado raramente bate no minuto do turno.
  SELECT c.*,CASE WHEN c.type='afastamento' THEN 'afastamento' WHEN c.type='falta' THEN 'falta'
    WHEN c.inside AND c.away_from<=c.starts+interval '30 minutes' AND c.away_until<c.ends-interval '30 minutes' THEN 'atraso'
    WHEN c.inside AND c.away_from>c.starts+interval '30 minutes' AND c.away_until>=c.ends-interval '30 minutes' THEN 'saida_antecipada'
    ELSE 'parcial' END kind
  FROM clipped c
 )
 SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kind',d.kind,
   'from',CASE WHEN d.kind<>'afastamento' THEN to_char(d.away_from AT TIME ZONE 'America/Sao_Paulo','HH24:MI') END,
   'until',CASE WHEN d.kind<>'afastamento' THEN to_char(d.away_until AT TIME ZONE 'America/Sao_Paulo','HH24:MI') END,
   'minutes',CASE WHEN d.kind<>'afastamento' AND d.one_day THEN round(extract(epoch FROM d.away_until-d.away_from)/60)::integer END,
   -- Ausência de vários dias: os minutos são do período todo, então aqui vai só a marca.
   'time_bank',CASE WHEN d.time_bank_minutes IS NOT NULL THEN CASE WHEN d.one_day THEN d.time_bank_minutes ELSE 0 END END,
   'return_on',CASE WHEN d.kind='afastamento' THEN d.return_on END)) ORDER BY d.away_from,d.id),'[]'::jsonb)
 FROM described d;
$$;
REVOKE ALL ON FUNCTION private.report_absence_occurrences_v1(uuid,date,jsonb,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- ---------------------------------------------------------------- 2. Projeção das ausências cadastradas
-- A mesma de 20261229010000, com "details" ao lado das linhas. p_service: chamada pelas fontes automáticas, que
-- não têm usuário e filtram células e turnos por destinatário depois.
CREATE FUNCTION private.registered_absence_projection_v1(p_sector uuid,p_date date,p_service boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $projection$
DECLARE result jsonb; today date:=(now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
 WITH eligible AS (
  SELECT a.*,e.name,e.operator_id,coalesce(er.timezone,'America/Sao_Paulo') timezone
  FROM public.hr_absences a
  JOIN public.hr_employees e ON e.id=a.employee_id AND e.active
  JOIN public.hr_employments em ON em.id=a.employment_id AND em.employee_id=e.id
  LEFT JOIN public.hr_employers er ON er.id=em.employer_id
  WHERE a.sector_id=p_sector AND a.status IN('confirmed','closed')
   AND CASE WHEN p_service THEN private.hr_employee_in_sector(e.id,p_sector) ELSE private.hr_supervised_employee_in_sector(e.id,p_sector) END
   AND a.starts_at<((p_date+2)::timestamp AT TIME ZONE coalesce(er.timezone,'America/Sao_Paulo'))
   AND coalesce(a.ends_at,'infinity'::timestamptz)>((p_date-1)::timestamp AT TIME ZONE coalesce(er.timezone,'America/Sao_Paulo'))
   AND CASE WHEN p_service OR a.cell_id IS NULL THEN true ELSE private.hr_cell_visible(p_sector,a.cell_id) END
 ), matched AS (
  SELECT DISTINCT a.id,a.revision,a.employee_id,a.operator_id,a.name,sc.cell_id,c.name cell_name,
   substring(sc.shift FROM '[123]')||'º Turno' shift
  FROM eligible a JOIN public.hr_schedules sc
   ON sc.employee_id=a.employee_id AND sc.employment_id=a.employment_id AND sc.sector_id=p_sector AND sc.work_date=p_date
   AND a.starts_at<sc.ends_at AND coalesce(a.ends_at,'infinity'::timestamptz)>sc.starts_at
   AND (a.cell_id IS NULL OR a.cell_id=sc.cell_id)
   AND (a.allocation_id IS NULL OR a.allocation_id=sc.allocation_id)
  JOIN public.cells c ON c.id=sc.cell_id AND c.active
  JOIN public.sector_cells sector_cell ON sector_cell.cell_id=c.id AND sector_cell.sector_id=p_sector
  WHERE CASE WHEN p_service THEN true ELSE private.hr_cell_visible(p_sector,c.id) AND public.profile_can_access_cell(c.name) END
   AND substring(sc.shift FROM '[123]') IN('1','2','3')
 ), adjacent_resolution AS (
  SELECT a.id,range_agg(tstzrange(sc.starts_at,sc.ends_at,'[)')) covered
  FROM eligible a JOIN public.hr_schedules sc
   ON sc.employee_id=a.employee_id AND sc.employment_id=a.employment_id AND sc.sector_id=p_sector
   AND sc.work_date BETWEEN p_date-1 AND p_date+1 AND sc.work_date<>p_date
   AND a.starts_at<sc.ends_at AND coalesce(a.ends_at,'infinity'::timestamptz)>sc.starts_at
   AND (a.cell_id IS NULL OR a.cell_id=sc.cell_id) AND (a.allocation_id IS NULL OR a.allocation_id=sc.allocation_id)
  JOIN public.cells c ON c.id=sc.cell_id AND c.active
  JOIN public.sector_cells sector_cell ON sector_cell.cell_id=c.id AND sector_cell.sector_id=p_sector
  WHERE CASE WHEN p_service THEN true ELSE private.hr_cell_visible(p_sector,c.id) AND public.profile_can_access_cell(c.name) END
   AND substring(sc.shift FROM '[123]') IN('1','2','3')
  GROUP BY a.id
  ), open_day AS (
  -- Ocorrências do dia que a jornada não resolveu (mesma conta da pendência anterior). Ocorrência curta que passa
  -- da meia-noite pertence ao dia em que começa (belongs_here), para não entrar em dois relatórios.
  SELECT a.*,(a.ends_at IS NULL OR a.ends_at-a.starts_at>interval '24 hours' OR (a.starts_at AT TIME ZONE a.timezone)::date=p_date) belongs_here,
   NOT EXISTS(SELECT 1 FROM adjacent_resolution r WHERE r.id=a.id) candidate
  FROM eligible a
  WHERE a.starts_at<((p_date+1)::timestamp AT TIME ZONE a.timezone)
   AND coalesce(a.ends_at,'infinity'::timestamptz)>(p_date::timestamp AT TIME ZONE a.timezone)
   AND NOT EXISTS(SELECT 1 FROM matched m WHERE m.id=a.id)
   AND NOT coalesce(tstzrange(greatest(a.starts_at,p_date::timestamp AT TIME ZONE a.timezone),least(coalesce(a.ends_at,'infinity'::timestamptz),(p_date+1)::timestamp AT TIME ZONE a.timezone),'[)') <@ (SELECT covered FROM adjacent_resolution adjacent WHERE adjacent.id=a.id),false)
 ), unscheduled AS (
  -- Sem jornada no dia e sem jornada vizinha sobre a ocorrência: o turno vem do vínculo ou do cadastro.
  -- Jornada vizinha que cobre só parte da ocorrência continua pendente, para alguém conferir.
  SELECT a.* FROM open_day a
  WHERE a.candidate AND a.belongs_here
   AND NOT EXISTS(SELECT 1 FROM public.hr_schedules sc WHERE sc.employee_id=a.employee_id AND sc.sector_id=p_sector AND sc.work_date=p_date)
 ), day_schedule AS (
  -- Com jornada no dia, mas o horário lançado fora dela: vale a jornada do dia, se for uma só célula e um só turno.
  SELECT a.id,a.revision,a.employee_id,a.operator_id,a.name,c.id cell_id,c.name cell_name,
   min(substring(sc.shift FROM '[123]'))||'º Turno' shift,'day_schedule'::text shift_basis
  FROM open_day a JOIN public.hr_schedules sc
   ON sc.employee_id=a.employee_id AND sc.employment_id=a.employment_id AND sc.sector_id=p_sector AND sc.work_date=p_date
   AND (a.cell_id IS NULL OR a.cell_id=sc.cell_id) AND (a.allocation_id IS NULL OR a.allocation_id=sc.allocation_id)
  JOIN public.cells c ON c.id=sc.cell_id AND c.active
  JOIN public.sector_cells sector_cell ON sector_cell.cell_id=c.id AND sector_cell.sector_id=p_sector
  WHERE a.candidate AND a.belongs_here AND CASE WHEN p_service THEN true ELSE private.hr_cell_visible(p_sector,c.id) AND public.profile_can_access_cell(c.name) END
   AND substring(sc.shift FROM '[123]') IN('1','2','3')
   AND NOT EXISTS(SELECT 1 FROM public.hr_schedules other WHERE other.employee_id=a.employee_id AND other.sector_id=p_sector AND other.work_date=p_date
    AND (other.cell_id IS DISTINCT FROM sc.cell_id OR substring(other.shift FROM '[123]') IS DISTINCT FROM substring(sc.shift FROM '[123]')))
  GROUP BY a.id,a.revision,a.employee_id,a.operator_id,a.name,c.id,c.name
 ), assigned AS (
  -- Mesma ordem da lista de pessoas do relatório (manual_daily_report_roster); o vínculo da própria ocorrência vem antes.
  SELECT a.id,a.revision,a.employee_id,a.operator_id,a.name,cell.id cell_id,cell.name cell_name,
   substring(pick.shift_value FROM '[123]')||'º Turno' shift,pick.shift_basis
  FROM unscheduled a
  JOIN public.hr_employees e ON e.id=a.employee_id
  LEFT JOIN public.hr_allocations own ON own.id=a.allocation_id AND own.employee_id=a.employee_id AND own.sector_id=p_sector
  LEFT JOIN LATERAL(SELECT x.cell_id,x.shift FROM public.hr_allocations x
   WHERE x.employee_id=a.employee_id AND x.sector_id=p_sector AND x.valid_from<=p_date AND (x.valid_until IS NULL OR x.valid_until>=p_date)
   ORDER BY x.valid_from DESC,x.id LIMIT 1) current_allocation ON true
  LEFT JOIN public.operators o ON o.id=e.operator_id AND o.active
   AND EXISTS(SELECT 1 FROM public.sector_operators so WHERE so.operator_id=o.id AND so.sector_id=p_sector)
  CROSS JOIN LATERAL(SELECT v.shift_value,v.shift_basis FROM (VALUES
    (1,own.shift,'absence_allocation'),
    (CASE WHEN p_date<today THEN 2 ELSE 3 END,current_allocation.shift,'allocation'),
    (CASE WHEN p_date<today THEN 3 ELSE 2 END,o.shift,'operator'),
    (4,e.source_details->>'shift','person')) v(rank,shift_value,shift_basis)
   WHERE substring(v.shift_value FROM '[123]') IS NOT NULL ORDER BY v.rank LIMIT 1) pick
  CROSS JOIN LATERAL(SELECT cc.id,cc.name FROM (VALUES
    (1,a.cell_id,NULL::text),(2,own.cell_id,NULL),(3,o.primary_cell_id,NULL),(4,current_allocation.cell_id,NULL),
    (5,NULL,CASE WHEN o.primary_cell_id IS NULL THEN nullif(btrim(o.primary_cell),'') END),
    (6,NULL,CASE WHEN e.sector_id=p_sector THEN nullif(btrim(e.source_details->>'cell_name'),'') END)) v(rank,cell_ref,cell_label)
   JOIN public.cells cc ON cc.active AND (cc.id=v.cell_ref OR v.cell_ref IS NULL AND lower(cc.name)=lower(v.cell_label))
   JOIN public.sector_cells sector_cell ON sector_cell.cell_id=cc.id AND sector_cell.sector_id=p_sector
   ORDER BY v.rank,cc.id LIMIT 1) cell
  WHERE CASE WHEN p_service THEN true ELSE private.hr_cell_visible(p_sector,cell.id) AND public.profile_can_access_cell(cell.name) END
  UNION ALL
  SELECT * FROM day_schedule
 ), resolved AS (
  SELECT id,revision,employee_id,operator_id,name,cell_id,cell_name,shift,NULL::text shift_basis FROM matched
  UNION ALL
  SELECT id,revision,employee_id,operator_id,name,cell_id,cell_name,shift,shift_basis FROM assigned
 ), grouped AS (
  SELECT employee_id,operator_id,name,cell_id,cell_name,shift,
   jsonb_agg(jsonb_build_object('id',id,'revision',revision) ORDER BY id) source_refs,
   CASE WHEN bool_and(shift_basis IS NOT NULL) THEN min(shift_basis) END shift_basis
  FROM resolved GROUP BY employee_id,operator_id,name,cell_id,cell_name,shift
 ), rows AS (
  SELECT jsonb_build_object(
   'id','hr/'||md5('registered-absence/'||p_sector::text||'/'||employee_id::text||'/'||p_date::text||'/'||cell_id::text||'/'||shift),
   'source','hr_absence','source_refs',source_refs,'employee_id',employee_id,'operator_id',operator_id,
   'name',name,'cell_id',cell_id,'cell_name',cell_name,'shift',shift,'type','ausencia',
   'reason','','started_on',p_date,'ended_on',NULL,'temporal_basis','registered_schedule')
   ||CASE WHEN shift_basis IS NOT NULL THEN jsonb_build_object('shift_basis',shift_basis) ELSE '{}'::jsonb END body
  FROM grouped
 )
 SELECT jsonb_build_object('available',true,'rows',(SELECT coalesce(jsonb_agg(body ORDER BY body->>'name',body->>'shift',body->>'cell_name'),'[]') FROM rows),
  'details',(SELECT coalesce(jsonb_object_agg(body->>'id',jsonb_build_object(
    'occurrences',private.report_absence_occurrences_v1(p_sector,p_date,body->'source_refs',body->>'shift',(body->>'employee_id')::uuid),
    'registered_at',(SELECT max(h.created_at) FROM public.hr_absences h WHERE h.id IN(SELECT (ref->>'id')::uuid FROM jsonb_array_elements(body->'source_refs') ref)))),'{}') FROM rows),
  'pending_count',(SELECT count(*) FROM open_day a
   WHERE NOT EXISTS(SELECT 1 FROM assigned r WHERE r.id=a.id) AND NOT (a.candidate AND NOT a.belongs_here))) INTO result;
 RETURN result;
END $projection$;
REVOKE ALL ON FUNCTION private.registered_absence_projection_v1(uuid,date,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.manual_report_registered_absences(p_sector uuid,p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $projection$
DECLARE permissions jsonb;
BEGIN
 IF auth.uid() IS NULL OR p_sector IS DISTINCT FROM private.ws_requested_sector() THEN
  RAISE EXCEPTION 'MANUAL_REPORT_ACCESS_DENIED' USING ERRCODE='42501';
 END IF;
 permissions:=private.hr_permissions(p_sector);
 IF NOT coalesce((permissions->>'view_capacity')::boolean,false) THEN
  RETURN jsonb_build_object('available',false,'rows','[]'::jsonb,'pending_count',NULL);
 END IF;
 RETURN private.registered_absence_projection_v1(p_sector,p_date,false);
END $projection$;

-- ---------------------------------------------------------------- 3. Ausências das mensagens automáticas
CREATE OR REPLACE FUNCTION private.report_delivery_absences_v1(p_sector uuid,p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $list$
DECLARE result jsonb; registered jsonb; saved_at timestamptz;
BEGIN
 SELECT r.updated_at INTO saved_at FROM private.manual_daily_reports r WHERE r.sector_id=p_sector AND r.productive_date=p_date;
 -- Uma falha no cadastro de ausências não pode segurar o relatório da produção: vai o que está salvo.
 BEGIN registered:=private.registered_absence_projection_v1(p_sector,p_date,true);
 EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'report_delivery_absences_v1: ausências cadastradas indisponíveis (%)',SQLSTATE;
  registered:=NULL;
 END;
 WITH saved AS (
  SELECT x.value item,x.ordinality n
  FROM private.manual_daily_reports r CROSS JOIN LATERAL jsonb_array_elements(coalesce(r.body->'absences','[]')) WITH ORDINALITY x
  WHERE r.sector_id=p_sector AND r.productive_date=p_date
 ), leaves AS (
  SELECT a.id::text id,a.body||jsonb_build_object('id',a.id,'started_on',a.started_on,'ended_on',a.ended_on) item
  FROM private.manual_daily_report_absences a
  WHERE a.sector_id=p_sector AND a.body->>'cancelled' IS DISTINCT FROM 'true' AND a.body->>'type'='afastamento'
   AND a.started_on<=p_date AND (a.ended_on IS NULL OR a.ended_on>p_date)
 ), merged AS (
  -- O afastamento já salvo no relatório fica com o retorno e o motivo atuais do cadastro.
  SELECT CASE WHEN l.id IS NULL THEN s.item ELSE s.item||jsonb_build_object('started_on',l.item->'started_on','ended_on',l.item->'ended_on','reason',coalesce(l.item->'reason',s.item->'reason')) END item,s.n
  FROM saved s LEFT JOIN leaves l ON l.id=s.item->>'id'
  UNION ALL
  SELECT l.item,1000000+row_number() OVER (ORDER BY l.item->>'name',l.id)
  FROM leaves l WHERE NOT EXISTS(SELECT 1 FROM saved s WHERE s.item->>'id'=l.id)
 ), enriched AS (
  SELECT CASE WHEN h.id IS NULL THEN m.item ELSE m.item||jsonb_build_object(
    'type',CASE h.type WHEN 'afastamento' THEN 'afastamento' WHEN 'falta_parcial' THEN 'parcial' ELSE 'falta' END,
    'started_on',(h.starts_at AT TIME ZONE 'America/Sao_Paulo')::date,
    'ended_on',CASE WHEN h.type='afastamento' THEN (coalesce(h.actual_return_at,h.expected_return_at) AT TIME ZONE 'America/Sao_Paulo')::date END)
    -- O que aconteceu e o horário, pelo cadastro atual: atraso, saída antecipada, horas no meio, falta, retorno.
    ||CASE WHEN jsonb_array_length(o.list)>0 THEN jsonb_build_object('occurrences',o.list) ELSE '{}'::jsonb END END item,m.n
  FROM merged m LEFT JOIN public.hr_absences h
   ON m.item->>'source'='hr_absence' AND h.sector_id=p_sector AND h.id::text=m.item->'source_refs'->0->>'id'
  LEFT JOIN LATERAL(SELECT private.report_absence_occurrences_v1(p_sector,p_date,m.item->'source_refs',m.item->>'shift',nullif(m.item->>'employee_id','')::uuid) list) o ON h.id IS NOT NULL
 ), late AS (
  -- Ausência cadastrada depois do último salvamento, ou em dia sem relatório salvo: quem salvou não a viu.
  -- A que já existia e não está no relatório foi retirada de propósito e continua fora. A tela usa a mesma regra.
  SELECT row.value||jsonb_build_object(
    'type',CASE WHEN d.list->0->>'kind'='afastamento' THEN 'afastamento' WHEN d.list->0->>'kind'='falta' THEN 'falta' WHEN jsonb_array_length(d.list)>0 THEN 'parcial' ELSE 'ausencia' END,
    'ended_on',CASE WHEN d.list->0->>'kind'='afastamento' THEN d.list->0->'return_on' ELSE 'null'::jsonb END,
    'occurrences',d.list) item,2000000+row.ordinality n
  FROM jsonb_array_elements(coalesce(registered->'rows','[]')) WITH ORDINALITY row
  CROSS JOIN LATERAL(SELECT coalesce(registered->'details'->(row.value->>'id')->'occurrences','[]') list,
    (registered->'details'->(row.value->>'id')->>'registered_at')::timestamptz registered_at) d
  WHERE (saved_at IS NULL OR d.registered_at>saved_at)
   AND NOT EXISTS(SELECT 1 FROM enriched e WHERE e.item->>'id'=row.value->>'id'
    OR (e.item->>'shift'=row.value->>'shift' OR e.item->>'type'='afastamento')
     AND CASE WHEN nullif(e.item->>'employee_id','') IS NOT NULL THEN e.item->>'employee_id'=row.value->>'employee_id'
      WHEN nullif(e.item->>'operator_id','') IS NOT NULL THEN e.item->>'operator_id'=row.value->>'operator_id'
      ELSE regexp_replace(normalize(lower(btrim(e.item->>'name')),NFD),U&'[\0300-\036f]','','g')=regexp_replace(normalize(lower(btrim(row.value->>'name')),NFD),U&'[\0300-\036f]','','g') END)
 )
 SELECT coalesce(jsonb_agg(item ORDER BY n),'[]') INTO result FROM (SELECT * FROM enriched UNION ALL SELECT * FROM late) list;
 RETURN result;
END $list$;

CREATE OR REPLACE FUNCTION public.telegram_manual_report_v2(p_date date,p_details boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); result jsonb; list jsonb; projected jsonb;
BEGIN
 PERFORM private.telegram_service_guard();
 IF p_date IS NULL OR s IS NULL THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 result:=public.telegram_manual_report_v1(p_date);
 list:=private.report_delivery_absences_v1(s,p_date);
 IF result IS NULL AND jsonb_array_length(list)=0 THEN RETURN NULL; END IF;
 IF coalesce(p_details,false) THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('name',x.value->'name','reason',x.value->'reason','type',x.value->'type','cell_id',x.value->'cell_id','cell_name',x.value->'cell_name',
    'shift',x.value->'shift','hours',x.value->'hours','started_on',x.value->'started_on','ended_on',x.value->'ended_on')
    ||CASE WHEN x.value ? 'occurrences' THEN jsonb_build_object('occurrences',x.value->'occurrences') ELSE '{}'::jsonb END ORDER BY x.ordinality),'[]')
   INTO projected FROM jsonb_array_elements(list) WITH ORDINALITY x;
 ELSE
  SELECT coalesce(jsonb_agg(jsonb_build_object('cell_name',cell_name,'shift',shift,'type',type,'count',n)),'[]') INTO projected
  FROM (SELECT x->>'cell_name' cell_name,x->>'shift' shift,x->>'type' type,count(*) n FROM jsonb_array_elements(list) x GROUP BY 1,2,3) a;
 END IF;
 RETURN coalesce(result,jsonb_build_object('id',NULL,'revision',NULL,'updated_at',NULL,'report',NULL))
  ||jsonb_build_object('absences',projected,'absenceDetails',coalesce(p_details,false));
END $$;

CREATE OR REPLACE FUNCTION public.report_recipient_manual_source_v2(
 p_actor uuid,p_sector uuid,p_profile uuid,p_contact uuid,p_date date,p_cells text[],p_shifts text[]
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE allowed text[]; registry text[]; result jsonb; list jsonb; item jsonb; projected jsonb:='[]';
 canonical text; canonical_id uuid; candidates text[];
BEGIN
 PERFORM private.telegram_service_guard();
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 allowed:=public.report_message_recipient_cells_v1(p_actor,p_sector,p_profile,p_contact);
 IF p_cells IS NULL OR cardinality(p_cells) NOT BETWEEN 1 AND 100 OR NOT p_cells<@allowed
  OR array_position(p_cells,NULL) IS NOT NULL THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
 IF p_date IS NULL OR p_shifts IS NULL OR cardinality(p_shifts) NOT BETWEEN 1 AND 3
  OR array_position(p_shifts,NULL) IS NOT NULL OR NOT p_shifts<@ARRAY['1º Turno','2º Turno','3º Turno'] THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 result:=public.telegram_manual_report_v1(p_date);
 list:=private.report_delivery_absences_v1(p_sector,p_date);
 IF result IS NULL AND jsonb_array_length(list)=0 THEN RETURN NULL; END IF;
 registry:=ARRAY(SELECT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=p_sector AND c.active);
 FOR item IN SELECT value FROM jsonb_array_elements(list) LOOP
  IF NOT coalesce(item->>'shift'=ANY(p_shifts),false) THEN CONTINUE; END IF;
  canonical:=NULL; canonical_id:=NULL;
  IF nullif(item->>'cell_id','') IS NOT NULL THEN
   -- O ID informado manda; um ID de fora nunca cai no nome de exibição permitido.
   SELECT c.id,c.name INTO canonical_id,canonical FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
    WHERE c.id::text=item->>'cell_id' AND sc.sector_id=p_sector AND c.active;
  ELSE
   candidates:=ARRAY(SELECT name FROM unnest(registry) name WHERE private.recipient_report_cell_allowed_v1(item->>'cell_name',ARRAY[name],registry));
   IF cardinality(candidates)=1 THEN
    canonical:=candidates[1];
    SELECT c.id INTO canonical_id FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
     WHERE c.name=canonical AND sc.sector_id=p_sector AND c.active;
   END IF;
  END IF;
  IF canonical IS NULL OR NOT canonical=ANY(p_cells) THEN CONTINUE; END IF;
  projected:=projected||jsonb_build_array(jsonb_build_object(
   'name',item->'name','reason',item->'reason','type',item->'type','cell_id',canonical_id,'cell_name',canonical,
   'shift',item->'shift','hours',item->'hours','started_on',item->'started_on','ended_on',item->'ended_on')
   ||CASE WHEN item ? 'occurrences' THEN jsonb_build_object('occurrences',item->'occurrences') ELSE '{}'::jsonb END);
 END LOOP;
 IF result IS NULL AND jsonb_array_length(projected)=0 THEN RETURN NULL; END IF;
 RETURN coalesce(result,jsonb_build_object('id',NULL,'revision',NULL,'updated_at',NULL,'report',NULL))
  ||jsonb_build_object('absences',projected,'absenceDetails',true);
END $$;

-- ---------------------------------------------------------------- 4. Lotes selecionados, com as etapas
-- Uma falha na leitura das etapas não segura o relatório: o lote segue sem elas. Sem lote selecionado, nada é lido.
CREATE FUNCTION private.report_lot_stages_v1(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 RETURN (SELECT jsonb_agg(jsonb_build_object('stage_code',x.value->'stage_code','required_pieces',x.value->'required_pieces',
   'completed_pieces',coalesce(x.value->'effective_completed_pieces',x.value->'completed_pieces'),'replacement_pending_pieces',x.value->'replacement_pending_pieces') ORDER BY x.ordinality)
  FROM jsonb_array_elements(public.get_lot_route_stage_progress(p_batch)->'batch_stages') WITH ORDINALITY x);
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'report_lot_stages_v1: etapas indisponíveis (%)',SQLSTATE;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.report_lot_stages_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.report_lot_stages_wanted_v1(p_sector uuid,p_date date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT r.body->'lotStages'='true'::jsonb FROM private.manual_daily_reports r WHERE r.sector_id=p_sector AND r.productive_date=p_date),false);
$$;
REVOKE ALL ON FUNCTION private.report_lot_stages_wanted_v1(uuid,date) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.report_selected_lots_v1(p_sector uuid,p_date date,p_lots jsonb,p_stages boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(chosen.value||CASE WHEN stage.list IS NOT NULL THEN jsonb_build_object('stages',stage.list) ELSE '{}'::jsonb END ORDER BY chosen.ordinality),'[]'::jsonb)
 FROM jsonb_array_elements(private.report_production_lots_v1(p_sector,p_date,p_lots)) WITH ORDINALITY chosen
 LEFT JOIN LATERAL(SELECT private.report_lot_stages_v1((lot.value->>'batch_id')::uuid) list
  FROM jsonb_array_elements(p_lots) lot WHERE lot.value->>'code'=chosen.value->>'code' AND lot.value->>'batch_id' IS NOT NULL LIMIT 1) stage ON coalesce(p_stages,false) AND chosen.ordinality<=12;
$$;
REVOKE ALL ON FUNCTION private.report_selected_lots_v1(uuid,date,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.telegram_manual_report_v3(p_date date,p_details boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); result jsonb; lots jsonb;
BEGIN
 PERFORM private.telegram_service_guard();
 IF p_date IS NULL OR s IS NULL THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 result:=public.telegram_manual_report_v2(p_date,p_details);
 SELECT coalesce(jsonb_agg(x.value-'customer' ORDER BY x.ordinality),'[]'::jsonb) INTO lots
  FROM jsonb_array_elements(private.report_lots_in_operation_v1(s,p_date)) WITH ORDINALITY x;
 IF result IS NULL AND jsonb_array_length(lots)=0 THEN RETURN NULL; END IF;
 RETURN coalesce(result,jsonb_build_object('id',NULL,'revision',NULL,'updated_at',NULL,'report',NULL,
   'absences','[]'::jsonb,'absenceDetails',coalesce(p_details,false)))||jsonb_build_object('lots',lots,'productionLots',private.report_selected_lots_v1(s,p_date,lots,true),
  'lotStages',private.report_lot_stages_wanted_v1(s,p_date));
END $$;

CREATE OR REPLACE FUNCTION public.report_recipient_manual_source_v3(
 p_actor uuid,p_sector uuid,p_profile uuid,p_contact uuid,p_date date,p_cells text[],p_shifts text[]
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb; lots jsonb; full_scope boolean;
BEGIN
 PERFORM private.telegram_service_guard();
 result:=public.report_recipient_manual_source_v2(p_actor,p_sector,p_profile,p_contact,p_date,p_cells,p_shifts);
 full_scope:=NOT EXISTS(SELECT 1 FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
  WHERE sc.sector_id=p_sector AND c.active AND NOT c.name=ANY(p_cells));
 SELECT coalesce(jsonb_agg((lot.value-'customer')||jsonb_build_object('cells',coalesce(scoped.cells,'[]'::jsonb)) ORDER BY lot.ordinality),'[]'::jsonb) INTO lots
 FROM jsonb_array_elements(private.report_lots_in_operation_v1(p_sector,p_date)) WITH ORDINALITY lot
 CROSS JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('cell',c.value->>'cell','shifts',s.shifts) ORDER BY c.ordinality) AS cells
  FROM jsonb_array_elements(lot.value->'cells') WITH ORDINALITY c
  CROSS JOIN LATERAL (
   SELECT jsonb_agg(sh.value ORDER BY sh.value) AS shifts FROM jsonb_array_elements_text(c.value->'shifts') sh WHERE sh.value=ANY(p_shifts)
  ) s
  WHERE s.shifts IS NOT NULL AND EXISTS(SELECT 1 FROM unnest(p_cells) permitted WHERE btrim(permitted)=c.value->>'cell')
 ) scoped
 WHERE scoped.cells IS NOT NULL OR full_scope AND jsonb_array_length(lot.value->'cells')=0;
 IF result IS NULL AND jsonb_array_length(lots)=0 THEN RETURN NULL; END IF;
 RETURN coalesce(result,jsonb_build_object('id',NULL,'revision',NULL,'updated_at',NULL,'report',NULL,
   'absences','[]'::jsonb,'absenceDetails',true))||jsonb_build_object('lots',lots,'productionLots',private.report_selected_lots_v1(p_sector,p_date,lots,full_scope),
  'lotStages',private.report_lot_stages_wanted_v1(p_sector,p_date));
END $$;

REVOKE ALL ON FUNCTION private.report_delivery_absences_v1(uuid,date) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.manual_report_registered_absences(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.telegram_manual_report_v2(date,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_manual_report_v2(date,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.report_recipient_manual_source_v2(uuid,uuid,uuid,uuid,date,text[],text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.report_recipient_manual_source_v2(uuid,uuid,uuid,uuid,date,text[],text[]) TO service_role;
REVOKE ALL ON FUNCTION public.telegram_manual_report_v3(date,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_manual_report_v3(date,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[]) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
