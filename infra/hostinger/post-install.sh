#!/usr/bin/env bash
# =====================================================================================================
# Leo Flow - post-install da Hostinger (KVM 4, Ubuntu 24.04): constrói o Supabase self-hosted do zero.
#
# ARQUIVO GERADO por infra/hostinger/build-post-install.sh a partir de installer.sh + bin/ + compose/ + sql/.
# NÃO edite o post-install.sh à mão: edite os fontes e rode o gerador (o teste `run-tests.sh` acusa divergência).
#
# O que faz (idempotente: pode rodar de novo; nunca recria segredos nem apaga dados):
#   1 base do SO (apt, fuso, swap, sysctl, atualizações automáticas)   2 usuário admin + SSH + ufw + fail2ban
#   3 Docker + rclone + age (versões e sha256 fixos)                    4 Supabase self-hosted (tag/commit fixos)
#   5 segredos GERADOS AQUI (nenhum segredo vem deste script)           6 pilha + Caddy/TLS + extensões
#   7 cron de backup/WAL/monitor                                        8 resumo (só valores públicos)
# Saída: /post_install.log (pela Hostinger) e /var/log/leoflow-install.log.
#
# Por que PG 17: a origem gerenciada é PostgreSQL 17.6; o compose da tag fixada já usa supabase/postgres:17.6.1.136.
# Sem segredos neste arquivo: ele fica salvo na conta da Hostinger e é legível pela API.
# =====================================================================================================
set -Eeuo pipefail
export DEBIAN_FRONTEND=noninteractive LC_ALL=C.UTF-8

# ---- configuração NÃO secreta (pode ser editada antes de gerar; o resto vem de VERSIONS) ------------
LF_API_DOMAIN=${LF_API_DOMAIN:-srv2241651.hstgr.cloud}   # CSV de hosts; o 1º é o endereço "oficial" da API
LF_ACME_EMAIL=${LF_ACME_EMAIL:-}
LF_SITE_URL=${LF_SITE_URL:-https://leoflow.net}
LF_ADDITIONAL_REDIRECT_URLS=${LF_ADDITIONAL_REDIRECT_URLS:-}
LF_TIMEZONE=${LF_TIMEZONE:-America/Sao_Paulo}
LF_ADMIN_USER=${LF_ADMIN_USER:-leoflow}
LF_SWAP_GB=${LF_SWAP_GB:-4}
LF_SSH_PASSWORD_AUTH=${LF_SSH_PASSWORD_AUTH:-auto}      # auto|keep|no  (veja .env.example)
LF_DISABLE_SIGNUP=${LF_DISABLE_SIGNUP:-false}            # paridade com o projeto gerenciado (A CONFIRMAR)
LF_ALLOWED_ORIGINS=${LF_ALLOWED_ORIGINS:-https://leoflow.net,https://www.leoflow.net}
LF_PUBLIC_FUNCTIONS=${LF_PUBLIC_FUNCTIONS:-send-scheduled-reports,recover-password,archive-production-history,process-collection-inbox,process-collection-v3,project-collection-v3,telegram-report-webhook,drive-production-retention,drive-oauth-callback}

LF_HOME=/opt/leoflow; LF_STACK=/docker/supabase; LF_ETC=/etc/leoflow; LF_LOG=/var/log/leoflow-install.log
STEP=0
log()  { printf '%s [instalador] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
step() { STEP=$((STEP+1)); log "=== PASSO $STEP: $* ==="; }
die()  { log "ERRO: $*"; exit 1; }
trap 'log "FALHOU na linha $LINENO (passo $STEP). Rode de novo: /opt/leoflow/post-install.sh (idempotente)."' ERR

extract_payload() { :; }   # redefinida no fim do arquivo (carga embutida: bin/, compose/, sql/, jobs/, VERSIONS)

preflight() {
  step "pré-requisitos"
  [ "$(id -u)" -eq 0 ] || die "precisa ser root"
  . /etc/os-release; [ "${ID:-}" = ubuntu ] || die "esperado Ubuntu (veio ${ID:-?})"
  case $(uname -m) in x86_64) ARCH=amd64;; aarch64) ARCH=arm64;; *) die "arquitetura $(uname -m) não suportada";; esac
  mkdir -p "$LF_HOME" "$LF_ETC" /var/lib/leoflow /opt/leoflow/logs
  log "Ubuntu ${VERSION_ID:-?} $ARCH, $(nproc) vCPU, $(awk '/MemTotal/{printf "%d MB", $2/1024}' /proc/meminfo)"
  local self=/post_install; [ -f "$self" ] || self=$0
  if [ -f "$self" ] && [ "$self" != "$LF_HOME/post-install.sh" ]; then cp -f "$self" "$LF_HOME/post-install.sh"; chmod 700 "$LF_HOME/post-install.sh"; fi
  extract_payload
  install -m 0644 /dev/null "$LF_ETC/install.env"
  for v in LF_API_DOMAIN LF_ACME_EMAIL LF_SITE_URL LF_ADDITIONAL_REDIRECT_URLS LF_TIMEZONE LF_ADMIN_USER LF_SWAP_GB \
           LF_SSH_PASSWORD_AUTH LF_DISABLE_SIGNUP LF_ALLOWED_ORIGINS LF_PUBLIC_FUNCTIONS; do printf '%s=%s\n' "$v" "${!v}" >>"$LF_ETC/install.env"; done
  [ -f "$LF_ETC/secrets.env" ] || install -m 0600 /dev/null "$LF_ETC/secrets.env"
  chmod +x "$LF_HOME"/bin/*
  ln -sf "$LF_HOME/bin/leoflow" /usr/local/bin/leoflow
  # shellcheck disable=SC1091
  . "$LF_HOME/VERSIONS"
  # shellcheck disable=SC1091
  . "$LF_HOME/bin/lib.sh"
  LF_TAG=instalador
}

base_os() {
  step "base do sistema (apt, fuso, swap, sysctl)"
  apt-get update -y
  apt-get -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold upgrade
  apt-get install -y --no-install-recommends ca-certificates curl gnupg git rsync jq unzip xz-utils openssl cron \
    ufw fail2ban unattended-upgrades logrotate iproute2 dnsutils chrony
  timedatectl set-timezone "$LF_TIMEZONE" || true
  systemctl enable --now chrony >/dev/null 2>&1 || true
  if ! swapon --show | grep -q .; then
    [ -f /swapfile ] || { fallocate -l "${LF_SWAP_GB}G" /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null; }
    swapon /swapfile || true
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
  fi
  cat >/etc/sysctl.d/90-leoflow.conf <<'EOF'
# Leo Flow: Postgres/Docker em NVMe com 16 GB. swappiness baixo; flush de páginas sujas mais cedo; mais conexões em fila.
vm.swappiness = 10
vm.dirty_background_ratio = 5
vm.dirty_ratio = 15
vm.max_map_count = 262144
net.core.somaxconn = 1024
net.ipv4.tcp_keepalive_time = 300
net.ipv4.tcp_keepalive_intvl = 30
net.ipv4.tcp_keepalive_probes = 6
fs.file-max = 1048576
EOF
  sysctl --system >/dev/null
  cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
  cat >/etc/apt/apt.conf.d/51leoflow-unattended <<'EOF'
// Só segurança; sem reinício automático; Docker é atualizado manualmente (janela combinada).
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Package-Blacklist { "docker-ce"; "docker-ce-cli"; "containerd.io"; "docker-compose-plugin"; };
EOF
}

hardening() {
  step "usuário admin, SSH, firewall do SO e fail2ban"
  local keys=0
  [ -s /root/.ssh/authorized_keys ] && keys=1
  if [ $keys -eq 1 ] && ! id "$LF_ADMIN_USER" >/dev/null 2>&1; then
    adduser --disabled-password --gecos "" "$LF_ADMIN_USER" >/dev/null
    install -d -m 700 -o "$LF_ADMIN_USER" -g "$LF_ADMIN_USER" "/home/$LF_ADMIN_USER/.ssh"
    install -m 600 -o "$LF_ADMIN_USER" -g "$LF_ADMIN_USER" /root/.ssh/authorized_keys "/home/$LF_ADMIN_USER/.ssh/authorized_keys"
    echo "$LF_ADMIN_USER ALL=(ALL) NOPASSWD:ALL" >/etc/sudoers.d/90-leoflow && chmod 440 /etc/sudoers.d/90-leoflow
  fi
  local pw=yes
  case $LF_SSH_PASSWORD_AUTH in no) pw=no;; auto) [ $keys -eq 1 ] && pw=no;; esac
  mkdir -p /etc/ssh/sshd_config.d
  cat >/etc/ssh/sshd_config.d/00-leoflow.conf <<EOF
# Leo Flow: endurecimento do SSH. PasswordAuthentication=$pw (modo $LF_SSH_PASSWORD_AUTH; chaves em root: $keys).
PermitRootLogin prohibit-password
PasswordAuthentication $pw
KbdInteractiveAuthentication no
X11Forwarding no
MaxAuthTries 3
LoginGraceTime 30
EOF
  if [ "$pw" = yes ]; then log "AVISO: login por senha SSH continua LIGADO (sem chave autorizada ou LF_SSH_PASSWORD_AUTH=keep)"; fi
  if sshd -t; then systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true; else rm -f /etc/ssh/sshd_config.d/00-leoflow.conf; log "AVISO: sshd -t falhou; endurecimento revertido"; fi
  # ufw: o Docker publica portas POR CIMA do ufw; por isso a pilha só publica 80/443 (veja `leoflow ports`)
  ufw --force reset >/dev/null
  ufw default deny incoming >/dev/null; ufw default allow outgoing >/dev/null
  ufw allow 22/tcp >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null
  ufw --force enable >/dev/null
  cat >/etc/fail2ban/filter.d/leoflow-sqlgate.conf <<'EOF'
[Definition]
failregex = "remote_ip":"<HOST>".*"uri":"/_lf/sql".*"status":(401|403|404)
datepattern = "ts":{EPOCH}
EOF
  cat >/etc/fail2ban/jail.d/leoflow.local <<'EOF'
[DEFAULT]
ignoreip = 127.0.0.1/8 ::1 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16
[sshd]
enabled = true
maxretry = 4
bantime = 1h
[leoflow-sqlgate]
enabled = true
filter = leoflow-sqlgate
logpath = /var/log/caddy/access.log
backend = polling
maxretry = 5
findtime = 10m
bantime = 2h
port = 80,443
chain = DOCKER-USER
banaction = iptables-multiport
EOF
  mkdir -p /var/log/caddy; touch /var/log/caddy/access.log
  systemctl enable --now fail2ban >/dev/null 2>&1; systemctl restart fail2ban || true
}

docker_tools() {
  step "Docker, rclone e age (versões fixas)"
  if ! command -v docker >/dev/null 2>&1; then
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc && chmod a+r /etc/apt/keyrings/docker.asc
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" >/etc/apt/sources.list.d/docker.list
    apt-get update -y
    apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  fi
  mkdir -p /etc/docker
  cat >/etc/docker/daemon.json <<'EOF'
{ "log-driver": "json-file", "log-opts": { "max-size": "20m", "max-file": "5" }, "live-restore": true }
EOF
  systemctl enable docker >/dev/null 2>&1; systemctl restart docker
  [ -n "$(id -u "$LF_ADMIN_USER" 2>/dev/null)" ] && usermod -aG docker "$LF_ADMIN_USER" || true
  docker compose version >/dev/null || die "docker compose ausente"
  local sha url tmp
  if ! command -v rclone >/dev/null 2>&1 || ! rclone version | head -1 | grep -q "${RCLONE_VERSION#v}"; then
    [ "$ARCH" = amd64 ] && sha=$RCLONE_SHA256_AMD64 || sha=$RCLONE_SHA256_ARM64
    url="https://github.com/rclone/rclone/releases/download/$RCLONE_VERSION/rclone-$RCLONE_VERSION-linux-$ARCH.zip"
    tmp=$(mktemp -d); curl -fsSL "$url" -o "$tmp/r.zip"
    echo "$sha  $tmp/r.zip" | sha256sum -c - || die "sha256 do rclone não confere"
    unzip -qo "$tmp/r.zip" -d "$tmp" && install -m 0755 "$tmp"/rclone-*/rclone /usr/local/bin/rclone; rm -rf "$tmp"
  fi
  if ! command -v age >/dev/null 2>&1 || ! age --version | grep -q "${AGE_VERSION#v}"; then
    [ "$ARCH" = amd64 ] && sha=$AGE_SHA256_AMD64 || sha=$AGE_SHA256_ARM64
    url="https://github.com/FiloSottile/age/releases/download/$AGE_VERSION/age-$AGE_VERSION-linux-$ARCH.tar.gz"
    tmp=$(mktemp -d); curl -fsSL "$url" -o "$tmp/a.tgz"
    echo "$sha  $tmp/a.tgz" | sha256sum -c - || die "sha256 do age não confere"
    tar -xzf "$tmp/a.tgz" -C "$tmp" && install -m 0755 "$tmp/age/age" "$tmp/age/age-keygen" /usr/local/bin/; rm -rf "$tmp"
  fi
  log "docker $(docker --version | cut -d' ' -f3 | tr -d ,), rclone $(rclone version | head -1), age $(age --version)"
  [ -f "$LF_ETC/age.key" ] || { umask 077; age-keygen -o "$LF_ETC/age.key" 2>/dev/null; log "chave age dos backups gerada (privada em $LF_ETC/age.key; exporte com: leoflow age-key export)"; }
}

