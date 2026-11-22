-- Data e hora de negócio em America/Sao_Paulo, não em UTC.
--
-- O banco roda em UTC. Estas funções usam current_date / now()::date como "hoje"
-- e to_char(now(), 'HH24:MI') como "agora" da fábrica: depois das 21h a data
-- virava o dia seguinte e a hora gravada saía 3h adiantada. Nenhuma delas usa
-- AT TIME ZONE nem cast para timestamp, então fixar o fuso da função muda só
-- esses cálculos (instantes timestamptz continuam iguais).
--
-- Os defaults de data das tabelas de leitura/coleta passam a usar a data local.
-- Verificado antes: 0 linhas com data divergente da data local de created_at.
alter function public.force_complete_piece_replacement_impl(uuid, text, jsonb) set timezone = 'America/Sao_Paulo';
alter function public.process_production_reading_impl(jsonb) set timezone = 'America/Sao_Paulo';
alter function public.register_independent_finish(jsonb) set timezone = 'America/Sao_Paulo';
alter function public.register_manual_quantitative_production_impl(jsonb) set timezone = 'America/Sao_Paulo';
alter function public.register_quality_rejection_impl(jsonb) set timezone = 'America/Sao_Paulo';
alter function public.register_reading_occurrence_impl(jsonb) set timezone = 'America/Sao_Paulo';
alter function public.register_traceability_rejection(jsonb) set timezone = 'America/Sao_Paulo';
alter function public.start_production_downtime_impl(jsonb) set timezone = 'America/Sao_Paulo';
alter function public.update_production_lot_status_safely_impl(uuid, text) set timezone = 'America/Sao_Paulo';

alter table public.production_stage_readings alter column date set default ((now() at time zone 'America/Sao_Paulo')::date);
alter table public.production_collection_events alter column date set default ((now() at time zone 'America/Sao_Paulo')::date);
alter table public.production_realtime_counters alter column date set default ((now() at time zone 'America/Sao_Paulo')::date);
