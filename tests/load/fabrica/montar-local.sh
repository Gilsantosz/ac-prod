#!/usr/bin/env bash
# Carrega no Supabase local (alvo "local", porta 18102) a estrutura, os cadastros e as filas copiados da produção,
# cria o administrador e grava a chave pública. Passo a passo em docs/runbooks/ensaio-de-carga.md.
# Espera ~/.leoflow/ao-vivo/sql/{estrutura,config,extras,filas}.sql. Só aceita banco local vazio e na versão da produção.
set -euo pipefail; umask 077
D=$HOME/.leoflow/ao-vivo; S=$D/sql; export PGPASSWORD=postgres
Q() { psql -h 127.0.0.1 -p 18102 -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 "$@"; }
# Versão diferente muda o plano das consultas: no 17.12 o histórico da coleta ficou 200 vezes mais lento que no 17.6.
[ "$(Q -At -c 'show server_version')" = "${VERSAO_PRODUCAO:-17.6}" ] || { echo "Versão diferente da produção; fixe em $D/supabase/.temp/postgres-version"; exit 1; }
[ "$(Q -At -c "select to_regclass('public.production_machines') is null")" = t ] || { echo "O banco local já está montado."; exit 1; }
Q -c "create extension if not exists pg_cron; create extension if not exists pg_net with schema extensions; create extension if not exists pgmq; create schema if not exists private; create schema if not exists sector_workspace;"
for r in mes_api mes_leitura; do Q -At -c "select 1 from pg_roles where rolname='$r'" | grep -q 1 || Q -c "create role $r nologin"; done
Q -f "$S/filas.sql" >/dev/null
# Nenhum endereço real: a cópia não conversa com produção nem com teste.
python3 scripts/ambiente-teste/montar-carga.py "$S/estrutura.sql" "$S/config.sql" "$S/extras.sql" 20261215 | sed 's/smnsihksrhzbkhcbdjfu\.supabase\.co/copia-local.invalid/g' >"$S/carga.sql"
Q --single-transaction -f "$S/carga.sql" >"$S/carga.log" 2>&1 || { grep -iE 'error|fatal' "$S/carga.log"; exit 1; }
for m in "$@"; do Q -f "$m" >/dev/null; echo "migração: $(basename "$m")"; done
senha="Lf-$(openssl rand -base64 12 | tr -d '/+=')"
printf 'Site: http://127.0.0.1:4181\nLogin: aovivo@leoflow.local\nSenha: %s\n' "$senha" >"$HOME/.leoflow/acesso-ao-vivo.txt"
hash=$(Q -At -v s="$senha" <<<"select extensions.crypt(:'s', extensions.gen_salt('bf',10));")
Q -v email=aovivo@leoflow.local -v nome='Administrador ao vivo' -v hash="$hash" -f scripts/ambiente-teste/criar-usuario.sql >/dev/null
Q -c 'analyze' >/dev/null
npx supabase status -o env --workdir "$D" 2>/dev/null | grep -E '^ANON_KEY=' | tr -d '"' >"$D/publico.env"
echo "Pronto: $(Q -At -c 'select count(*) from public.production_machines') máquinas, login em ~/.leoflow/acesso-ao-vivo.txt"
