-- CONGELAR A ORIGEM (projeto gerenciado) para a virada. Executar pela conexão AUTORIZADA (papel postgres) pela sessão que
-- opera; NÃO roda a partir do VPS (a role lf_migrator é somente leitura). Confirme com a coordenação antes: isto derruba o app.
-- Passos: (1) guarda a lista de jobs ativos e desliga todos; (2) novas sessões nascem somente-leitura; (3) derruba as sessões do app.
-- Depois confira no VPS: `leoflow migrate freeze-check`. Para desfazer: sql/source-unfreeze.sql com a lista de jobs devolvida em (1).

-- (1) lista dos jobs ativos (ANOTE o resultado; é a entrada do unfreeze)
select string_agg(jobid::text, ',' order by jobid) as jobs_ativos from cron.job where active;
select cron.alter_job(jobid, active := false) from cron.job where active;

-- (2) somente-leitura por padrão. Tenta no banco; se o postgres não for dono do banco, cai para o nível de role.
do $$
declare r record;
begin
  begin
    execute format('alter database %I set default_transaction_read_only = on', current_database());
    raise notice 'freeze: nivel BANCO aplicado';
  exception when insufficient_privilege then
    raise notice 'freeze: sem permissao no banco; aplicando por role';
    -- mes_leitura não entra: já é somente-leitura por desenho (o unfreeze não pode tirar isso dela)
    for r in select n from unnest(array['authenticator','authenticated','anon','service_role','supabase_auth_admin','supabase_storage_admin','postgres','mes_api']) as n loop
      begin execute format('alter role %I set default_transaction_read_only = on', r.n);
      exception when others then raise notice 'freeze: role % nao pode (%).', r.n, sqlerrm; end;
    end loop;
  end;
end $$;

-- (3) derruba sessões do app (mantém as da plataforma e a sua própria)
select count(*) as sessoes_derrubadas from (
  select pg_terminate_backend(pid) from pg_stat_activity
   where pid <> pg_backend_pid() and datname = current_database()
     and usename in ('authenticator','authenticated','anon','service_role','supabase_auth_admin','supabase_storage_admin','postgres','mes_api','mes_leitura')
) s;
