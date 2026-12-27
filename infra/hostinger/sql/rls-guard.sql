-- Guarda contra CÓPIA SILENCIOSAMENTE INCOMPLETA: lista tabelas com RLS que a role atual NÃO consegue ler por inteiro.
-- Esperado: nenhuma linha. (BYPASSRLS ou ser dono sem FORCE ROW LEVEL SECURITY ignora as políticas.)
select n.nspname || '.' || c.relname as tabela_filtrada_por_rls
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where c.relkind in ('r', 'p')
   and n.nspname !~ '^(pg_|information_schema)'
   and c.relrowsecurity
   and not (select rolbypassrls from pg_roles where rolname = current_user)
   and (c.relforcerowsecurity or not pg_has_role(current_user, c.relowner, 'USAGE'))
 order by 1;
