-- Remove a role temporária de migração da ORIGEM (rodar quando o rollback deixar de ser necessário
-- ou imediatamente após a janela, se a política for "sem credencial sobrando").
-- Termina sessões abertas da role e a remove. Idempotente.
select pg_terminate_backend(pid) from pg_stat_activity where usename = 'lf_migrator';
reassign owned by lf_migrator to postgres;   -- no-op (a role não possui objetos), mas limpa dependências
drop owned by lf_migrator;
drop role if exists lf_migrator;
