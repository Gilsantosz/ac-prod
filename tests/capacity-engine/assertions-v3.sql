-- Verificações da etapa 3 (cópia e sincronia das ausências antigas). Roda depois da migração v3, que já fez a cópia inicial.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

DO $$ DECLARE a record; BEGIN
  ASSERT public.get_capacity_engine_release_state()->>'release_version' = '20261211_capacity_engine_absences_v3', 'versão';
  ASSERT (public.get_capacity_engine_release_state()->>'schema_ready')::boolean, 'schema_ready v3';
  ASSERT NOT has_function_privilege('authenticated', 'private.cap_sync_legacy_absences(text)', 'EXECUTE'), 'authenticated roda a cópia';
  ASSERT NOT has_function_privilege('anon', 'public.cap_calendar_v1(date,date)', 'EXECUTE'), 'anon lê o calendário';
  ASSERT (SELECT count(*) FROM public.cap_absences WHERE source LIKE 'legado:%') = 8, 'copiadas: '
    || (SELECT string_agg(source_key, ', ') FROM public.cap_absences WHERE source LIKE 'legado:%');
  -- repetir a cópia não duplica nem muda nada
  ASSERT private.cap_sync_legacy_absences() @> '{"created":0,"updated":0,"unchanged":8,"skipped_without_operator":2}', 'idempotente: ' || private.cap_sync_legacy_absences()::text;

  SELECT * INTO a FROM public.cap_absences WHERE source_key = 'hr_vacation_requests:70000000-0000-0000-0000-000000000001';
  ASSERT a.kind = 'ferias' AND a.status = 'confirmada' AND a.days = 5 AND a.approved_at IS NOT NULL
    AND a.period = tstzrange('2027-05-03 00:00-03', '2027-05-08 00:00-03'), 'férias aprovadas: ' || row_to_json(a)::text;
  ASSERT (SELECT status FROM public.cap_absences WHERE source_key = 'hr_vacation_requests:70000000-0000-0000-0000-000000000002') = 'previa', 'rascunho vira prévia';
  ASSERT (SELECT status FROM public.cap_absences WHERE source_key = 'hr_vacation_requests:70000000-0000-0000-0000-000000000003') = 'cancelada', 'recusada vira cancelada';
  ASSERT NOT EXISTS (SELECT 1 FROM public.cap_absences WHERE source_key LIKE '%70000000-0000-0000-0000-000000000004'), 'operador de outro setor';
  SELECT * INTO a FROM public.cap_absences WHERE source_key = 'hr_absences:71000000-0000-0000-0000-000000000002';
  ASSERT a.kind = 'afastamento' AND upper(a.period) = lower(a.period) + interval '365 days' AND a.note LIKE 'Sem data de retorno%', 'afastamento aberto';
  SELECT * INTO a FROM public.cap_absences WHERE source_key = 'manual_daily_report_absences:72000000-0000-0000-0000-000000000001';
  ASSERT a.operator_id = 'a0000000-0000-0000-0000-00000000000a' AND a.kind = 'atestado' AND a.note IS NULL
    AND a.period = tstzrange('2027-05-12 00:00-03', '2027-05-13 00:00-03'), 'atestado pelo nome, sem justificativa: ' || row_to_json(a)::text;
  SELECT * INTO a FROM public.cap_absences WHERE source_key = 'manual_daily_report_absences:72000000-0000-0000-0000-000000000002';
  ASSERT a.status = 'cancelada' AND a.note LIKE 'Sobreposta%', 'sobreposição: ' || row_to_json(a)::text;
  ASSERT NOT EXISTS (SELECT 1 FROM public.cap_absences WHERE source_key LIKE '%72000000-0000-0000-0000-000000000003'), 'nome desconhecido fica de fora';
  SELECT * INTO a FROM public.cap_absences WHERE source_key = 'manual_daily_report_absences:72000000-0000-0000-0000-000000000004';
  ASSERT a.kind = 'falta_parcial' AND upper(a.period) - lower(a.period) = interval '2 hours'
    AND (lower(a.period) AT TIME ZONE 'America/Sao_Paulo')::time = coalesce((SELECT starts FROM public.cap_shift_templates
      WHERE sector_id = '11111111-1111-1111-1111-111111111111' AND code = 'T2'), '14:30'), 'falta parcial no início do turno: ' || row_to_json(a)::text;
