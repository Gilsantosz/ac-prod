-- Inventário da ORIGEM (somente leitura; não imprime valores de segredos). Rodado por `leoflow migrate inventory`.
\pset pager off
\echo '== versão / tamanho'
select current_setting('server_version') as versao, pg_size_pretty(pg_database_size(current_database())) as tamanho, current_user as usuario,
       (select rolbypassrls from pg_roles where rolname = current_user) as bypassrls;
\echo '== schemas (tamanho)'
select n.nspname, pg_size_pretty(sum(pg_total_relation_size(c.oid))) as tamanho, count(*) filter (where c.relkind in ('r','p')) as tabelas
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname !~ '^(pg_|information_schema)' and c.relkind in ('r','p','m','i','S','t')
 group by 1 order by sum(pg_total_relation_size(c.oid)) desc;
\echo '== schemas de aplicação NÃO-padrão (entram no dump automaticamente)'
select nspname from pg_namespace
 where nspname !~ '^(pg_|information_schema)'
   and nspname not in ('auth','storage','realtime','vault','cron','pgmq','net','extensions','graphql','graphql_public','pgsodium','pgsodium_masks',
                       'supabase_functions','_realtime','_analytics','supavisor','pgbouncer','public','private','supabase_migrations','topology','tiger','tiger_data')
 order by 1;
\echo '== extensões (nome, versão, schema)'
select e.extname, e.extversion, n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace order by 1;
\echo '== roles próprios (fora do padrão Supabase)'
select rolname, rolcanlogin as login, rolinherit as inherit, rolconnlimit as connlimit, rolbypassrls as bypassrls
  from pg_roles
 where rolname !~ '^(pg_|supabase_|cli_login)' and rolname not in ('postgres','anon','authenticated','service_role','authenticator','dashboard_user','pgbouncer','lf_migrator','supabase_admin')
 order by 1;
\echo '== publicações'
select pubname, count(*) as tabelas from pg_publication_tables group by 1 order by 1;
\echo '== pg_cron (jobid, nome, agenda, ativo, usa http/vault)'
select jobid, jobname, schedule, active,
       (command ~* 'net\.http|http_post|http_get') as http, (command ~* 'vault|decrypted_secrets') as vault
  from cron.job order by jobid;
\echo '== Vault (apenas nomes; valores NUNCA são impressos)'
select name, length(decrypted_secret) as tamanho, (decrypted_secret ~* 'supabase\.co') as aponta_supabase_co from vault.decrypted_secrets order by 1;
\echo '== Vault: valores que são JWT (role/ref decodificados; o valor NÃO é impresso) -> trocados pelas chaves NOVAS na cópia'
select d.name, j.p->>'role' as role, j.p->>'ref' as ref
  from vault.decrypted_secrets d
  cross join lateral (select (convert_from(decode(rpad(translate(split_part(d.decrypted_secret,'.',2),'-_','+/'), ((length(split_part(d.decrypted_secret,'.',2))+3)/4)*4, '='), 'base64'), 'utf8'))::jsonb as p) j
 where d.decrypted_secret ~ '^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$' order by 1;
\echo '== cron.job com JWT embutido no comando (precisa de troca manual)'
select jobid, jobname from cron.job where command ~ 'eyJ[A-Za-z0-9_-]{10,}\.eyJ' order by 1;
\echo '== funções/trechos com supabase.co (precisam de reescrita)'
select p.oid::regprocedure::text as funcao from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname !~ '^(pg_|information_schema)' and p.prosrc ~* 'supabase\.co' order by 1;
\echo '== views com supabase.co'
select schemaname||'.'||viewname from pg_views where definition ~* 'supabase\.co' order by 1;
\echo '== configurações por banco/role (db_role_setting)'
select coalesce(r.rolname, '(todos)') as role, coalesce(d.datname, '(todos)') as banco, s
  from pg_db_role_setting rs left join pg_roles r on r.oid = rs.setrole left join pg_database d on d.oid = rs.setdatabase, unnest(rs.setconfig) s
 order by 1, 2;
\echo '== tabelas do auth com linhas (o kit copia só users e identities)'
select relname, n_live_tup from pg_stat_all_tables where schemaname = 'auth' and n_live_tup > 0 order by n_live_tup desc;
\echo '== Storage: buckets e objetos'
select b.id, b.public, count(o.id) as objetos, pg_size_pretty(coalesce(sum((o.metadata->>'size')::bigint), 0)) as tamanho
  from storage.buckets b left join storage.objects o on o.bucket_id = b.id group by 1, 2 order by 1;
\echo '== maiores tabelas'
select schemaname||'.'||relname as tabela, n_live_tup as linhas, pg_size_pretty(pg_total_relation_size(relid)) as tamanho
  from pg_stat_user_tables order by pg_total_relation_size(relid) desc limit 15;
