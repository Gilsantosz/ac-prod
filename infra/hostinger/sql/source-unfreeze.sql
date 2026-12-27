-- DESCONGELAR A ORIGEM (rollback nível 1: voltar para o projeto gerenciado SEM ter aberto o novo para usuários).
-- Executar pela conexão AUTORIZADA (papel postgres). Variável psql: :jobs = lista devolvida por source-freeze.sql, ex.: -v jobs='1,2,3'.
-- ATENÇÃO: se o novo servidor já recebeu escritas, NÃO use isto sozinho: veja "Rollback nível 2" no roteiro.
-- Depois do congelamento TODA sessão nova nasce somente-leitura: este SET (só desta sessão) vem primeiro, senão o ALTER falha.
-- Pelo MCP (execute_sql roda tudo numa transação, que já nasce somente-leitura depois do congelamento) vale o
-- `set transaction read write`, que precisa ser a 1ª instrução; no psql vale o SET da sessão logo abaixo.
set transaction read write;
set default_transaction_read_only = off;
do $$
declare r record;
begin
  begin execute format('alter database %I reset default_transaction_read_only', current_database());
  exception when others then raise notice 'unfreeze banco: %', sqlerrm; end;
  for r in select n from unnest(array['authenticator','authenticated','anon','service_role','supabase_auth_admin','supabase_storage_admin','postgres','mes_api']) as n loop
    -- mes_leitura fica de fora: já era somente-leitura por desenho antes do congelamento (não é do freeze)
    begin execute format('alter role %I reset default_transaction_read_only', r.n);
    exception when others then null; end;
  end loop;
end $$;
select cron.alter_job(jobid::bigint, active := true) from unnest(string_to_array(:'jobs', ',')) as jobid;
select jobid, jobname, active from cron.job order by jobid;
