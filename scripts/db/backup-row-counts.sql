-- Contagens usadas para provar que o backup restaura com os mesmos dados.
-- Só SELECT. Uma linha por tabela, em ordem fixa, para comparar com diff.
select 'auth.users=' || count(*) from auth.users
union all select 'public.profiles=' || count(*) from public.profiles
union all select 'public.operators=' || count(*) from public.operators
union all select 'public.production_orders=' || count(*) from public.production_orders
union all select 'public.production_lots=' || count(*) from public.production_lots
union all select 'public.production_pieces=' || count(*) from public.production_pieces
union all select 'public.production_tags=' || count(*) from public.production_tags
union all select 'public.production_entries=' || count(*) from public.production_entries
union all select 'public.production_stage_readings=' || count(*) from public.production_stage_readings
union all select 'public.production_events=' || count(*) from public.production_events
union all select 'public.replacement_orders=' || count(*) from public.replacement_orders
union all select 'public.pcp_import_rows=' || count(*) from public.pcp_import_rows
union all select 'public.promob_import_batches=' || count(*) from public.promob_import_batches
union all select 'public.system_audit_logs=' || count(*) from public.system_audit_logs;
