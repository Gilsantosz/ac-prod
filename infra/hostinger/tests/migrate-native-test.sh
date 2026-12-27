#!/usr/bin/env bash
# Teste FUNCIONAL (local, PG16, sem Docker) da lógica de migração: dump/restore/COPY por interseção de colunas/impressão digital/
# reescrita de URL. Usa dois clusters Postgres já ligados: origem em 127.0.0.1:5441 e destino em 127.0.0.1:5442 (superusuário "postgres").
# Não cobre o que é específico do Supabase (Vault, pg_cron, pgmq, Storage): isso só é testável no ensaio real.
# Uso: LF_PGBIN=/usr/lib/postgresql/16/bin bash tests/migrate-native-test.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1
export LF_NATIVE=1 LF_PGBIN=${LF_PGBIN:-/usr/lib/postgresql/16/bin}
T=$(mktemp -d); export LF_HOME=$T/home LF_WORK=$T/work LF_LOGS=$T/logs LF_ETC=$T/etc LF_STACK=$T/stack
mkdir -p "$LF_HOME" "$LF_WORK" "$LF_LOGS" "$LF_ETC" "$LF_STACK/volumes/storage"
cp -r sql "$LF_HOME/sql"; cp VERSIONS "$LF_HOME/VERSIONS"
export SRC_DB_HOST=127.0.0.1 SRC_DB_PORT=5441 SRC_DB_USER=postgres SRC_DB_PASSWORD=x SRC_PROJECT_REF=abcdefgh SRC_SSLMODE=disable
export DST_HOST=127.0.0.1 DST_PORT=5442 DST_USER=postgres DST_PASSWORD=x LF_API_DOMAIN=api.exemplo.test MIG_RESTORE_ROLE=
P=$LF_PGBIN/psql
for port in 5441 5442; do
  $P -h 127.0.0.1 -p $port -U postgres -qAt -v ON_ERROR_STOP=1 <<'SQL'
drop schema if exists private cascade; drop schema if exists auth cascade; drop schema if exists storage cascade; drop schema if exists supabase_migrations cascade;
drop table if exists public.pecas cascade; drop table if exists public.lotes cascade;
create schema private; create schema auth; create schema storage; create schema supabase_migrations;
create table auth.users(id uuid primary key, email text, created_at timestamptz default now(), confirmed_at timestamptz generated always as (created_at) stored);
create table storage.buckets(id text primary key, name text, public bool default false);
create table storage.objects(id uuid primary key, bucket_id text references storage.buckets(id), name text, metadata jsonb);
create table public.lotes(id bigserial primary key, dono uuid references auth.users(id), nome text, extra text);
create table private.ws(id bigserial primary key, lote bigint references public.lotes(id), dado text);
create or replace function public.url_x() returns text language sql as $f$ select 'https://abcdefgh.supabase.co/functions/v1/x'::text $f$;
create or replace function public.url_ok(u text) returns boolean language sql as $f$ select u ~ '^https://[a-z0-9]+\.supabase\.co/' $f$;
SQL
done
# dados só na ORIGEM (colunas extras no destino de auth.users para testar a interseção)
$P -h 127.0.0.1 -p 5442 -U postgres -qAt -c "alter table auth.users add column novo_campo text"
$P -h 127.0.0.1 -p 5441 -U postgres -qAt -v ON_ERROR_STOP=1 <<'SQL'
insert into auth.users(id,email) select gen_random_uuid(), 'u'||g||'@x.test' from generate_series(1,50) g;
insert into storage.buckets values ('b1','b1',false),('b2','b2',true);
insert into storage.objects select gen_random_uuid(), 'b1', 'f'||g||'.jpg', jsonb_build_object('size', g) from generate_series(1,200) g;
insert into public.lotes(dono,nome,extra) select id, 'lote '||email, 'çã "aspas", vírgula' from auth.users;
insert into private.ws(lote,dado) select (g % 50)+1, repeat('x', 100) || g from generate_series(1,5000) g;
SQL
# ACL: papéis do Supabase; origem com padrão TRANCADO (sem anon) e destino com o padrão do init do Supabase (anon em tudo)
for port in 5441 5442; do
  $P -h 127.0.0.1 -p $port -U postgres -qAt -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, service_role;
