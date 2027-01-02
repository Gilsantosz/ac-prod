#!/usr/bin/env bash
# lib.sh - funções comuns dos scripts do kit Leo Flow (carregado com `source`, nunca executado).
# Regras: nada aqui imprime segredo; valores sensíveis só trafegam por variável de ambiente, arquivo 0600 ou stdin.
# shellcheck shell=bash

# Instância: "prod" (padrão, a produção) ou "teste" (ambiente de teste no MESMO servidor, isolado: pasta, rede,
# contêineres, segredos e spool próprios; sem portas publicadas; a rota pública passa pelo Caddy da produção).
# Um job escolhe a instância com LF_INSTANCE=teste no environment; sem ela tudo continua apontando para a produção.
LF_INSTANCE=${LF_INSTANCE:-prod}
# Um processo que troca de instância (ex.: `leoflow` da produção chamando `leoflow-teste`) herda as variáveis
# exportadas da outra: sem isto o teste rodava em /docker/supabase (incidente de 02/01/2027). Valores explícitos
# só valem na mesma instância em que foram calculados.
if [ -n "${LF_LIB_INSTANCE:-}" ] && [ "$LF_LIB_INSTANCE" != "$LF_INSTANCE" ]; then
  unset LF_STACK LF_ETC LF_WORK LF_SPOOL LF_VAR LF_CT LF_NET LF_API_LOCAL
fi
case $LF_INSTANCE in
  prod)  _lf_stack=/docker/supabase       _lf_etc=/etc/leoflow       _lf_ct=supabase _lf_var=/var/lib/leoflow       _lf_sub= ;;
  teste) _lf_stack=/docker/supabase-teste _lf_etc=/etc/leoflow-teste _lf_ct=lfteste  _lf_var=/var/lib/leoflow-teste _lf_sub=/teste ;;
  *) printf 'LF_INSTANCE inválida: %s (use prod ou teste)\n' "$LF_INSTANCE" >&2; exit 2 ;;
esac
LF_HOME=${LF_HOME:-/opt/leoflow}
LF_STACK=${LF_STACK:-$_lf_stack}
LF_ETC=${LF_ETC:-$_lf_etc}
LF_LOGS=${LF_LOGS:-$LF_HOME/logs}
LF_WORK=${LF_WORK:-$LF_HOME$_lf_sub/work}
LF_SPOOL=${LF_SPOOL:-$LF_HOME$_lf_sub/wal-spool}
LF_VAR=${LF_VAR:-$_lf_var}
LF_CT=${LF_CT:-$_lf_ct}
LF_LIB_INSTANCE=$LF_INSTANCE
export LF_INSTANCE LF_LIB_INSTANCE LF_HOME LF_STACK LF_ETC LF_LOGS LF_WORK LF_SPOOL LF_VAR LF_CT
# trava: a instância de teste NUNCA opera na pasta da produção
if [ "$LF_INSTANCE" != prod ] && [ "$LF_STACK" = "${LF_PROD_STACK:-/docker/supabase}" ]; then
  printf 'recusado: instância %s apontando para a pasta da produção (%s)\n' "$LF_INSTANCE" "$LF_STACK" >&2; exit 2
fi
# Pilha da produção (o Caddy dela é a porta de entrada das duas instâncias)
LF_PROD_STACK=${LF_PROD_STACK:-/docker/supabase}
LF_PROD_CADDY=${LF_PROD_CADDY:-supabase-caddy}
# ct SERVIÇO -> nome do contêiner nesta instância (prod: supabase-db, supabase-edge-functions; teste: lfteste-db, ...)
ct() { printf '%s-%s' "$LF_CT" "$1"; }

