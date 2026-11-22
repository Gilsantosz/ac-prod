-- Rollback: devolve os GRANTs padrão do Supabase para anon, o EXECUTE das funções
-- current_profile_* e remove as políticas de escopo herdado. A RLS existente
-- continua valendo, como antes desta migração.
drop policy if exists parent_scope_read on public.customer_cover_events;
drop policy if exists parent_scope_read on public.flow_exceptions;
drop policy if exists parent_scope_read on public.package_items;
drop policy if exists parent_scope_read on public.packing_scans;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public'
              and p.proname in ('current_profile_has_unrestricted_entry_access', 'current_profile_readable_cell_names',
                                'current_profile_readable_lot_ids', 'current_profile_readable_order_ids',
                                'current_profile_readable_recorded_piece_ids') loop
    execute format('grant execute on function %s to public, anon', f.sig);
  end loop;
end $$;

grant all on all tables in schema public to anon;
grant all on all sequences in schema public to anon;
alter default privileges for role postgres in schema public grant all on tables to anon;
alter default privileges for role postgres in schema public grant all on sequences to anon;
