-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260728143030 / nome collection_hot_path_indexes. Registro histórico: NÃO reaplicar.

-- Keep collection writes and cell/lot refreshes on indexed foreign-key paths.
create index if not exists idx_collection_events_cell_id
  on public.production_collection_events (cell_id)
  where cell_id is not null;
create index if not exists idx_collection_events_operator_session_id
  on public.production_collection_events (operator_session_id)
  where operator_session_id is not null;
create index if not exists idx_collection_events_order_item_id
  on public.production_collection_events (order_item_id)
  where order_item_id is not null;
create index if not exists idx_collection_events_production_entry_id
  on public.production_collection_events (production_entry_id)
  where production_entry_id is not null;
create index if not exists idx_collection_events_production_order_id
  on public.production_collection_events (production_order_id)
  where production_order_id is not null;
create index if not exists idx_collection_events_reading_id
  on public.production_collection_events (reading_id)
  where reading_id is not null;
create index if not exists idx_lot_stage_aggregates_last_reading_id
  on public.production_lot_stage_aggregates (last_reading_id)
  where last_reading_id is not null;
create index if not exists idx_realtime_counters_lot_id
  on public.production_realtime_counters (lot_id)
  where lot_id is not null;
create index if not exists idx_realtime_counters_machine_id
  on public.production_realtime_counters (machine_id)
  where machine_id is not null;