log()  { printf '%s [%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${LF_TAG:-leoflow}" "$*" >&2; }
warn() { log "AVISO: $*"; }
die()  { log "ERRO: $*"; exit 1; }
need_root() { [ "$(id -u)" -eq 0 ] || die "rode como root"; }
have() { command -v "$1" >/dev/null 2>&1; }

# public_a HOST -> 1º IPv4 no DNS PÚBLICO (o /etc/hosts do Ubuntu mapeia o próprio hostname para 127.0.1.1 e engana o getent)
public_a() {
  local a=""
  if have dig; then a=$(dig +short +time=3 +tries=2 A "$1" @1.1.1.1 2>/dev/null | grep -E '^[0-9]+(\.[0-9]+){3}$' | tail -1 || true); fi
  [ -n "$a" ] || a=$(getent ahostsv4 "$1" | awk '$1 !~ /^127\./ {print $1; exit}' || true)
  printf '%s' "$a"
}

# env_get ARQUIVO CHAVE -> imprime o valor (sem aspas externas) ou nada
env_get() {
  local f=$1 k=$2 v
  [ -r "$f" ] || return 0
  v=$(awk -v k="$k" 'index($0,k"=")==1 {sub(/^[^=]*=/,""); print; exit}' "$f")
  case $v in \"*\") v=${v#\"}; v=${v%\"};; \'*\') v=${v#\'}; v=${v%\'};; esac
  printf '%s' "$v"
}

# env_set ARQUIVO CHAVE VALOR -> troca ou acrescenta (o valor viaja por variável de ambiente, não por argv do awk)
env_set() {
  local f=$1 tmp
  [ -e "$f" ] || { : >"$f"; chmod 600 "$f"; }
  tmp=$(mktemp "$f.XXXXXX")
  K=$2 V=$3 awk 'BEGIN{k=ENVIRON["K"]; v=ENVIRON["V"]; d=0}
    index($0,k"=")==1 {print k"="v; d=1; next} {print}
    END{if(!d) print k"="v}' "$f" >"$tmp"
  chmod --reference="$f" "$tmp"
  mv "$tmp" "$f"
}

# env_del ARQUIVO CHAVE -> remove a linha CHAVE=... (se existir)
env_del() {
  local f=$1 tmp
  [ -e "$f" ] || return 0
  tmp=$(mktemp "$f.XXXXXX")
  K=$2 awk 'BEGIN{k=ENVIRON["K"]} index($0,k"=")!=1 {print}' "$f" >"$tmp"
  chmod --reference="$f" "$tmp"
  mv "$tmp" "$f"
}

# load_env ARQUIVO -> exporta KEY=VAL (sem eval; aceita valores com $, aspas e espaços)
load_env() {
  local f=$1 line k v
  [ -r "$f" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    case $line in ''|'#'*) continue;; esac
    k=${line%%=*}; v=${line#*=}
    [[ $k =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    case $v in \"*\") v=${v#\"}; v=${v%\"};; \'*\') v=${v#\'}; v=${v%\'};; esac
    export "$k=$v"
  done <"$f"
}

load_leoflow_env() {
  load_env "$LF_HOME/VERSIONS"
  load_env "$LF_ETC/install.env"
  load_env "$LF_ETC/secrets.env"
  # gateway "local" da instância: a produção publica o Envoy em 127.0.0.1:8000; o teste não publica porta nenhuma
  # e é alcançado pela própria URL pública (Caddy da produção). NUNCA usar 127.0.0.1:8000 fora da produção.
  if [ "$LF_INSTANCE" = prod ]; then LF_API_LOCAL=${LF_API_LOCAL:-http://127.0.0.1:8000}
  else LF_API_LOCAL=${LF_API_LOCAL:-https://${LF_API_DOMAIN:-sem-dominio.invalid}}; fi
  export LF_API_LOCAL
}

# Compose do projeto (arquivo único renderizado por `leoflow stack render`)
# -p explícito: o docker-compose.yml oficial fixa "name: supabase"; cada instância tem o SEU projeto e nunca enxerga
# (nem apaga como órfãos) os contêineres da outra
lf_project() { if [ "$LF_INSTANCE" = prod ]; then printf supabase; else printf 'supabase-%s' "$LF_INSTANCE"; fi; }
compose() { (cd "$LF_STACK" && docker compose -p "$(lf_project)" --project-directory "$LF_STACK" -f "$LF_STACK/docker-compose.yaml" "$@"); }

# Cliente PG17 da própria imagem do servidor (o host não tem psql). Variáveis PG* passam do ambiente.
# Uso: PGHOST=... PGUSER=... PGPASSWORD=... pg17 pg_dump -Fd -f "$LF_WORKC/dump" ...   ($LF_WORKC = $LF_WORK dentro do contêiner)
# LF_NATIVE=1 (somente testes locais) usa os binários do próprio host em $LF_PGBIN.
pg17() {
  local tool=$1; shift
  mkdir -p "$LF_WORK"
  if [ "${LF_NATIVE:-0}" = 1 ]; then "${LF_PGBIN:-/usr/lib/postgresql/16/bin}/$tool" "$@"; return; fi
  load_env "$LF_HOME/VERSIONS"
  docker run --rm -i --user 0:0 --network "${LF_NET:-$(basename "$LF_STACK")_default}" \
    -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE -e PGAPPNAME -e PGOPTIONS -e PGCONNECT_TIMEOUT \
    -v "$LF_WORK:/work" --entrypoint "$tool" "$PG_IMAGE" "$@"
}
if [ "${LF_NATIVE:-0}" = 1 ]; then LF_WORKC=$LF_WORK; else LF_WORKC=/work; fi

# psql no Postgres NOVO como superusuário local (socket do contêiner, sem senha); aceita SQL no stdin
psql_new() { docker exec -i "$(ct db)" psql -U supabase_admin -d "${LF_DB:-postgres}" -X -v ON_ERROR_STOP=1 "$@"; }

# psql na ORIGEM (projeto gerenciado) com a role temporária de leitura. Credenciais vêm de secrets.env.
psql_src() {
  PGHOST=$SRC_DB_HOST PGPORT=${SRC_DB_PORT:-5432} PGUSER=$SRC_DB_USER PGPASSWORD=$SRC_DB_PASSWORD \
  PGDATABASE=${SRC_DB_NAME:-postgres} PGSSLMODE=require PGAPPNAME=leoflow-migrate \
    pg17 psql -X -v ON_ERROR_STOP=1 "$@"
}

# Alerta no Telegram (token por stdin via curl -K, nunca em argv). Sem token configurado: só registra.
lf_notify() {
  local msg=$1
  log "ALERTA: $msg"
  [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_CHAT_ID:-}" ] || return 0
  printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$TELEGRAM_BOT_TOKEN" |
    curl -sS -m 20 -K - --data-urlencode "chat_id=$TELEGRAM_CHAT_ID" \
      --data-urlencode "text=[leoflow $(hostname -s)] $msg" -o /dev/null || true
}

# rclone com o remote R2 configurado só por variáveis de ambiente (nada em arquivo de configuração)
r2_env() {
  : "${R2_ACCOUNT_ID:?R2_ACCOUNT_ID ausente}" "${R2_ACCESS_KEY_ID:?R2_ACCESS_KEY_ID ausente}" \
    "${R2_SECRET_ACCESS_KEY:?R2_SECRET_ACCESS_KEY ausente}" "${R2_BUCKET:?R2_BUCKET ausente}"
  export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_ENV_AUTH=false
  export RCLONE_CONFIG_R2_ACCESS_KEY_ID=$R2_ACCESS_KEY_ID RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=$R2_SECRET_ACCESS_KEY
  export RCLONE_CONFIG_R2_ENDPOINT="https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com" RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
}
r2_path() { printf 'R2:%s/%s/%s' "$R2_BUCKET" "${R2_PREFIX:-prod}" "$1"; }
# proxy_domains CSV -> "host1, host2[, <ip>.sslip.io]" (Caddy). O 1º continua o oficial; o sslip.io é só o plano B de DNS.
proxy_domains() {
  local list=$1 ip sl
  if [ "${LF_SSLIP_FALLBACK:-1}" = 1 ]; then
    ip=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src")print $(i+1)}')
    sl=${ip//./-}.sslip.io
    case ",$list," in *",$sl,"*|",,") ;; *) [ -z "$ip" ] || list="$list,$sl" ;; esac
  fi
  printf '%s' "${list//,/, }"
}
# R2 é opcional no fim de semana da virada (a origem gerenciada intacta é o plano B): sem ele, backup e WAL ficam só locais.
r2_ready() { [ -n "${R2_ACCOUNT_ID:-}" ] && [ -n "${R2_ACCESS_KEY_ID:-}" ] && [ -n "${R2_SECRET_ACCESS_KEY:-}" ] && [ -n "${R2_BUCKET:-}" ]; }
# identificador do cluster: cada `migrate reset` cria um cluster novo e os nomes de WAL recomeçam do 1; separar por cluster
# evita misturar o WAL do ensaio com o da produção no R2
pg_sysid() { docker exec "$(ct db)" psql -U supabase_admin -d postgres -Atc "select system_identifier from pg_control_system()" 2>/dev/null; }

# Trava de execução única (uma por nome)
lf_lock() { exec {LF_LOCKFD}>"/run/lock/leoflow-$1.lock" && flock -n "$LF_LOCKFD" || die "já há outra execução de '$1'"; }
