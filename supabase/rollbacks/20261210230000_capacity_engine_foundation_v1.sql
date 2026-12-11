-- Reversão da etapa 1 do motor de capacidade (20261210230000_capacity_engine_foundation_v1).
-- Remove só objetos cap_* criados por ela. Nenhuma tela atual depende deles.
-- Atenção: apaga os dados gravados nas tabelas cap_* (configuração, escala, ausências novas).
-- Antes de rodar depois da etapa 2, faça um backup (leoflow backup daily) e confirme que é isso que se quer.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';

DROP FUNCTION IF EXISTS public.get_capacity_engine_release_state();
DROP FUNCTION IF EXISTS public.cap_simulate_v1(date, date, jsonb, jsonb);
DROP FUNCTION IF EXISTS public.cap_calendar_v1(date, date);
DROP FUNCTION IF EXISTS public.cap_board_v1(date, text);
DROP FUNCTION IF EXISTS public.cap_setup_v1(uuid, jsonb);
DROP FUNCTION IF EXISTS public.cap_command_v1(uuid, text, text, jsonb, integer);
DROP FUNCTION IF EXISTS private.cap_command(uuid, uuid, text, text, jsonb, integer);
DROP FUNCTION IF EXISTS private.cap_suggest(uuid, date, text, jsonb, jsonb);
DROP FUNCTION IF EXISTS private.cap_line(uuid, date, date, jsonb, jsonb);
DROP FUNCTION IF EXISTS private.cap_compute(uuid, date, date, jsonb);
DROP FUNCTION IF EXISTS private.cap_shift_windows(uuid, date, date);
DROP FUNCTION IF EXISTS private.cap_machine_in_sector(uuid, uuid);
DROP FUNCTION IF EXISTS private.cap_require(uuid, text);
DROP FUNCTION IF EXISTS private.cap_permissions(uuid);
DROP FUNCTION IF EXISTS private.cap_unit(text);

DROP TABLE IF EXISTS private.cap_record_revisions;
DROP TABLE IF EXISTS private.cap_command_receipts;
DROP TABLE IF EXISTS public.cap_daily_snapshot;
DROP TABLE IF EXISTS public.cap_scenarios;
DROP TABLE IF EXISTS public.cap_reallocations;
DROP TABLE IF EXISTS public.cap_absences;
DROP TABLE IF EXISTS public.cap_staffing;
DROP TABLE IF EXISTS public.cap_skills;
DROP TABLE IF EXISTS public.cap_calendar_exceptions;
DROP TABLE IF EXISTS public.cap_machines;
DROP TABLE IF EXISTS public.cap_machine_types;
DROP TABLE IF EXISTS public.cap_shift_templates;
DROP TABLE IF EXISTS public.cap_settings;