END $$;

-- Sincronia pelos gatilhos: a tela antiga continua gravando e a cópia acompanha.
UPDATE public.hr_vacation_requests SET status = 'approved' WHERE id = '70000000-0000-0000-0000-000000000002';
DELETE FROM public.hr_absences WHERE id = '71000000-0000-0000-0000-000000000001';
INSERT INTO public.hr_absences(id, sector_id, employee_id, starts_at, ends_at, type, status) VALUES
  ('71000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000b', '2027-05-20 06:00-03', '2027-05-20 08:00-03', 'falta_parcial', 'confirmed');
DO $$ BEGIN
  ASSERT (SELECT status || '/' || revision FROM public.cap_absences WHERE source_key = 'hr_vacation_requests:70000000-0000-0000-0000-000000000002') = 'confirmada/2', 'aprovação acompanha';
  ASSERT (SELECT status FROM public.cap_absences WHERE source_key = 'hr_absences:71000000-0000-0000-0000-000000000001') = 'cancelada', 'apagada cancela';
  ASSERT EXISTS (SELECT 1 FROM public.cap_absences WHERE source_key = 'hr_absences:71000000-0000-0000-0000-000000000003' AND kind = 'falta_parcial'), 'nova entra';
END $$;

-- Editada no calendário novo, a ausência não é mais sobrescrita pela tela antiga.
SET request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
SET test.sector = '11111111-1111-1111-1111-111111111111';
SET test.perms = '{"view_capacity":true,"manage_hr_records":true,"manage_schedules":true,"approve_vacations":true,"manage_configuration":true}';
SET ROLE authenticated;
DO $$ DECLARE r jsonb; c jsonb; dd jsonb; BEGIN
  r := public.cap_command_v1('00000000-0000-0000-0000-0000000000e1', 'absence', 'save',
    jsonb_build_object('id', (SELECT x->>'id' FROM jsonb_array_elements(public.cap_calendar_v1('2027-05-12','2027-05-12')->'absences') x
      WHERE x->>'kind' = 'atestado'), 'note', 'Conferido no calendário'), 1);
  ASSERT (r->'record'->>'revision')::int = 2, 'editou: ' || r::text;
  c := public.cap_calendar_v1('2027-05-01', '2027-05-31');
  ASSERT (SELECT bool_and((x->>'imported')::boolean) FROM jsonb_array_elements(c->'absences') x), 'origem legado';
  ASSERT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(c->'absences') x WHERE x->>'status' = 'cancelada'), 'canceladas fora do calendário';
  SELECT d INTO dd FROM jsonb_array_elements(public.cap_calendar_v1('2026-12-16','2026-12-16')->'days') d WHERE d->>'shift_code' = 'T1';
  ASSERT dd ? 'nominal_line' AND dd ? 'target_line' AND (dd->>'nominal_line')::numeric >= (dd->>'line_capacity')::numeric, 'linhas do dia: ' || dd::text;
END $$;
RESET ROLE;
UPDATE private.manual_daily_report_absences SET ended_on = '2027-05-14' WHERE id = '72000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  ASSERT (SELECT note || '/' || revision FROM public.cap_absences WHERE source_key = 'manual_daily_report_absences:72000000-0000-0000-0000-000000000001')
    = 'Conferido no calendário/2', 'editada não é sobrescrita';
  ASSERT private.cap_sync_legacy_absences() @> '{"kept_edited":1}', 'conta a editada';
END $$;
SELECT 'capacity-engine v3: todas as verificações passaram' AS ok;