supabase_src() {
  step "Supabase self-hosted $SUPABASE_DOCKER_TAG"
  local src=$LF_HOME/src/supabase head
  mkdir -p "$LF_HOME/src" "$LF_STACK"
  if [ ! -d "$src/.git" ]; then
    git clone --quiet --depth 1 --filter=blob:none --sparse --branch "$SUPABASE_DOCKER_TAG" https://github.com/supabase/supabase "$src"
  fi
  git -C "$src" sparse-checkout set docker
  head=$(git -C "$src" rev-parse HEAD)
  [ "$head" = "$SUPABASE_DOCKER_COMMIT" ] || die "commit do Supabase ($head) difere do fixado ($SUPABASE_DOCKER_COMMIT): tag movida?"
  # copia a pasta docker/ preservando dados e segredos já existentes
  rsync -a --exclude '/.env' --exclude '/functions.env' --exclude '/docker-compose.yaml' --exclude '/leoflow/' \
        --exclude '/volumes/db/data/' --exclude '/volumes/storage/' --exclude '/volumes/functions/' "$src/docker/" "$LF_STACK/"
  [ -d "$LF_STACK/volumes/functions" ] || cp -a "$src/docker/volumes/functions" "$LF_STACK/volumes/functions"
  mkdir -p "$LF_STACK/volumes/db/data" "$LF_STACK/volumes/storage"
  log "commit $head conferido"
}

