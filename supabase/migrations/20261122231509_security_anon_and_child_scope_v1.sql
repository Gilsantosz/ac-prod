-- Fecha a porta de entrada pública e o último vazamento de leitura entre setores.
--
-- 1. O papel anon (qualquer um com a URL e a chave pública) tinha GRANT de
--    SELECT/INSERT/UPDATE/DELETE em ~75 tabelas e views do schema public. Só a RLS
--    impedia o acesso. Na prática anon só chama RPCs de verificação de release
--    (pg_stat_statements) e lê app_schema_releases. Revoga o resto e impede que
--    tabelas futuras recebam o GRANT automático do Supabase.
-- 2. current_profile_* devolvem o escopo do usuário logado; para anon não há
--    escopo. Ficam só para authenticated/service_role.
-- 3. Quatro tabelas filhas tinham SELECT true sem a política RESTRICTIVE de setor
--    que as demais têm. Elas passam a herdar a visibilidade da tabela pai, que já
--    é limitada por setor (a RLS do pai vale dentro da subconsulta).

-- 1 ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select format('%I.%I', n.nspname, c.relname) rel
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
  loop
    execute format('revoke all on %s from anon', r.rel);
  end loop;
end $$;

grant select on public.app_schema_releases to anon;

alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
do $$
begin
  alter default privileges for role supabase_admin in schema public revoke all on tables from anon;
  alter default privileges for role supabase_admin in schema public revoke all on sequences from anon;
exception when insufficient_privilege then
  raise notice 'default privileges de supabase_admin mantidos (sem permissão para alterar)';
end $$;

-- 2 ---------------------------------------------------------------------------
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('current_profile_has_unrestricted_entry_access', 'current_profile_readable_cell_names',
                         'current_profile_readable_lot_ids', 'current_profile_readable_order_ids',
                         'current_profile_readable_recorded_piece_ids')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

-- 3 ---------------------------------------------------------------------------
drop policy if exists parent_scope_read on public.customer_cover_events;
create policy parent_scope_read on public.customer_cover_events
  as restrictive for select to authenticated
  using (exists (select 1 from public.customer_covers c where c.id = customer_cover_events.cover_id));

drop policy if exists parent_scope_read on public.flow_exceptions;
create policy parent_scope_read on public.flow_exceptions
  as restrictive for select to authenticated
  using (exists (select 1 from public.production_pieces p where p.id = flow_exceptions.piece_id));

drop policy if exists parent_scope_read on public.package_items;
create policy parent_scope_read on public.package_items
  as restrictive for select to authenticated
  using (exists (select 1 from public.packages p where p.id = package_items.package_id));

drop policy if exists parent_scope_read on public.packing_scans;
create policy parent_scope_read on public.packing_scans
  as restrictive for select to authenticated
  using (exists (select 1 from public.packing_volumes v where v.id = packing_scans.volume_id));
