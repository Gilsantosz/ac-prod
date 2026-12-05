-- Remove a role temporária de migração da ORIGEM (rodar quando o rollback deixar de ser necessário
-- ou imediatamente após a janela, se a política for "sem credencial sobrando").
-- Termina sessões abertas da role e a remove. Idempotente.
-- Depois do congelamento toda sessão nova nasce somente-leitura: este SET vale só para esta sessão.
set default_transaction_read_only = off;
select pg_terminate_backend(pid) from pg_stat_activity where usename = 'lf_migrator';
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'lf_migrator') then
    execute 'reassign owned by lf_migrator to postgres';   -- no-op (a role não possui objetos), mas limpa dependências
    execute 'drop owned by lf_migrator';
    execute 'drop role lf_migrator';
  end if;
end $$;
select count(*) as lf_migrator_restantes from pg_roles where rolname = 'lf_migrator';   -- esperado 0