stack_env() {
  step "segredos e variáveis da pilha (gerados AQUI; nada vem do repositório)"
  local f=$LF_STACK/.env first=${LF_API_DOMAIN%%,*} doms=${LF_API_DOMAIN//,/, }
  if [ ! -f "$f" ]; then
    [ -z "$(ls -A "$LF_STACK/volumes/db/data" 2>/dev/null)" ] || die "há dados do Postgres mas não há .env: NÃO regenero segredos (senha do banco não bateria). Restaure o .env do backup."
    (umask 077; cp "$LF_STACK/.env.example" "$f")
    ( cd "$LF_STACK" && sh utils/generate-keys.sh --update-env >/dev/null && sh utils/add-new-auth-keys.sh --update-env >/dev/null )
    rm -f "$LF_STACK"/.env.old "$LF_STACK"/docker-compose.yml.old
    chmod 600 "$f"
    log "segredos gerados (HS256 legado + ES256 + sb_publishable/sb_secret)"
  else
    log ".env já existe: mantido"
  fi
  env_set "$f" SUPABASE_PUBLIC_URL "https://$first"
  env_set "$f" API_EXTERNAL_URL "https://$first/auth/v1"
  env_set "$f" SITE_URL "$LF_SITE_URL"
  env_set "$f" ADDITIONAL_REDIRECT_URLS "$LF_ADDITIONAL_REDIRECT_URLS"
  env_set "$f" PROXY_DOMAIN "\"$doms\""
  env_set "$f" ACME_EMAIL "$LF_ACME_EMAIL"
  env_set "$f" PGRST_DB_SCHEMAS "public,graphql_public"
  env_set "$f" FUNCTIONS_VERIFY_JWT "true"
  env_set "$f" PUBLIC_FUNCTIONS "$LF_PUBLIC_FUNCTIONS"
  env_set "$f" DISABLE_SIGNUP "$LF_DISABLE_SIGNUP"
  env_set "$f" ENABLE_PHONE_SIGNUP "false"
  env_set "$f" ENABLE_PHONE_AUTOCONFIRM "false"
  env_set "$f" ENABLE_ANONYMOUS_USERS "false"
  env_set "$f" COMPOSE_FILE "docker-compose.yaml"
  # Edge Functions: patch do roteador (verify_jwt por função) e functions.env (0600)
  local r=$LF_STACK/volumes/functions/main/index.ts
  if ! grep -q PUBLIC_FUNCTIONS "$r"; then
    grep -q "^const VERIFY_JWT = Deno.env.get('VERIFY_JWT') === 'true'" "$r" || die "roteador de funções mudou: revise o patch"
    sed -i "/^const VERIFY_JWT = Deno.env.get('VERIFY_JWT') === 'true'/a const PUBLIC_FUNCTIONS = new Set((Deno.env.get('PUBLIC_FUNCTIONS') ?? '').split(',').map((s) => s.trim()).filter(Boolean))" "$r"
    sed -i "s/if (req.method !== 'OPTIONS' \&\& VERIFY_JWT) {/if (req.method !== 'OPTIONS' \&\& VERIFY_JWT \&\& !PUBLIC_FUNCTIONS.has(service_name)) {/" "$r"
    [ "$(grep -c PUBLIC_FUNCTIONS "$r")" -ge 2 ] || die "patch do roteador não aplicou"
    log "roteador de Edge Functions: verify_jwt por função aplicado"
  fi
  [ -f "$LF_STACK/functions.env" ] || install -m 0600 /dev/null "$LF_STACK/functions.env"
  grep -q '^ALLOWED_ORIGINS=' "$LF_STACK/functions.env" || env_set "$LF_STACK/functions.env" ALLOWED_ORIGINS "$LF_ALLOWED_ORIGINS"
}

bring_up() {
  step "subir a pilha (imagens fixas, TLS automático)"
  "$LF_HOME/bin/leoflow" kit apply
  "$LF_HOME/bin/leoflow" stack render
  compose pull --quiet || true
  compose up -d --remove-orphans
  "$LF_HOME/bin/leoflow" stack wait || log "AVISO: pilha ainda não 100% saudável; confira: leoflow status"
  # extensões do app (a migração depois espelha o schema de cada uma a partir da origem)
  for e in "pg_stat_statements with schema extensions" "pg_trgm with schema extensions" "pgcrypto with schema extensions" \
           "\"uuid-ossp\" with schema extensions" "pg_cron" "pg_net" "pgmq" "supabase_vault"; do
    docker exec supabase-db psql -U supabase_admin -d postgres -qc "create extension if not exists $e" >/dev/null 2>&1 || log "AVISO: extensão $e não criada agora"
  done
  docker exec supabase-db psql -U supabase_admin -d postgres -Atc "select string_agg(extname||' '||extversion, ', ' order by extname) from pg_extension" || true
}

schedule() {
  step "cron: monitor, WAL, backups"
  cat >/etc/cron.d/leoflow <<'EOF'
# Leo Flow: horários no fuso do servidor (America/Sao_Paulo). Saída em /opt/leoflow/logs/.
SHELL=/bin/bash
PATH=/usr/local/bin:/usr/bin:/bin
* * * * *   root /opt/leoflow/bin/leoflow wal-ship  >>/opt/leoflow/logs/wal-ship.log 2>&1
*/5 * * * * root /opt/leoflow/bin/leoflow monitor  >>/opt/leoflow/logs/monitor.log 2>&1
30 2 * * *  root /opt/leoflow/bin/leoflow backup storage >>/opt/leoflow/logs/backup.log 2>&1
10 3 * * *  root /opt/leoflow/bin/leoflow backup daily   >>/opt/leoflow/logs/backup.log 2>&1
30 4 * * 0  root /opt/leoflow/bin/leoflow backup base    >>/opt/leoflow/logs/backup.log 2>&1
0 5 2 * *   root /opt/leoflow/bin/leoflow restore-test  >>/opt/leoflow/logs/backup.log 2>&1
EOF
  chmod 644 /etc/cron.d/leoflow
  cat >/etc/logrotate.d/leoflow <<'EOF'
/opt/leoflow/logs/*.log { weekly rotate 8 compress missingok notifempty copytruncate }
EOF
}

summary() {
  step "resumo (somente valores PÚBLICOS)"
  local f=$LF_STACK/.env first=${LF_API_DOMAIN%%,*} ip dns
  ip=$(ip -4 route get 1.1.1.1 | awk '{for(i=1;i<=NF;i++) if($i=="src")print $(i+1)}')
  dns=$(getent ahostsv4 "$first" | awk 'NR==1{print $1}' || true)
  [ "$dns" = "$ip" ] || log "AVISO DNS: $first resolve para '${dns:-nada}' e este servidor é $ip. Sem isso o Let's Encrypt falha. Alternativa imediata: leoflow domain set ${ip//./-}.sslip.io"
  "$LF_HOME/bin/leoflow" ports || log "AVISO: há porta exposta além de 22/80/443 (veja acima)"
  {
    echo "API_URL=https://$first"
    echo "SUPABASE_PUBLISHABLE_KEY=$(env_get "$f" SUPABASE_PUBLISHABLE_KEY)"
    echo "ANON_KEY_LEGACY=$(env_get "$f" ANON_KEY)"
    echo "INSTALADO_EM=$(date -u +%FT%TZ)  SUPABASE_TAG=$SUPABASE_DOCKER_TAG  PG_IMAGE=$PG_IMAGE"
  } | tee "$LF_HOME/INSTALL_SUMMARY"
  date -u +%FT%TZ >/var/lib/leoflow/INSTALL_OK
  log "INSTALAÇÃO CONCLUÍDA. Próximo passo: ensaio de migração (docs/migracao-hostinger.md, Fase 2)."
}

main() {
  mkdir -p "$(dirname "$LF_LOG")"
  exec > >(tee -a "$LF_LOG") 2>&1
  preflight; base_os; hardening; docker_tools; supabase_src; stack_env; bring_up; schedule; summary
}

# ---- o gerador acrescenta aqui: extract_payload() com a carga embutida e a chamada final `main "$@"`.
#      (Se o arquivo vier truncado, `main` não roda: nada é instalado pela metade.)
extract_payload() {
  base64 -d <<'LF_PAYLOAD_EOF' | tar -xJ -C "$LF_HOME" --no-same-owner
/Td6WFoAAATm1rRGAgAhARwAAAAQz1jM4O//P11dADEaShsFkZA3OlG9V3Gz1uIDp1blt7B8uc1S
32YQ2AbmF1cfbNWJwLg+MB85YeGgGFi8nt/Kzb5qnK7t/d4jEHhWb4HDpTbz/Q5SLAmGbWc08XeT
/7nzkH+lnyeH1BKhQ58XaGMBsQbaeSo+K5CpMWB3ok4cKJJGanNetgiv6walVqTGesuyQduzuPEh
ye874HF/vtEmYNB+Mj18bKbBhkzD5zCf1hR3lVa6NBybyLQkRwtdrWliu31tsCpBQvNkfpVOMcuh
EOh9/DJHj8imsP5YONpyj0e+mC1YB8gq78IVJVaxzkN4bZx7zc2Zalnd9EKBXFXyr3gEJ+bt2TIZ
ytex8VccMknPOoClVQ9G4+W35fbihAWOJHDuVdZJr1we8SKpFT8AxbmM9YnVwdMuQKpLn3Z5om71
A9Pff+Qov65pAZqQU8n5f5+75j1i35L6dRpzYnh/yq/ZnsKwAIOcd3vaWS/ZuvSgVr4dh9ClbpF+
JOR5fWFSyqpTCzXNdRsRKQDEM4rVHFO9R/iJMJpToOV6HgJKHa5fyzrd9b8TcCo3youTIT18FfT5
CieWnR+bbMuUuvLxNeYULGa+ut9cgSj0tUHpM9sG7miQ+uVvFERaERqbKKLYn2G/zJqwt53qsJ+j
agcQzNpR5K6PRHx6vr/HKn14lzCQpf8fESzuBAIpPjoH20izmnlnalyuvVLnfPS/JCJvCdmsjTNW
IRFFQ7xDQzwb92IefhYolTI7PdrZd0GEvc5txdOwdu9MANSK24wU+P45cFsNKLYviKFxjSTCXYvy
NX+WKCVPrE1VwsrNrJyY5aA9wMPcwApzxtVSSzt+lw4Aa9BWeaR9jkqUyadaHrgwtowTNpsoY5aH
EYL9PliREZd7pdSRh/MbSqstTx9enjpCZCT1l6L/tPdSUDdT3R8pxSPz2NCwlqf9STq3Yf07DKTL
Cr+ngzKPClE+A7HSBz62K41OmLsCIdFeNHiYpLZX51maFnxIu1LzE4KphKoqMrxPAKEAIXKRWdGE
ciQIUSgoHAw5pasLDGSQheiuapxHew3ik0TmYjNv8HlTjVHG83HXhbfvG2OpD/2tb+WL/EnKdHvE
hIMRDXOxIQ/wyGWoNrmPJ2LQxls8cTlzeVtO5uEoQ7LC2MGnfLsn8REnrUwqm9iIMYrGUJY5vHJN
5WT+gUUeV8uZvRv39QIbKILI653viOlCMb/+GMZPat/a2HlXAKq3pksAQbjIvgsO2XipiSiYfQl/
v5Ev7Vuweo+KcwdkXZz2rXmicUCtxPxuyQWHweNv/6/5bzzrtcZHLilsA3CeKFVXDT9JFTJ+hGwe
33c8H9uWylual2dIQhLITWbX8MoXO9H/ejYJUluia5tXjnFraXj3XgUevSvxmRwBwOzFFTim/oyV
abKkgzVJZX+7CnxhUZ4F205wEZPJIysYMN4KspTp2jwb6mV/YxxpQQ8ypNrkIvtM1SduNDKMOUuZ
NwaJXa6kIP0VBHtLz+O+o1bQQWGg9akWJophemgK+LjHWl+42f04zHWEts8kTR2MXo0QfEdV56Do
OgSwI66JOfxGebAkNyUE5d29YJUgGXBq8BMzaJAc4YEMD3D3d/W3n0c1lQxOMhQbvFfro+d1g496
2VkgaRMZjwTQ53sDcntWKUV8Cs1hkaMdzhfqBQ7aPjJUHHT4C+biW6ll+Sd8gp/0pTkgrIyCMzvI
wKv4qdHW3xTB/mhJ8ROe33BHB9vF6QBHh9D46kcUHFAHfimD+B68yokmkAB8l3CmUfpN0QJijOX5
/S2XdacpZIrUgmsjawzjwRJBNSEsOgvRHyjHWSTc2/1p/MByzZpppQ855UKKHSyMn5HZGPrn0RR/
9f3n4HO0Rp9OqLS6rJW1hUMbF8JPuXjs7/2Yxvrx6AIkiJ8ZeM8XLHIQo6m6lRWfp8Ri8xNB9SgX
CQGzsqj03Wb4axZkQfqRlvSPLIPrMdODMQYsy/XhBQDhidboAu/zSsRn1EhfHHRSSkg4ClOSq8kv
riD2z23fmeG6fAuWbqc74mv8InGzrCwI/r0Ct2oUgmJXRSPdQGfSbSAtv6h99hZ/V+uzvr/0/lW1
rjHrWs4TXYGnv9Mz92KYi5L2jUJjhjfOzMuskrOITsZAMWTEUa3djd/tWw+Ki8OqI3aWHwz/dNv3
m/5eK/h8glYLiKlsC8xgpQOvJBRt+fVC8udDeUnkXv1YQ45NI56zO5QfU6sgLyDjJsh9nZRUpeA7
KvzoTDwB6xG84gDwP4gAQHroS7lBIjmGpPpnnn8tYrltXS3oL+WxxswsSbC0iyjz0MHDRMZFU0HL
ShA+r19DxSS4Bo1HfqSb/p5fnbhRSp/dV8T5OiuyJnA1hOT2D0+vVhpnibsMxgey8nYcDk6kfu5c
xfxLxLDBS2xNvWWsrpVdw1iO9T/fKnTLlvsPGzMJXQ98vEiSpsBT/iUT7DV44Cu8GK3mqmg2EtRS
K4mO1v9H7bc8XPAzS6oMeS2fZTLwOVl9scQ8jRQXkuyJk1U1u41IITBMrbWn0AZzpQ9Ywqm92Apq
dx9gPvetiAIVVfjPrVasv96MGGDmhhi1onE0px4N7ihZEM+Hi1af9JlLuRIAACYMetouuoetsxy9
5WEpca6G6+O6OPVjPb+B7e01tTSd9qOJdnilEhNkOUykou5OaoPsl1muLfWKsOGgNa6/w9NzlaAW
HcA69iAZqr/oEhH6ze12p6ALTeWLK32dG2srw3Tp2B8NVu/OX5sZGrEcm1rUnupoelK3A3t0iSJm
IhYXLLGU/W1kLXMwk15Zutm890+o56IfLG//DZg0ox+QY+4QkKKfnHDi7MKIFLp46Puhv5BGb/zO
20DeRnXSPjvQL1b+Kr0dkJl+lVyxKVE14aMVkkWKkYgRHyW/3KvEzZzRv/JdZRktmJxZyINJK3sI
g8l/dG2V1FHAyz1ALWSNQK3JE9yb98EV6FIbtu/qelvv/WeI4weFfIJcRMXxMIpFkVc5n+7LtW4+
Yyd171g6T1R3bAcwYwexbYomIQpzp5xP6LjJb3R6yxtcwcE3hR/3iMD/RuXjud+W8JTn5vIpd6Kz
ELphE9MDVLliiYJgjIY/N7U5ESRLqLc8SbATnGRAXS6sqH6LQSOkI3Zm2ioAIlRC63nE0681OvBc
ZYaD1TD4eKDk3OcYkUR77bwo0KDjWe7DQ4L22ELMmAbZ2436Up0+btKJBaOWs4lnmaAEO7zbnMbr
+2QEcB2kA7Abeb9zcuALG5IhIcgJogVKwAKzhO3c399odzS3CUb0LTTMdIIzR/RIhqfzZhXgfUSa
HOrLFiBpWcaaLbv4J3isfRLiXmH7O0lenKA3iF+UvjBLixxXiwg8CTc1z8rJVFCqQMEIhJpzBMZx
BFCfni/uyJVOAn/oLc8DzoMgPiBGrvqgQsTpZRbwzVQvHSftrMvDXLCk0aNnye8GgB3SuI/AMRhw
AEfGKCQhDaBWAlEURogTPytIgq+dQ/wNRo9gB0bOaS1ejvXLEn4jYeb7h3WJrfnnyDtfFkR/mx5I
q3n9rZWSLI+N0CzHyTwr9BMEvqS+T5Vb2se2F0VmZfk123dGnPl96avBljid+ro/Ceo1/BNsbL2R
1W125BDY+1w9b/LZEaHqNxO6nGJE7tJdFNFRmEO44/IA1TophyvyNx9wsXQ/MB2hXTeTjLIO6Iaq
myszFcCsqCK+vX64NAvFQOLcnGoB84H5jyetiiuO9Lw8QrlU17LG4DP9yVTR3lBMkVufI7s5tfkE
gS7vcpLshhQQhpqPS1fdcGwGjt3F9esmbri0GkoMJPaB9pAiyLChmkCZfTW3tbjaErpaihFGT3jI
f3A1rq2by9zcseJn9azd4C+LrlMcVWzDGcRYGCfp4NgNJze262BOlvNNGWyAW4zWLxXAoiQKCmqa
3nagXh9KH6ySFowp7ippf2Hs6sjrxTNC4QjmI97BGu7aR6ZMNedzqlfsB9/ahZHWG0zEQ0pZNDOW
/pyKo5H6zq5QXvug+zX7MXbN5pHOeP9NYF7B3nQ6st33e4Jo1Tc4lQxo+TllyT06CpSYi+4cmOMc
Rmh1Egk6WopNVjVpnN1vKeKGSEZ1SADOnqoROtFnnLzAnWHD8gwqxKNfp2nUUn3Ua4UjGf6MMOwM
0KahUT7E7ThSb1Ii4wgcveLaEKNpXndKjBqg+RlxqIcJwHn3zH+fkdOIQvbLTziajyjY6uXgMSUW
vntT2j904lNgnOHpnejb71QiTm0kPknLQsJwZueLWHwQBd3maYBm4YWcw/44HG25+rrjYI5iniQ1
sJ8351yzK7mewOouzY+/k1VyavLwj/FTC7cOwYCP4NqghlO0yNG+mZC95Ts3EGaKd11jJPTTIfNy
pKdo/GVnBUSCmIIXRCnWxG889ZhJ21aYro8G5J1WIci//TvMWdU4ZZ6b+f+mfoOVoEJi5tqKRSez
7hW9q+Tk1EQidd7iGcBzq/gqbBurDj0QbwbCw2FxoA7bFq+IIeMGc458VzSTJZVcJnz5E/5o0o7M
6N7/xWcSvFQckChVJLmMzxVZUotT6Hj7iHNgirYHLIo1M+fovbojG6IaGrPg0kEeUwsazRj96Ex4
YGnJWtsBwXJaWGVqh9atpJRYFIJFGpLtWniQkmrgUx0nP6JNyScvwByLa+n2Wxf4ZylJOzogL0W3
jyV1AlbRnYWlOYNRUlV0/MdkWV/rDsDX5H+Vepolwh8CdIiPiSfKxfp4UrG09TpHO4NKIQN0ENAd
XEm5bfWVtLbOZOeNeuZVw+xukGg3KHDq0fBj4GrqXsLI5x9cdpxa5rrM5kFsluSybi/BL23UteVT
flrkRRxAWdrqFFiIKtp7U7g2LY6aYbpl+ExAd3ZLDafDQUcFirART149iTwRXhm3+Y+4LF1SwGL1
TJsHe3JeY/KkewVHSYMEaQ3ZK0prJ5W3aQv7YGgt/OiPn/zDTMvyUUVH5IOBuUlZB0B2GRI7q/fE
PY7yLiQdbsnftH2wI0mo71PGw0KNcAGgv7zZxOMoJfn5t8x7/CZkN5LAaQ++0bGMMjclqnHnQiYC
KCuMGQACCJ0pDIz0I6lCuTgw7SbC1PdiXKrz4z4tflex0WCCV0JgJbV3W1E5DjN085jEeflTZIaW
t1IGkfLU1JcOB27wUHyDiWmMvb1Fb67y2Lb67S1QfIuWa1bsFxDzFKRGByj3620JVuYum8ev77WD
Gq+/9Mim39OQNQ4cjVjPiQnlpjITlu4MzwewP3dZaCDPIuyW7OAam2kTSp4OKl7Kcc3g6GbYJ77+
VZ7kXNaY9VtGx47Qbz+yZmz8qWKv0CPWl94XIqqtk5aDgkABpQCtKsyknGNbRb9G2vTmo2Ubfz5Q
IvSAZlpGAcknAop60W4zwVMWfFXcD1sGXsVNLq09Z99921pqLhFdAgf5xguhzWMjqtt1uJfk4534
a2X+Yb1h3zTW+tKbFviTFgLA59skFckz+1RGC7YnZDCuGw8W/BlMdaP6vgdjN4w77vZve+Tmc0GW
sA6wVZitIxPH1zBRFKNIi2+D4HdU2HAQrhVLPQ9HLm+SImXqEuHRGVbBtccToPt8EPTXUb44ceBj
eLvPG4jvoXaBHUloOKsJrXuIjbjnILu5cwQNl0NOH/hgit5iRr0z2r+fv+Gta/+85i7yE3tfC3v3
ipKmPaNdCr4oXcN3oJmUb30LF/SOV2+hkoFI9JnoUSboqHrZ7gehyUEAuXN1TlOENxmo66HWo9JT
RIOVs8cJc2S6+IoM2Hlx7gsKyph0BxtzzveEAIabPzmYzwNGlB7jO+H4X/O5PD111vjbobnyBR9i
vfRFQnAXZ7rQVoQY6yKjst0tsOjsBzO3hWNxnUNg0D3Z+NbEFsGGTmJaP6rx+NUFEimklMxT2m+m
KmayLHaQ+aFA15l1cDw4+Nh9mWrvCKLvo+AYETAs7wZF860egPs/2iodan40KjQUla+Y0iGCHs3u
yOkGvDhJzZUXVDjMhhXY8njSoMzep82zlwfHID6t8QDglqrqcxhy8X1KS3WP5wYoG5uzFAhpdlO2
RAM4kAf3xUlwXwgufbU5Rh96pNGgC/URtXuCbETeGMvwhXbli5ttGx0PMQend0LVHdhJfDEWaFqk
Mvf6Ps78zgVm/7pBvpXNZhEPFNUDM/dyXtd2Vc2WNUYn/9u6bNniJ1X31AuM42aYkrsztbWkyQX2
7H3KktxFxS0mxNo9KnWKo1rdPlNUEztNTI8AsGbdZGN7uC3khVeg8CyL2DIqM7K1PQx0v2x/KbmW
Pma00fJhZrjn8NVS5CUlIkAsDCymLe6y0YExqySf8UKxUIyFTsmXGVd66oLFYKI5856RrxiQ7zpC
YYki9iwGg1hByvBJy2k/VaVuVcERFL6GBFpAg2QVyKPmvyPYPUXr9srpk0Y+vQyY9gR+1ukw9+kB
jIuec6nbcl5K3RzvfSbdRt9x/PFSIhwPuRBzRaxoS5KlbrIIrQRuN8gWQWXpf8/RVFJd7727WXlN
znYFIr9hQQdEELkCO8PyKT7fTeg8hE1mdRgyC7KeOoBFig95ZX7fdRqOR/mLExrdn2Ai6no3UH+x
obHMd1zEZaqlosKeMRk0fV6QnlR7FIxnljGacRmOefoNoRN63V8WaXrl9nBjdvl/O6WPfzwe+PiW
Y9wWvO/w+ahCId0jVrJV2yS9fpuaCdSM53NBZPXorvnIdhxvV5eBTIAxy4hXLddzQ0szbeSRYp0v
ve7Oogu/PrRfNKjoRmCFUT9l58j10esUdE6FCTpJgnep7jNBSkjgovaEVF+2Tpj3eOR9jXMkZJVz
b65nx+nEGsaqbE5LfzcN6xWZ4xRLNctk6O+BfsnG9+NZlj2H2t8i7HUq5vnFRHmxX0To/TVzC9Nu
y2Q096P6hC7rWfDNZ42/re6pm0+PKS245ayz+JgZFRvebjlE/o0NhQO705u5c1cTjq/QibsimuXM
vPyw2tB57QxAHvpRq2T6pZHw1ZvJYtCxpWp/7o6EH9Q5xGhdgAxMErImsJ0jWxf3ySWPP5wbZld3
5MMA+OteRE5S3neKbcObWM6UsoXgTRxM3sIKB8++TNI98F/L8uW3WYwwnv5hz7mfOeSmd/A4+2vp
KTJdTKQO5RvbDhUYeurALwZl5Bv31V157zsbiHLknSknINIBWELtEn2ExoTSZlEeAOqxDyTVG76u
c5bDBtFhjHm1t9kmib82BtZlktOvtKW/eNRtHSSt7jZEyCnsVzGRUIiCpEIZAo1/Ce6A5BihNm0d
Bkncrf97D/Q1Kf9S1nLVkHowqlMOYJtt6xZbdPJoG9KJP8YyVx3ln+pzTsCgek7t/wtkWEatrNKf
b1NR4FnzyYiTpxjKPHRk0BzF4ZEWcAHcxBpgs/fukJQJS8JKsqy3mctx/I3ZHPNw0uc307mEKI43
q2fpbgXvdUmQksB1BKe+X7XZ2WIoAttYSuaw4Q7hfvT6jqxL/Jh77TRW8nVFJ+rwaZEi/64ozqwl
1TtA7ePgeDdO9e6B2mQ/BsErYy4uKuggTPPVS6okqG3YI64c7qFWsawJ2z3z71Ksq6Ja2A4hsiIJ
a1LhWMDAUanwEMcPbpU3tn7pUJuVDFnAewRzjxxgKis3RJkXFAMrwocDCJ1N17EIf73/kvKRMJBa
yQv+DOFgMOpe5wWE0kR6kJQpgVS/t5RJkK9oTvGepPaHC2eYiehGgDM8npM+1M+eObwFEsgKxJWc
w32F7fikeRvUXPcfjWB8AeIQZ2p1jiQ+S69IyeKtjwjhsc5v//HB10saXyWspv9qQfjZ3CQSiNwA
Pg2vQPQeL7BxlH/QcDlYgP5qBmxoijF/1nS53u9GH8y0x7OHQD9C00cBOD0+lhdlQQdSLyEPVq7Z
m13gMYDaKk/SfHFQQEuxBEhoGPO4A4yOEyxzS+XaPGBtjTE80KwJfatLVTodg9SYTANsn9DZwODr
lFEMe25okjjvoOG2eNXQuEDJOFuH9XmEOaxkQjBN5PsxT6KQsSnOBMJJJm1/QNAxD39q2GSR6CYz
PAX63Ey4NZgP35AXKyFlIxl9ZSXFu8w3a6JNLjTii9cj+Q983Cpo6ZKGu6/NO9qmcjDhjoUCMK83
4M3sA8gPeLUI0DHO+FnKVgrzI3ZndIaDluL0nfCAjdrcXEy4xfxUgNo2hKNcwGDB5zP4hsLo5btl
O1BsKWkbQ2j0PP5qY9aQq/DfIR+b/WEKkR9yieE8f3/rvOAJr7RC11CuRgrXMAEIfkCqdtwGi511
7ae8Kz8XIRMCpHezo0bU5LQWcVWJHzuJqM2EJSpmolinVZ8bTfhQR4ykOz8sk4OSsepHK05O65ay
26N98ncGWpVG2bowE+8Cd9LuPtJI0iUvZrzaKPxJomQUbCCGgciJjpxGI7PQ3zfVsXT8Z1J8d7bW
6QhUPPOGSMCIrXrNxjtuZFLNS0BgC9y68CP5/C9CYyJ61RBHZHZQCWH217MoJRK3V1qJJu5WkNcO
sBJoGOnIaQeapT6q6xS21PvJ/jyI4BfEKMff2/7gYJeCdaOjH1j8ByL7dpXiTKmlpQP6Updr4Cln
zxulEStOUx+qZsDOHf8UugDqtY+yNS6aqjMvQGfU4yNOFunzsoT4D6GSNsob6C1QscV1RZE+2/Ht
hyTgD/pPkH/w7j1ZMfBqKr9BgtA2nSeX7uhfTKaB1CwZyixuA6CjcCNcUWO9DId3ExmdT91IwccV
NVqjJWR/iu+OQsDyMYutCUZ4eNYw87lEGcvbZ8Mgrkx1U/dfrHiHdW2DWMgBh1it2pmN0gB0idw3
OJKkYVlnD/S44py3VX+ZRRTHYx8Z8+Th6+PT4q98BCuZkZjImpkH/UCbucBdhA6jY+YwMBOmtIlO
ZhH7sEtJytq06OTUD4fHs6JFEE3eqZX8jUItvZtsQETja3XGyLf5WTeR1nRQDcO7+EZbZJJhVqh2
NYosR+792pLxhEH16s2qtdz4E+BEXB6KqIPinOlbAOO51NL+ysSq7/CrF0Nk7YA/cBzCgvM/say3
8uWyRvl6daE2RyQjayyCCn+bGHv+5NJYLInM7jm8Ep/zhAZQ+TLG3o3Z53K0/jifC9wW55+cmmpf
/t79CcmxHFgFQWsGGSPoq9crVhoKJ3X69ybVBeXLda9GAaBlD8K1vmnXafjDwBQMGbMHUCX8MvdA
N63oedzC7oCqeF2OaZmfVujv/sReQgprefck+wvWK42z57Klk965MttkZ9zx86Vb8uQyT8VYP5Ns
PxcocP60VCvJB7DgLBtQl47A1EZI76Bq/f7TCYcxoBLCkAFINHtB4lExFjyP3cMa6suqmjEWwt9y
uQpi2SHGm2ixFNDxtTFSpwEngPWuivkbek3kXsUvkYZgLXCCO819/TZ+HVHVP93cbxiB7h1ecvop
iWQOrn9B9yLJOVxA7fJE3/hHOyOH/9ijeTud3NXyChvZMg6b0GfBxuH9BC0FILNUqLOY748BHOod
z4KQXD906svm6LraYRH3/FgGSL6FTY9/YzFtryXMiTiSgqAg7lyubzli/wz8kO66nPBMgrtNMrcq
u+kupHWtARwyhgLzrGSj8GKxeEfnsZFZfVaFQjTOFWSYrZ4+yT51BVoPUyhooihbOAMJUeDmll9D
c1iX5Dgr56vrJOCMZhmael4CFN+q8HmNZY70E25QYjkK/VYx9a59EFIqxERIO+MylAFL+Gs9NKuK
I2Wqsc0WL78B6eDzIqbmglmlHcBs+OB1NAwrAsFDkmramtM5SF6R8cD9XgaYwkuzmRze/qabJ/5g
rHLHqNk0vyZzHpWnoF7rIZaWQxI7esShb8yY6LMKbi0O5V5bZw/EUowbhDTCqE+5y+LgWDbEof+G
VVOj2ExSCHiFAjIJf5V1XoBar0ShShn/b+5/JtjCcmBSeJsQJ5qZOANRIRveBf1HJe6i02+dp+U6
94zBFJYXMdsZqTILR8CgXwRUdeLhVcezbt1zZanImVrKdUb5C8Nvx57DRXZ7D39GGfA41/gtpAxG
KH6JoQHNhZIb2+Y9ZCaOH5iYYyEaD1cF+XLtB16T82lHJbmAZ6Bw+k96ps4uPA151cjfZA87Aw78
fRBSKV/J4SxR5OA2oTKEGv6Gnqv0MOIrH8oC/5TMT/vKIATC0PhmOQwXx+oKdakrGiKeakCFtGDg
qhZfozYem1zpcI70oNr3uDdIpwoSpYWq6hKoOYhjLpXA0qFfZEaao4w7GgO3ScNY1QffIsA+v2Vw
64GyhdbvOwe22oqqYQ0JzUnR/0wGG69sMJbzueqRt62pehha6jagWRvJjoYZL9MCQ30xQ1w5xxpl
/iHR+A7AS3Zk6r5vP71dbqpjipKnX/SOdDscwo4m/cxvY8ETdAvLVzFeRE0v3q7CAjMaqhCMipYr
Iwe0jU30NSURONaEEYfdmn4uyF89gDkVgPPYK2CPO2/LygozhdIiaE78h/h8GhB9fUB5m+7Wu+eK
B2FQwEegheKHaj9r9q+6hKqneEqaBTwsLUWYaCISQX7ywLxvpObJuW4WE7VFPn/NjAnImbMNivuI
52nCKwXN+uXllGeuc3yGdoF2Jp5y0uTcW2vuQzambPNRwItGEY/2ajLXh7Yw0FCCyh4NOwzl2SgN
1DKznY57beH/7yvgMSCn/HpT2k2nf6Ws2oe2Uhv3gN63E5cQi2jE8Ki4cqHvuiywS8YZlfzXbz0c
lYZpZz4Mt8j0zosEilqKQ5CD+0fvad5iNqGzWlwx0V2/dhP3D02ernlQAiRebbs11Y0JWOKzHv3z
MAcABt3t2ZbFTyUSb+RN9/nxy6dRxcV306J3w/smXJmiS8sszfFp0KlG05hxvSmVPsOeAP+JWq1Q
S8gfjIkctLJVf+4X5HOSkokewAoJH377/TZUMmxIGqO8t+n0GwwfLMHDxY6fyxCpIGDsCRp74FdK
X562VJl7TlsU1w8fJ0UQG9kTF3fU71ri6OSgrAzXrgteCniTonovwJFBHYzGgSld0PmHYdgkoaEI
89n/r/CkD2TVwypSsLt/3wL5zk43zm2YYHgKAMS5Q+1sdACxGu+UVubcQdW+MBXgj798VzjjSD/K
kNgMcEsFzxsZCwcPtGTzGHpb6l0Vzdo5I2M51Wncb0wD31LBQTvjRiVVzrpyTKTyY2y67zkg6hoT
2DHndRHvVma5Q/bBpHg0HuOc+koHv8QqRk0yTyJWgpNQ1o4do1QUezPm2dpW3zwJQBjagEAXZ0Tw
n4teS/iw2A9q9wx9/xAOjlgVCznDTMzis/Z5HXj4cLtZ4jscqFPL0GmaL9zPaGgYxop+hGz0CpfF
UndMP5rIyeppAiQGUCNGUzyPEXjge3oS6AncAOFsCZ2Bd4nB1r5odARHuNVKYUf8UtDOCNFeq4IX
NGaLkNesYRJ2fftyJb9XEhbBct8k0gy5DSqTRGbSqJOej3+9br2+xpJVVg7JQBmTbnrt42GiIhQJ
9dC/d0M9uVMnBYNT0NG8Jl7j1PngE7B3VQpub4lU3hWDurhJMDFDyyxl7BjZ4QUuOAaFYpsUh8/f
+8rLF8t9s7oR+rovJZwTz1VOrW0wM+zBn9QHE5ghZXxE7O9DOovbMgZE+fIPwQi+xCqsXTUxhlR6
CAOFrwgg9sgDUGYAlub5cHw/TyYd28m9hRPf1mp+gSbXz+f8LdYON90aMlLUp9NFfOWTXS1hs7xk
T1wTlRnf2xZJa6Ecx5dlp20gZ7esUjnirxq0cMs1PZLKEN6+QRQoGI0RWSoqIt9mALSaSX/vtznN
+cacejV+JtokeKxQxtP5O702VyOR23atXNPQRhc7QYx8AkTFkdR0WKAdoGcpjuEfN3v4Ux+a4j1u
RNdT8vZ9CCEvQxZ0p3bTKsYic7tsgxXPxSehNaoDY3UOirXT5VVKEHJVLCvLPdYxnqTJZdgjCXQf
f+FtEKR7fx7ZCHMHK30M11L6OGYpFXYiaS5201HRTJ2YnDeHm4fYeUdF3VUzbc6WRce23gYPk/+z
eEwhc+lBgVCVcBfGI5sEEvd6eLx1mTH03Q2pPYG2UpzddcT2d22ChT5oKCd6q/+M48T5pZd3caVB
PnL05zXKP6/CV5xkUnUudp+XD6aJbKuvxcewXElOQDob75TolSQLGJXaoAIAG669zNsEDsXwWwxl
q2UM2LUbzDRTFCWtqMc3futGxEfQgU69hEaOKygAqLLOoTkvPHhWOah37ZW2YgF13p2u0H4wdahh
IcJeSMVzO7Lhm0q5r2g9hh+avBtvS/EoYkqKY2Ioe9LuMV7xzFuNv/JALwL2phyvTGxWCQHPyvqJ
gA9ykU2THKcIdHfOGpf19HH8YzWYkXzoY2Cx+UPUkHuggHdvUgenKeVgVxPeTzWOtIPaj8ONuRf5
s3/+gLHEG9AvxB/wzKjtogLpRCtMO2J9sknw0lYSatM0x23JGeq3BeMsJeKebFiiR8oAS6sUZpvm
kypwbdBB/AS5Ed4fJryJEh0SIvH9K1HDAIheOPP+olXzapKSf2YdUmgnFW54CxxR82/f8ilunX2c
v67IXaNr9lmjxr74d686httBexZ3qaLG9zJsd7k0mEAzyNivfFD/xAVzc59Ulj2rSquRuRFTDU78
WAOPrwZXkCNb7sdo34b7CV1vPmcdL5fc+uXa+jgXDi3F92UICu/UnWVu8SgckwB3rKW8Trt6fxrW
jUPyx0L3nQS89RL2Vze3NmC794oQRy87PBXzOJ9H1pNEsMu4/erV0r+LdE33DUbuhdVoA5EFJ7oq
aqylxjwoV8xoA1eQwbQO8tSw88p9Cib15H4OZHpJjhP74pTY0jqNBuKXv6pBwjP+WiNvHeOmWy6B
Lz/oQe7oAoEgP1LV8JgHqKRgxAE/kXaGTniofgZev1Q7IRWkMZJ26A1wGAOESfx+Nw/XoSRFB3M8
VmeYOlwCJPWUzI9KuZbSWDgMOeGgTs1KfEBt0SOTrIOEhGOQvICceYRSPx0rWk4vf+ONx42NnKTJ
OX0o5NVkLBNS91dGrb/cJo6TrHL89++JqI4WqgxgE7eIFdgdmWJVJthuyXYhYY2ueJEjkibvtn6U
oEZYQAHc2yRBsJNbjEiV/tQNJXfrwU22J4YKLZLslJCl+HtF1mtxsmrgeDHRl+AUqJS8zqI0rOj6
LDEx2F3+NiuBVHCXJqyCagZv0Ser9y+zMCQSA9fE6D9sWh1fUBKitpzOG+E0C7VYdR/EbVo8QarI
jY1fGf0WMu9esQuVqNe5zSgjRqlvvVvmbGCMGxVzF28RwDItTpjAtPztn3HpI0jI6O/cs9vKN6Vb
1N6yPiz9TM1pR2gy4zQhlfMOI5sRBL5yu4XOhBP2TtN6jbrbMUtsa4ObASAociDAjLgxdTBGZjT/
tKBEYp8fNJ0gnALlYiZGHFzmHyQDYn35Wm4DvtbBCWPuq3wXsYz8igPXdsl9psQqLVxLqjEpq9wW
fYB3MjQNxZ0YGNXFMi6QMvU33G+lUMSx9h5XWOyQO4zXYw4spK0TFlD1Jl5cGys13VctedYCW2mZ
Y2C8H/sVNr5DaRWvaEm/I/fR2gYRYPIBtfEzu4Vb6g7gMzX0nu0AMRLrMsyqkbZzSPScMlMis9ib
sRrahK3TxZXipuKzvs4UDHb/Z7hchA/maB6gzgf2iHojBxP2S0E1bQTXNwyA5jaHD4kitwwD1NlQ
134wgk9+4mq1frZQCvOHzVMRW5f+iZXREBnXi+I8vVSTRA2ke35rdFF9vEu0qWwKi/jRlqme/WMI
qvkmdcBgxGPWKOxrUT+WmMtBvtYqfW5t/79YP+fU5xgM4dt2wTvSeAs/MI3/8X0hYyzHqVWEWb7o
co1yE5bRkJzWlLhVG+6yj3AhOxQKGVdY8SGghefMJoKgFr8apA4MCntb4A4IU3bp2sX6fBRCIcRu
zj8KSy+QgewC9zN3JtI1A8ixiDqhgHn8xzDNuoueZtkvknhACQMl6TX/DPn/MdZhXGDlwD2LFmcq
EvyI46QSmcx2ZzzpNrVIbwhhLcHDk1VsKdgzXmtlT0VWfLRgAEN2AuEdDUDUhXzjK9X99W7po32d
uz2MNf7ZZnp0f09dnz7SK3eHnPRqk7U6j0Wi2HHEwvGnCy1dgcyg508mU5LqlZbLpE5lmFMvVkkN
LDXxdGXLR9LBSaWQxNfQTi49Pb8diOKoVGmiajgYZTQj8dY/7gsH4f+eS7kDLLU17VAper1j1uDI
qzEXPCOvBZuU1mmsyiEBs6ihbP8OScs/8THKy6PvKoA5tVlTyq46jwCctL2lNzA6jDZfB7/ToPIJ
TLws1IB/BO/JnUOW8Blv6oOvsjVyvIAohNfiUB48BDscnC26fPuZzDoZYstorIGOjX5OUcmWppb1
91PBotnCxYf/b/X09yFywhSJziHBZWmN/fMr1ioZq/aHEJ4Mqg8haUxYfYBrX4hXlb7XN2q7XeYn
FmDJV21ujf20AHtFcASLzkmvEn+n8wHqqBUqBqAHzsaY6GlfKZLALVo8KzEClqMb8uQNyr6+AeC9
ddGVlvsn89cnM/vxDoi8JlgGXBzd6lFIwbBPlmfRcHUBKx+fUJ0fOTGDWoUaNG6jQg0YP52LPA5u
Lf68f8Cv/tF2HItFJjA4MGs7YZNvFhTkKlE83GmyBM4kKtfpJq4+WlbQWbFXFaF5Xy4Hop7448s+
5l67jkVbS/GoRnWbG+bTV2KJljihhM5hGeTUsXdmJcAT2Zh8bKrK3oON9lEI72yKFkl1ST5aPD7h
gx8ouvsaOTsXQKqslgOr4q/Su9rVHv0PzD2rcWu5SGabPe9kq9eNhMJSceT0/u3Kxj6SUQqETeYi
Q9g+yxTryn3rreXXP6KuzxxsT8hiSJvOKObhu7OwbxUAFjkLJHswllz0xC6rNZ0LSjYlPwfFD4Aa
ZpRCrXpG/GkZQnRTQhr3ifmhYpD3sn3wpg80m0JbdlJN1kgX58ttKN6h8On94jWmC9idTo1zzNZh
XAP1JqiqODmQ5Qrt4HxBKgWXdi9h7zUKKe8oM9l8X1wDaD3bYZ6Jsbm9Kxw7cv1xxV5IS1732W0q
yHu24cljUAEW/MMs7AsQkuN90F8y4Lh+bPB+Iou+ZYAqwEGxgfqRvXFARIavgYsTB+d5kYhDyHWJ
LgkX7v1N9Ff88063p2cX6UiiCc2C07vrMZ4aK1sMxA5DC4YjHEC4UfpdqfBNh1efz4g25DV5Fu2o
M1ibLi11UR11Ercjdy2BueETyerHqAYaI9vFm6LqciGlPJd4HGS3Lvfb8VinLxPh8/wrgco9q+7V
vXRy4+7SEN/+qMgCn5JN4Dbu29nh6QaqSC5bYbvgcTIicXcdz8izbrcuMvp++hopy6QXCBHNyxU0
dw5JK2vpEoX4rLE8SAPkNfeXnqC8zVkohJ9gZRZoF3LAYY7DxK3Y9Q59uyZOFqYfxcwoOY/DI+lN
37MNAzX7AMS9JaSmv7mNbJO9lxHETHDiwDCgmBGBafJ1OX/pbHVVRSV0LjkOTZq0FtuBMat4MgJR
XcwLvHTwcoD9F3cCMlz/Ngb+RESLjbZTyAPO2U5T3htZ5S0xD6rSFJQeNbS0+6JUEa/CMpXk+9wP
1UqIE/eCpkmSb1zOLIdBBzvoAep8FmQr4HKv1shqelSmjGxr32tFzzC5v9YYboc2rHiKa+C8cFRW
WcbvOatIxm3G5y6W9VMWPhc+WElTEG3rnKF5kbOuCVicSlXzNz7d48/jWttgRB1Ke88YhVfH9kRn
9LC7y+24Mza7fP2eYGq/L6BxW7oPs2X5amh67NrTYKH4zU2jTSl3bQoNSH+dGoeC28SG4w4tt2f+
lfTw/6MM8Vm+XrEOQosQj47yHNZOgIHGaIT+CAMweP+p3uFVGrW2kgo4xmz+TBSVONqAVzDRV4ds
BKCYka2SelI59KyYWsZdmSqMzr4L/UV26lSY1i3LygoSFaukNAeajZ+RVj58Ru5/+M9Rl0kB9ASD
9CYQ5SiMb2TRqezlwvuiJO2W2yoe7DeD6/ci3XDRXa89MO1VFSe/3Mv/CjpLAb/LBO0+wdDaOaWj
RJy5gHZWBfsPSfqRZnqOtsFs0DPE7vLAVyNR+6jftgmSNy/LyQU5KLXSgBNRNLt8IgZjRQRQpd2R
goF6aHa5uqlodqcM5FakXV5wv39RVmAJ394cKrQ146oiO/YWuUQa/pNeik2bijs4rcQFGRqYAEH/
PO1+VhIqNiEtCPpoFDb+DZyjt9Tn9/34EF+c220IvnHYFa4rvMdJHMjZpDRQiUSyWaubjAc1wDG6
XLGxTQhW/uoKdS9vLT76LX7Q8g6wzHizk0QLMA8yN09vQ2347LzXg3juYq44wimsLpHGyJPpsLwa
Hh7ekhgja0pw3dnIng89WCOqvNPZRa6BOQIV+Cs2e4wyFU5EE/3ZRdog0PT81VMD69RNalONC8Nv
7nEyYgjtafVNWIikMXQIIHSLxUFlB9aKtTjYxctdRG/zL6Yh9JlZTggDPaScyXfwfIhMWY2wzkYB
KxcrbBPif9JXl8G5KFxGR7b3xAehJ5Hcw3a1/uLKRrJRintEdoLqP0+JJw5P4iAwlEFZrUmMvXkC
56CuVHd68vRA1nuqZcsHdZxQ/FMq5ibC6s2vtRB2Hht3NF4JccAAib/lSPrp3A4hOniYwHmGmCLT
ckoftxSlZyLi+0Ta51KshUt9CyFwxiWZ/TIv67erCchkC9uqgaXawSUlh6GpzLbJLEI2rBzGTYZ1
rwzDqG8IQbNZhFuPEcqhnyep40UMLHKPU1Td/thTaJAJRS4wyqZvHgczuoQ0hY/EKwfCyvR3a9qi
fKWel4HTTOwAEwGeDSreGhd+m7/Uh/sfbViI3DejBfC0122Cy7pjDbZQkTQvSxHq07qbOuENvsr/
feMCAgCAuycC7sVQuzDXOERPjP2qX9f3zkVXhQjGIKL2FIOJATUzNUsaCoWpiUgQanwv6z298Dnl
svfYP2tNziyhvqpNtMC5/GD87yx2NCJRqtE2vav9aDbnEOy6bBllF8bj9L4bCQlpmLFXHxDynvGu
QoyPkUA6EZasljVAqHMWZGCVEOLgT6sv0GBIjqdViMcBLs6zF7hCBh849n8ZtOSIkRoCK6IW9KZK
p334MnHqdeXp2cMT/9Q2nH5/kWt8oXFVlpyaahrt+Mlvy/c/eb+6UJ7RRFdDlW0L5KXe5MXCmeX7
erR9VGjpZlbO9fkNICme9eR8R/6yAV+pc/3eXHIhoWHBij5bJyWe92lZr4TThVBjuOYGWuXG876J
IjHvIi60nzuMGbVrYSbbIM0A5VJa7otUue6+VRfxZbrbAWf8vZRY82T/XxRNi9SXqwdJoYAKISVw
tAAKWpajUdgJmL8NYxY7twqsb2pQfWyzGXE52fyxVZ0juQCgpIIwo/kklngJAoX0CyrdQpaAlPIk
bfFkS/gGSGNiev3QZJM35l1WbG14vxJOhc2fDt9g1AW2ZVARiT78S16oRGjaQxLrlvXrYGMpo5Oe
bQIAjP3XyRnX5AUgleL6vKzDcrs6UvaxmYw8kUAzRBOchb+KQydyT8cGCddvNUfNzN8t8MoF4vrM
jI1v2MvHrAzzGLI40rgDgQQEFqDKw1oUSSvrnIZHwbF3x98WJKVxR7SrxoIcFECljoa0lFvWxazL
VPzmDeCVuVk7mGP7m7kQlyRmn4ENWfxgdYakU3Ofl9IThxjlKLBkvxy6U4fCRscI3mA7GsOs7Sqh
0y4zMYyyEsc2bio/LFxEvqykkqMb/KzQ9+af8qnuYKyn2E7PaAzKHkXq3+Krt0ob5DQ/egcaaCYz
PCj9oRmoJQUWpX75daSc56DiDeGpQsj/ARcWD53zgRK4X3O5kgkdDY9wFgY/94nfd5vrOWFDTQ8t
cBwovuEpzEkvjcWjDBjNkHD6nz5wZV+P5ASZYX6fLm9W/cdT/5yH/7KAjdtBj0z2OsaP77aMCirX
J5Y7w2gOcayC0Yg8PTXPtH8KDffGYPVuWcPeSze4wx0gktibrRR6sOOr/Fnx5tsAG9qEy8PDyM5W
g3cujOxptFkG951YslOm/XsHuBhcBGq1wlFbgmw5nFz/LgXMF2UsiZehI83X9Q/ctvBXw7UaHL54
BN8Upj4ot5fAMA2IESunfSx+n6ysIKchXClINTl9qtC4AKbnZqzyzOad9RO/OUy7CE9S0vut1SmB
gz/axPNvfWes06Fk5Yu5nQ+nB/1eKduYmol+X5q+LbGYAamMDg8qI1GVDNGnW0Ix6ondsrfOUrwi
poxyDxn4we8r/JN+/MW+VoqyPlWBQcheVst926e01/wFsPAlT3Ize7tDSI+XeZeESjPO5BGNBZMv
3qZ7BTZoNhQb2QorHN5fyjcxfsHbuzCSIlox90ylsk+R4kGb74Mn17Ta1+Kcld0EjJfOOvQFyEjz
WxEFwzZ/3cavSlOT7rmuIMeJRZiwBorvk/1JK2y6EBJHooPaYut2vcjjoHGzLCCcxkVqQYWbYZvq
o+epjXvZfYO3zmOH9KybtdjCSCLeDPhaEpZqmXgchorfXckEOiAZ8ENPZC6/OhitpyWAsTE77064
mU8hxf4XAlEKdnZkwR2zeCpKNhQc7v2LviY+ufXUyIgo8lkxwkAzK5N4fWTuMoMQMhRvdEFv8RfC
uCpaFcGISNjOSTXyNdSobLo3hrM+hRV9WebiuJ3m4QPcJ1PxgOJgrLKmrpA1XC6XU5cN/9nuVNpR
NiE9ey7tNsMPUZLu0A5icYxhHhPKVM9MVUMwoHqpaAELCIvWxwhHd5wvRp9F0O0Erp0YLxijMKs9
QHiQH2PUmJNkMKoIeba6Mb0WS7cZsi4zfntXl6j5xoPvelo+u+oyRqtM773bKL/b7n1Ga8JTFcrG
DkHhiTiav4XNW30DJ3QeNpdEAKuZX3wsG9z0b8R+ZGvs38Zy89e0HAF3p2+O7PTYQjDn0iVznWth
t/GWYqEMr2jDXdT/gBy2ht4nN/NgXGUL1qOC/6YqQZYGziBcKXCRJbmf5E6h5fe1OVb2w1HNc1R4
AVtJWsAdDJePpjxZUnDqPJZb60tHFKC62G8lrQwafUYTw/4vmBW3RVCCepCBCsHcQSkHVAJedXlN
9WTk+zajYB6mf0lbHETUJx5HnGvEBIL3t8myiGseHAnIqmxUDROw8BQ+OQR9luNISMSTsygmmFTx
qO999Ei5LtLli5WsR/f+najBmXFX3MPZ4YsYHWFrtxxkzYXOjVG1hFRyhJH2YMS3gmkh2rsSBe+T
7Ls7pwLeuHteYm4O3y4IpHd1yHstf3c1L7YVQt5guLLujpWsTmIxX/NL1iDI1YPOopGLY3YCecRO
igsgayIuHBzwf1t4m3R3U2aVL9Spv2ho11pc6Pk5CDf9noCwZn0MSaQ5S1bJfpceDTpSEjyddfDE
c5iWccKvX2QxtDDWRmR8kHyhUVKvaKLMqIBEtqIK13xvOD0qtzYxqjcYm2+b9V0dyyrNMoAjdd3F
Cse09H7pHGlfz7BsozcIaxY7F0T/aF2qHX0N8jayn81OxQGwtR6RNJnFP+HBhrr2nlpEW6/uDEx1
oavfsNn6ruQwxe9dK3pCx/Xm8I0cXuJQQtqkeNhqALUuoYST4h9Rw3qEFbeK1jxYJc1y50m6uHXB
9KSnY3GBAau0WgoXPIDJBbYcK19m9d/5moQlGlngxdVo94OpVgrSXAmWgZujj5uFt5HWQBGVFTm3
mXDlA5aUSQP3CYsQdrQ3ozvxL+Wv+OP0QQq4s6u2gZ8LamzNv9LfGWBi9ASiboZDLfpxtJw9pJW8
a6TauhS+52bxqem3dqiTfdToBjsQRc+asBd5UquLHc98dE6yS1C68EdIIuI1r8WrD/xCDlBTMXEq
hxZUDTe0BL8h6uYnidqx31H8PxibxPKhDwdMGLAvRUNu9LtvR30+tq4PjJ3NkT9MY3Fdu/VtSCXF
5CGhn5Lp6lr+fpH6OeDyaHyCG464s7c+aXuzQtebUPLO2IgZtPwvo437bUjXbp40j4MWsHp9on8c
KKwRMmSB55z4TiLMeTgMZRytCmCbPpToa3NqC0JvXPwglhEX4UJkclrvIdi1xnHiRMVpLzKlgmdO
6Z9U5RO5p9lCUKOO26fhFxfRih1aR/7GKFEOKY0SqxQ9N5TgvQhPwOmOUGBW0rfSF/hf/Yu3Cd2H
bGChXYz2TGMv3cEfpY4hadXuHRcyDqQqO1bAHdyz87ipP24rcbp+4d2XS5i5gLBxemhX2yXtkGRi
BB3XVHN7TYsWqsdl7FEbTjDHlHvGEZ0HA3gLGX11sh98BnVFdx46WT5+aVqY7T2MXhWaOZg60dsf
a2Z6jPxnN5BkLluoN4fXRIBqPh8nic7g20RLftatpv9b6XFOoqcujeF7dY8utldwInZGNyQkII+K
gM92DUaZ/0cArmpdXGcF/uTFR32fyp/qhZ38W6buELcqenbFIFfgND6cBbGcH93ph1kUUmN8T+oK
s3a/lzsGZCYCMeoO3rWBbfvvPhFxHb63XeqI4o5mH8R5frZql2YMXefq/7R+RCWCOrjPzhNrifeb
cqCNbKn/tCsCB9UhJ9Wly4kXdjKJgm0aBBSyWPc5we9+5nXH5jLnGxBJCOwyFCQPuf0L8CHuF050
xXdpKTlCFlFtQcYvf0xylx6YFzeTcpZ8P6yU/32Q3Cvp1Vcv1Q6iLN4vveQspoyFUmAMWU8oc+eh
9RgmBNC1HsC0siwefd9655oGq68Qg1CkLWGBvRgqeJPKLPSUPyVz0AdqBRwsOFksCle7CKvfI8dd
4adBpyS8JUfpXvmCttlmrlPhZ4DwUUI0MZEbGTN2jzRaxU/zS9tGTDuuIO0ExSgK7dHXtSsfhnnI
duzRv29NGEQTShOW0gzBgY7ykbXnGXJAwxn2LOo+60gqysLpKWQvuljhb98PyYWVnwmWZbkSl2nt
HSPeUpj57VjenynK2JXBWZ0WrKmnaUflst1+Q9GrdP4IoiNCLGOd8tjelWeaoa00i6bxPOoffRYV
gAUEPBqNU+2mWLx1Cy21WaR0/pdsKgh6NDo4NY5vaKjEAzUdvyZjARCy5u8nV+ckqDSvxnL5W0tB
xs2zWS/sOqFz91NRR59aPVcAOmZE8Ai95r9ciI60oav5pE5TTNqaeOCJoWTXl92Q+LN5Cjjb5jca
TlLrwHIVlHmKE2ttR+f3fiVWl+GSiqYY1LAe6C8nDsqeOtM//qXWV1uAY+neD2mOGCZbmKvrBXat
EzQ91niKevhfoNh8coEu5jsHyKwofmxeXGa59ttMdw9JRlcdfsmbIepu4Mzok08jIX7KZHWURyyu
HF9/W7iMlRhdmUccTo9DtNMOVyORb+/GmEM/U6gJHsdPbzO6K32ItNszleD3Hc6SakylkmLoJ/s5
YW6gMJcX28epi6DUJ6CiF/JF76QGDTg/z9VqZovo3UcQwzRt5eLJJqc/JHsMkmFJqvuCq8dTwVJw
GXUyno6M8y8y/9Rm12IH0+PEIOpkQIcVDO3bqRMnKKY4CiJ3KMguW5zdi2x0PUX3i3+y0u++Vtg6
jpxrItpRbBf8IDtaQ/VxWh2A7B5qKsjUbEnTxAgkankgIVotqQpe5q/9cV4q3ZHFThszhNPVPr9a
hycbol/BATZivRKnAYvurlr7KDSlI7S1DvowPrhAmYP1wlVAjA/2msaLQwtwAMuLiGQoRGLIEuNx
bNe7zE6JAAAAAAAI7CGFobnhJgAB+X6A4AMA+ve82LHEZ/sCAAAAAARZWg==
LF_PAYLOAD_EOF
}
main "$@"
