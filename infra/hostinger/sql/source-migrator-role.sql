-- Role TEMPORÁRIA de leitura na ORIGEM (projeto gerenciado) para a migração. Executar pela conexão autorizada
-- (papel postgres do projeto), UMA vez, ANTES do ensaio. A senha é gerada na hora pela sessão e passada como
-- variável psql (-v pw=...) ou, pelo `execute_sql` do MCP (sem variáveis do psql), trocando :'pw' pelo literal; nunca escrita em arquivo. Remover ao final: sql/source-migrator-drop.sql.
--
-- Por que BYPASSRLS: o pg_dump liga row_security=off; numa tabela com RLS a role sem BYPASSRLS recebe erro (pg_dump) ou,
-- pior, LINHAS A MENOS em COPY/SELECT comuns (cópia silenciosamente incompleta). `migrate preflight` falha se sobrar
-- alguma tabela com RLS visível a esta role.
--
-- Se o `postgres` do projeto NÃO puder conceder BYPASSRLS (A CONFIRMAR: ele tem CREATEROLE e, no PG16+, só concede
-- atributos que ele próprio possui; veja o teste no fim), use a alternativa B: tornar a role MEMBRO do dono das tabelas.
-- Membro com herança conta como dono para o RLS (dono sem FORCE ROW LEVEL SECURITY ignora as políticas), e o
-- `--role=postgres` do pg_dump não é necessário.

-- ---------- principal ----------
create role lf_migrator login password :'pw' nosuperuser nocreatedb nocreaterole noreplication connection limit 8;
alter role lf_migrator set statement_timeout = '0';
alter role lf_migrator set idle_in_transaction_session_timeout = '0';
alter role lf_migrator set default_transaction_read_only = on;     -- trava de segurança: sem escrita por engano
grant pg_read_all_data to lf_migrator;                              -- SELECT em tudo (inclui schemas auth/storage/private)
-- (pg_read_all_settings: o postgres do gerenciado NÃO pode conceder, "Only roles with the ADMIN option"; não faz falta ao dump)
alter role lf_migrator bypassrls;                                   -- ver "Por que BYPASSRLS" acima

-- ---------- Vault: leitura dos segredos descriptografados (confirmado no gerenciado em 05/12: 13 segredos legíveis) ----------
grant usage on schema vault to lf_migrator;
grant select on vault.decrypted_secrets to lf_migrator;
-- a view descriptografa chamando esta função (dono supabase_admin); sem o EXECUTE o SELECT falha com
-- "permission denied for function _crypto_aead_det_decrypt". O postgres do gerenciado tem grant option nela.
grant execute on function vault._crypto_aead_det_decrypt(bytea,bytea,bigint,bytea,bytea) to lf_migrator;

-- ---------- alternativa B (só se `alter role ... bypassrls` falhar) ----------
-- grant postgres to lf_migrator;                                   -- herda o papel dono das tabelas do app
-- (tabelas de auth/storage pertencem a supabase_auth_admin/supabase_storage_admin: conceder também, se o postgres puder:)
-- grant supabase_auth_admin to lf_migrator; grant supabase_storage_admin to lf_migrator;

-- ---------- conferência (rodar como a própria lf_migrator; deve dar "true" e lista VAZIA) ----------
-- select rolbypassrls from pg_roles where rolname = current_user;
-- select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
--  where c.relkind in ('r','p') and c.relrowsecurity and not (select rolbypassrls from pg_roles where rolname = current_user)
--    and not pg_has_role(current_user, c.relowner, 'USAGE');
