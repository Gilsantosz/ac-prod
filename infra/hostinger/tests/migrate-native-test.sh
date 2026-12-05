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
