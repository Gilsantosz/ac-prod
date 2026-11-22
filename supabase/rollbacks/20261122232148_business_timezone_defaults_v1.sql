alter function public.force_complete_piece_replacement_impl(uuid, text, jsonb) reset timezone;
alter function public.process_production_reading_impl(jsonb) reset timezone;
alter function public.register_independent_finish(jsonb) reset timezone;
alter function public.register_manual_quantitative_production_impl(jsonb) reset timezone;
alter function public.register_quality_rejection_impl(jsonb) reset timezone;
alter function public.register_reading_occurrence_impl(jsonb) reset timezone;
alter function public.register_traceability_rejection(jsonb) reset timezone;
alter function public.start_production_downtime_impl(jsonb) reset timezone;
alter function public.update_production_lot_status_safely_impl(uuid, text) reset timezone;

alter table public.production_stage_readings alter column date set default current_date;
alter table public.production_collection_events alter column date set default current_date;
alter table public.production_realtime_counters alter column date set default current_date;
