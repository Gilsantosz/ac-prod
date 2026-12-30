-- Ausência por banco de horas (30/12/2026).
--
-- A falta e a falta parcial ganham "time_bank_minutes": quantos minutos aquela ausência abate do banco de horas.
-- Vazio = ausência comum. O tipo continua falta ou falta_parcial, então capacidade, cobertura, OEE e
-- absenteísmo contam a ausência como sempre; afastamento não abate banco de horas.
--
-- O saldo não vira um segundo registro: ele é o da folha de ponto carregada (hr_timecard_imports) menos o que
-- foi lançado depois da data dela. Cancelar ou corrigir a ausência devolve o saldo, e a próxima folha, que já
-- traz o dia, não desconta duas vezes. A conta fica em src/lib/timecard/timeBank.js, com a mesma ligação
-- cartão -> pessoa da folha; aqui só saem os saldos da folha atual e o que foi lançado depois.
-- Revertível por supabase/rollbacks/20261230120000_absence_time_bank_v1.sql
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

ALTER TABLE public.hr_absences ADD COLUMN time_bank_minutes integer;
ALTER TABLE public.hr_absences ADD CONSTRAINT hr_absences_time_bank_check
 CHECK (time_bank_minutes IS NULL OR type<>'afastamento' AND ends_at IS NOT NULL AND time_bank_minutes BETWEEN 1 AND 14400);
COMMENT ON COLUMN public.hr_absences.time_bank_minutes IS 'Minutos abatidos do banco de horas por esta ausência; vazio quando ela não é por banco de horas.';

-- O comando de sempre passa a aceitar o campo e a conferir o valor. Cada trecho precisa existir uma única vez.
DO $patch$
DECLARE target regprocedure:='private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure; body text; edit record;
BEGIN
 body:=pg_get_functiondef(target);
 IF position('time_bank_minutes' IN body)>0 THEN RAISE EXCEPTION 'TIME_BANK_ALREADY_APPLIED'; END IF;
 FOR edit IN SELECT * FROM (VALUES
  ($e$starts_at,ends_at,type,status,expected_return_at,actual_return_at,source','defaults',jsonb_build_object('status','confirmed','source','declared'))$e$,
   $e$starts_at,ends_at,type,status,expected_return_at,actual_return_at,source,time_bank_minutes','defaults',jsonb_build_object('status','confirmed','source','declared'))$e$),
  ($e$ IF p_entity='absence' THEN
  IF body->>'actual_return_at' IS NOT NULL$e$,
   $e$ IF p_entity='absence' THEN
  IF body->>'type'='afastamento' OR nullif(body->>'time_bank_minutes','') IS NULL THEN body:=body||jsonb_build_object('time_bank_minutes',NULL);
  ELSIF (CASE WHEN body->>'time_bank_minutes' ~ '^[0-9]{1,5}$' AND nullif(body->>'ends_at','') IS NOT NULL THEN
    (body->>'time_bank_minutes')::integer NOT BETWEEN 1 AND least(14400,ceil(extract(epoch FROM (body->>'ends_at')::timestamptz-(body->>'starts_at')::timestamptz)/60))
   ELSE true END) THEN RAISE EXCEPTION 'HR_TIME_BANK_INVALID'; END IF;
  IF body->>'actual_return_at' IS NOT NULL$e$)
 ) v(old_text,new_text) LOOP
  IF length(body)-length(replace(body,edit.old_text,''))<>length(edit.old_text) THEN RAISE EXCEPTION 'TIME_BANK_COMMAND_DRIFT'; END IF;
  body:=replace(body,edit.old_text,edit.new_text);
 END LOOP;
 EXECUTE body;
END $patch$;

-- Saldo e abatimentos numa consulta só, sem os cartões inteiros: o saldo de cada cartão da folha atual, a data
-- até onde ele vale (fim do período ou a véspera da carga, o que vier antes) e o que foi lançado depois dela.
-- Mesma permissão de quem registra ausência e carrega a folha.
CREATE FUNCTION private.time_bank_v1() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.timecard_sector(); sheet record; cards jsonb; since date; launches jsonb;
BEGIN
 SELECT i.id,i.payload,coalesce(i.state->'links','{}'::jsonb) AS links,(i.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS loaded_on INTO sheet
  FROM public.hr_timecard_imports i WHERE i.sector_id=s AND i.status='current';
 IF NOT FOUND THEN RETURN jsonb_build_object('import',NULL,'links','{}'::jsonb,'cards','[]'::jsonb,'launches','[]'::jsonb); END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'code',c.code,'name',c.name,'balance',c.balance,'as_of',c.as_of)),'[]'::jsonb),min(c.as_of) INTO cards,since
 FROM (SELECT card->>'id' AS id,card#>>'{employee,code}' AS code,card#>>'{employee,name}' AS name,card#>'{totals,bank_balance}' AS balance,
   least(CASE WHEN card#>>'{period,to}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (card#>>'{period,to}')::date END,sheet.loaded_on-1) AS as_of
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(sheet.payload->'cards')='array' THEN sheet.payload->'cards' ELSE '[]'::jsonb END) card
  WHERE jsonb_typeof(card#>'{totals,bank_balance}')='number') c;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'employee_id',a.employee_id,'type',a.type,
   'day',(a.starts_at AT TIME ZONE 'America/Sao_Paulo')::date,'minutes',a.time_bank_minutes) ORDER BY a.starts_at,a.id),'[]'::jsonb) INTO launches
 FROM public.hr_absences a
 WHERE a.sector_id=s AND a.time_bank_minutes IS NOT NULL AND a.status IN('confirmed','closed')
  AND a.starts_at>=((since+1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
  AND private.hr_supervised_employee_in_sector(a.employee_id,s);
 RETURN jsonb_build_object('import',jsonb_build_object('id',sheet.id,'loaded_on',sheet.loaded_on),'links',sheet.links,'cards',cards,'launches',launches);
END $$;
REVOKE ALL ON FUNCTION private.time_bank_v1() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.time_bank_v1() TO authenticated;
CREATE FUNCTION public.get_time_bank_v1() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$ SELECT private.time_bank_v1() $$;
REVOKE ALL ON FUNCTION public.get_time_bank_v1() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.get_time_bank_v1() TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