drop table if exists public.acl_aberta, public.acl_padrao, public.acl_restrita, public.acl_coluna cascade;
drop function if exists public.acl_fn_publica(), public.acl_fn_fechada(), public.acl_fn_padrao();
drop type if exists public.acl_tipo cascade;
SQL
done
$P -h 127.0.0.1 -p 5442 -U postgres -qAt -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;
SQL
$P -h 127.0.0.1 -p 5441 -U postgres -qAt -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
alter default privileges for role postgres in schema public grant all on tables to authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to authenticated, service_role;
alter default privileges for role postgres in schema public grant execute on functions to service_role;
create table public.acl_padrao(id bigserial primary key);
create table public.acl_aberta(id int); grant select on public.acl_aberta to anon;
create table public.acl_restrita(id int); revoke all on public.acl_restrita from authenticated; grant select on public.acl_restrita to authenticated with grant option;
-- caso da virada de 05/12 (pcp_order_load_assignments): tabela fechada, authenticated só lê/escreve colunas com grant próprio
create table public.acl_coluna(id int, lote text, carga text, segredo text); revoke all on public.acl_coluna from authenticated;
grant select (id, lote, carga) on public.acl_coluna to authenticated; grant update (carga) on public.acl_coluna to authenticated;
create function public.acl_fn_padrao() returns int language sql as $f$ select 1 $f$;
create function public.acl_fn_fechada() returns int language sql as $f$ select 2 $f$; revoke execute on function public.acl_fn_fechada() from public;
create type public.acl_tipo as enum ('a', 'b');
create function public.acl_fn_tipo(x public.acl_tipo, y character varying) returns int language sql as $f$ select 4 $f$; revoke execute on function public.acl_fn_tipo(public.acl_tipo, varchar) from public; grant execute on function public.acl_fn_tipo(public.acl_tipo, varchar) to authenticated;
create function public.acl_fn_publica() returns int language sql as $f$ select 3 $f$; revoke execute on function public.acl_fn_fechada() from public; grant execute on function public.acl_fn_publica() to anon;
SQL
export LF_MIGRATE_SOURCE_ONLY=1
# shellcheck disable=SC1091
source bin/leoflow-migrate
ok() { printf 'OK    %s\n' "$*"; }
copy_table auth.users auth.users >/dev/null 2>&1 && ok "copy_table auth.users (interseção de colunas, coluna gerada ignorada)" || { echo "FALHA copy_table"; exit 1; }
copy_table storage.buckets storage.buckets >/dev/null 2>&1; copy_table storage.objects storage.objects >/dev/null 2>&1
[ "$(dq -c "select count(*) from storage.objects")" = 200 ] && ok "storage.objects 200 linhas" || { echo "FALHA objects"; exit 1; }
dump >/dev/null 2>&1 && ok "dump -Fd -j (schemas do app: $(app_schemas | paste -sd' ' -))" || { echo "FALHA dump"; exit 1; }
restore >/dev/null 2>"$T/restore.err" || true
[ "$(dq -c "select count(*) from private.ws")" = 5000 ] && ok "restore: private.ws 5000 linhas" || { echo "FALHA restore"; cat "$T/restore.err"; exit 1; }
[ "$(dq -c "select extra from public.lotes limit 1")" = 'çã "aspas", vírgula' ] && ok "texto com aspas/vírgula/acentos preservado" || echo "FALHA texto"
acl_n() { $P -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$1" -U postgres -qAt -c "select c.relname || ':' || coalesce((select string_agg(regexp_replace(a::text, '/.*$', ''), ',' order by a::text) from unnest(c.relacl) a), '-') from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname like 'acl_%' union all select p.proname || ':' || coalesce((select string_agg(regexp_replace(a::text, '/.*$', ''), ',' order by a::text) from unnest(p.proacl) a), '-') from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'acl_%' union all select 'padrao:' || d.defaclobjtype::text || ':' || (select string_agg(regexp_replace(a::text, '/.*$', ''), ',' order by a::text) from unnest(d.defaclacl) a) from pg_default_acl d where d.defaclnamespace = 'public'::regnamespace order by 1"; }
[ "$(dq -c "select count(*) from pg_class where relname = 'acl_padrao' and relacl::text like '%anon=%'")" = 1 ] && ok "cenário reproduzido: restore deixou anon na tabela que a origem não abre" || echo "AVISO: cenário de ACL não reproduziu"
acl_sync check 2>/dev/null && { echo "FALHA: acl-sync check não acusou diferença"; exit 1; } || ok "acl-sync check acusa ACL diferente da origem"
acl_sync 2>&1 | grep -q 'corrigidos' && ok "acl-sync aplicado" || { echo "FALHA acl-sync"; acl_sync; exit 1; }
acl_sync check 2>/dev/null && ok "acl-sync check: destino igual à origem" || { echo "FALHA: acl-sync check depois de corrigir"; acl_sync check; exit 1; }
if [ "$(acl_n 5441)" = "$(acl_n 5442)" ]; then ok "ACL normalizada de tabelas, funções e padrão do public idêntica nos dois lados"; else echo "FALHA ACL:"; diff <(acl_n 5441) <(acl_n 5442); exit 1; fi
acl_c() { $P -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$1" -U postgres -qAt -c "select c.relname || '.' || a.attname || ':' || (select string_agg(regexp_replace(x::text, '/.*$', ''), ',' order by x::text) from unnest(a.attacl) x) from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace = 'public'::regnamespace and c.relname like 'acl_%' and a.attnum > 0 and a.attacl is not null order by 1"; }
if [ -n "$(acl_c 5441)" ] && [ "$(acl_c 5441)" = "$(acl_c 5442)" ]; then ok "grants por COLUNA idênticos nos dois lados ($(acl_c 5442 | wc -l) colunas)"; else echo "FALHA ACL de coluna:"; diff <(acl_c 5441) <(acl_c 5442); exit 1; fi
dx -c "begin" -c "set local role authenticated" -c "select id, lote, carga from public.acl_coluna" -c "rollback" >/dev/null 2>&1 \
  && ok "authenticated lê as colunas liberadas (tabela fechada, grant por coluna)" || { echo "FALHA: authenticated sem leitura das colunas liberadas"; exit 1; }
dx -c "begin" -c "set local role authenticated" -c "select segredo from public.acl_coluna" -c "rollback" >/dev/null 2>&1 \
  && { echo "FALHA: authenticated lê coluna sem grant"; exit 1; } || ok "coluna sem grant continua fechada para authenticated"
INV=$T/inv; mkdir -p "$INV"
# fp_run usa as tabelas do app + auth/storage; cron/vault não existem no fixture, então só comparamos as tabelas
fp_run src >"$INV/s.txt" 2>/dev/null; fp_run dst >"$INV/d.txt" 2>/dev/null
if diff -q "$INV/s.txt" "$INV/d.txt" >/dev/null; then ok "impressão digital idêntica em $(wc -l <"$INV/s.txt") tabelas"; else echo "FALHA fingerprint:"; diff "$INV/s.txt" "$INV/d.txt"; exit 1; fi
$P -h 127.0.0.1 -p 5441 -U postgres -qAt -c "update private.ws set dado='mudou' where id=7"
fp_run src >"$INV/s2.txt" 2>/dev/null
diff -q "$INV/s2.txt" "$INV/d.txt" >/dev/null && { echo "FALHA: fingerprint não detectou alteração"; exit 1; } || ok "impressão digital detecta 1 linha alterada"
# reescrita de URL (somente a parte de funções; cron.job não existe no fixture)
dx -c "create schema if not exists cron" -c "create table if not exists cron.job(jobid int, jobname text, command text)" >/dev/null
rewrite_urls "$(old_url)" "$(new_url)" 2>&1 | grep -E 'reescrit|AINDA' || true
[ "$(dq -c "select public.url_x()")" = 'https://api.exemplo.test/functions/v1/x' ] && ok "URL da função reescrita para $(new_url)" || { echo "FALHA rewrite"; exit 1; }
# a validação por regex (*.supabase.co) passa a aceitar SÓ o host novo exato, não qualquer domínio
[ "$(dq -c "select public.url_ok('https://api.exemplo.test/x')::text || public.url_ok('https://apiXexemplo.test/x')::text || public.url_ok('https://evil.test/x')::text")" = truefalsefalse ] \
  && ok "regex de URL reescrita para o host novo exato (outro domínio continua recusado)" || { echo "FALHA regex"; dq -c "select pg_get_functiondef('public.url_ok(text)'::regprocedure)"; exit 1; }
# delta: linha de base e contagem de escritas feitas depois (insumo do rollback nível 2)
delta baseline >/dev/null 2>&1
dx -c "insert into private.ws(lote,dado) select 1, 'novo' from generate_series(1,25)" >/dev/null
sleep 2
[ "$(delta 2>/dev/null | awk '$2=="private.ws"{print $1}')" = 25 ] && ok "delta enxerga as 25 escritas feitas depois da linha de base" || { echo "FALHA delta"; delta; exit 1; }
echo "TESTE FUNCIONAL NATIVO: OK"
