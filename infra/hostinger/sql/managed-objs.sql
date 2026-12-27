-- Gera (na ORIGEM) o DDL de objetos que o app criou DENTRO dos schemas gerenciados (auth, storage, realtime) e que o
-- pg_dump dos schemas do app não carrega: gatilhos, políticas, RLS ligado e funções de propriedade do papel postgres.
-- A saída é SQL puro, aplicado no destino com ON_ERROR_STOP desligado: "already exists" = objeto padrão da plataforma.
-- Rodado por `leoflow migrate post` (psql -At). Cada linha termina em ponto e vírgula. A ordem importa (funções antes
-- dos gatilhos) e é garantida pelo ORDER BY. O destino aplica como superusuário: por isso cada função recriada volta a
-- ser do papel postgres (senão uma função SECURITY DEFINER passaria a rodar como superusuário).
select sql from (
  select 1 as ord, format('alter table %I.%I enable row level security;', n.nspname, c.relname) as sql
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('auth', 'storage', 'realtime') and c.relkind in ('r', 'p') and c.relrowsecurity
  union all
  select 1, format('alter table %I.%I force row level security;', n.nspname, c.relname)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('auth', 'storage', 'realtime') and c.relkind in ('r', 'p') and c.relforcerowsecurity
  union all
  select 2, pg_get_functiondef(p.oid) || ';'
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('auth', 'storage', 'realtime') and pg_get_userbyid(p.proowner) = 'postgres' and p.prokind in ('f', 'p')
  union all
  select 3, format('alter %s %s owner to postgres;', case p.prokind when 'p' then 'procedure' else 'function' end, p.oid::regprocedure)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('auth', 'storage', 'realtime') and pg_get_userbyid(p.proowner) = 'postgres' and p.prokind in ('f', 'p')
  union all
  select 4, pg_get_triggerdef(t.oid) || ';'
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    join pg_proc f on f.oid = t.tgfoid
   where n.nspname in ('auth', 'storage', 'realtime') and not t.tgisinternal
     -- só gatilhos do APP: os da plataforma (função de supabase_*_admin) já vêm com a versão do Storage/Realtime do destino,
     -- e recriar os da versão da origem poderia duplicar o processamento
     and pg_get_userbyid(f.proowner) not in ('supabase_admin', 'supabase_storage_admin', 'supabase_auth_admin', 'supabase_realtime_admin')
  union all
  select 5, format('create policy %I on %I.%I as %s for %s to %s%s%s;',
                   policyname, schemaname, tablename, permissive, cmd, array_to_string(roles, ', '),
                   case when qual is not null then ' using (' || qual || ')' else '' end,
                   case when with_check is not null then ' with check (' || with_check || ')' else '' end)
    from pg_policies
   where schemaname in ('auth', 'storage', 'realtime')
     and policyname <> 'lf_migracao_leitura_tmp'   -- política temporária da cópia do Storage: nunca vai para o destino
) x
order by ord;
