#!/usr/bin/env bash
# =====================================================================================================
# Leo Flow - instalador do servidor (Hostinger KVM 4, Ubuntu 24.04): constrói o Supabase self-hosted do zero.
# FONTE do que roda dentro de post-install.sh: o gerador (build-post-install.sh) tira os comentários, junta com bin/,
# compose/, sql/ e VERSIONS num tar.xz em base64 e o põe no fim de um "bootstrap" pequeno e legível. O bootstrap extrai tudo
# em /opt/leoflow e executa este arquivo. Edite SEMPRE os fontes e rode o gerador (o teste run-tests.sh acusa divergência).
#
# O que faz (idempotente: pode rodar de novo; nunca recria segredos nem apaga dados):
#   1 base do SO (apt, fuso, swap, sysctl, atualizações automáticas)   2 usuário admin + SSH + ufw + fail2ban
#   3 Docker + rclone + age (versões e sha256 fixos)                    4 Supabase self-hosted (tag/commit fixos)
#   5 segredos GERADOS AQUI (nenhum segredo vem do repositório)         6 pilha + Caddy/TLS + extensões
#   7 cron de backup/WAL/monitor                                        8 resumo (só valores públicos)
# Saída: /post_install.log (pela Hostinger) e /var/log/leoflow-install.log.
#
# Por que PG 17: a origem gerenciada é PostgreSQL 17.6; o compose da tag fixada já usa supabase/postgres:17.6.1.136.
# Sem segredos neste arquivo nem no post-install: ele fica salvo na conta da Hostinger e é legível pela API.
# =====================================================================================================
set -Eeuo pipefail
export DEBIAN_FRONTEND=noninteractive LC_ALL=C.UTF-8

# @cfg-begin  configuração NÃO secreta (o gerador copia este bloco, em texto puro, para o topo do post-install.sh)
LF_API_DOMAIN=${LF_API_DOMAIN:-srv2241651.hstgr.cloud}   # CSV de hosts; o 1º é o endereço "oficial" da API
LF_ACME_EMAIL=${LF_ACME_EMAIL:-}
LF_SITE_URL=${LF_SITE_URL:-https://leoflow.net}
LF_ADDITIONAL_REDIRECT_URLS=${LF_ADDITIONAL_REDIRECT_URLS:-}
LF_TIMEZONE=${LF_TIMEZONE:-America/Sao_Paulo}
LF_ADMIN_USER=${LF_ADMIN_USER:-leoflow}
LF_SWAP_GB=${LF_SWAP_GB:-4}
LF_SSH_PASSWORD_AUTH=${LF_SSH_PASSWORD_AUTH:-auto}      # auto|keep|no  (veja .env.example)
LF_DISABLE_SIGNUP=${LF_DISABLE_SIGNUP:-true}             # sem autocadastro: usuários só pela função admin-users (o app não chama signUp)
LF_SSLIP_FALLBACK=${LF_SSLIP_FALLBACK:-1}                # 1 = também atende <ip-com-hifens>.sslip.io (plano B se o DNS do nome oficial falhar)
LF_ALLOWED_ORIGINS=${LF_ALLOWED_ORIGINS:-https://leoflow.net,https://www.leoflow.net}
LF_PUBLIC_FUNCTIONS=${LF_PUBLIC_FUNCTIONS:-archive-production-history,drive-oauth-callback,drive-production-retention,process-collection-inbox,process-collection-v3,project-collection-v3,recover-password,send-scheduled-reports,telegram-report-webhook,whatsapp-report-schedules}
# @cfg-end

LF_HOME=/opt/leoflow; LF_STACK=/docker/supabase; LF_ETC=/etc/leoflow; LF_LOG=/var/log/leoflow-install.log
STEP=0
log()  { printf '%s [instalador] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
step() { STEP=$((STEP+1)); log "=== PASSO $STEP: $* ==="; }
die()  { log "ERRO: $*"; exit 1; }
trap 'log "FALHOU na linha $LINENO (passo $STEP). Rode de novo: /opt/leoflow/post-install.sh (idempotente)."' ERR

preflight() {
  step "pré-requisitos"
  [ "$(id -u)" -eq 0 ] || die "precisa ser root"
  . /etc/os-release; [ "${ID:-}" = ubuntu ] || die "esperado Ubuntu (veio ${ID:-?})"
  case $(uname -m) in x86_64) ARCH=amd64;; aarch64) ARCH=arm64;; *) die "arquitetura $(uname -m) não suportada";; esac
  mkdir -p "$LF_HOME" "$LF_ETC" /var/lib/leoflow /opt/leoflow/logs
  log "Ubuntu ${VERSION_ID:-?} $ARCH, $(nproc) vCPU, $(awk '/MemTotal/{printf "%d MB", $2/1024}' /proc/meminfo)"
  install -m 0644 /dev/null "$LF_ETC/install.env"
  for v in LF_API_DOMAIN LF_ACME_EMAIL LF_SITE_URL LF_ADDITIONAL_REDIRECT_URLS LF_TIMEZONE LF_ADMIN_USER LF_SWAP_GB \
           LF_SSH_PASSWORD_AUTH LF_DISABLE_SIGNUP LF_SSLIP_FALLBACK LF_ALLOWED_ORIGINS LF_PUBLIC_FUNCTIONS; do printf '%s=%s\n' "$v" "${!v}" >>"$LF_ETC/install.env"; done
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
  local pw=yes root="# PermitRootLogin: padrão da imagem (sem chave autorizada não trancamos o acesso de emergência)"
  case $LF_SSH_PASSWORD_AUTH in no) pw=no;; auto) [ $keys -eq 1 ] && pw=no;; esac
  # Só vira "somente chave" quando EXISTE chave autorizada; sem chave, trancar a senha do root deixaria o servidor sem
  # acesso humano. O acesso de último recurso continua sendo o modo de recuperação/console da Hostinger (independe do sshd).
  [ "$pw" = no ] && root="PermitRootLogin prohibit-password"
  mkdir -p /etc/ssh/sshd_config.d
  cat >/etc/ssh/sshd_config.d/00-leoflow.conf <<EOF
# Leo Flow: endurecimento do SSH. PasswordAuthentication=$pw (modo $LF_SSH_PASSWORD_AUTH; chaves em root: $keys).
$root
PasswordAuthentication $pw
KbdInteractiveAuthentication no
X11Forwarding no
MaxAuthTries 3
LoginGraceTime 30
EOF
  if [ "$pw" = yes ]; then log "AVISO: login por senha SSH continua LIGADO (sem chave autorizada): use senha forte (a do recreate) e o fail2ban protege"; fi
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
  if command -v docker >/dev/null 2>&1; then
    log "Docker já instalado pelo template ($(docker --version)): mantido, sem reinstalar"
  else
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc && chmod a+r /etc/apt/keyrings/docker.asc
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" >/etc/apt/sources.list.d/docker.list
    apt-get update -y
    apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  fi
  # daemon.json: MESCLA (o template pode trazer configuração própria); só reinicia o Docker se algo mudou
  mkdir -p /etc/docker
  local dj=/etc/docker/daemon.json want='{"log-driver":"json-file","log-opts":{"max-size":"20m","max-file":"5"},"live-restore":true}' new
  if [ -s "$dj" ]; then new=$(jq -S --argjson w "$want" '. * $w' "$dj") || die "daemon.json inválido"; else new=$(jq -S -n --argjson w "$want" '$w'); fi
  if [ "$new" != "$(jq -S . "$dj" 2>/dev/null)" ]; then printf '%s\n' "$new" >"$dj"; systemctl restart docker; log "daemon.json atualizado (logs com rotação, live-restore)"; fi
  systemctl enable --now docker >/dev/null 2>&1 || true
  [ -n "$(id -u "$LF_ADMIN_USER" 2>/dev/null)" ] && usermod -aG docker "$LF_ADMIN_USER" || true
  # o override usa !reset/!override: Compose >= 2.24
  local cv; cv=$(docker compose version --short 2>/dev/null | sed 's/^v//')
  if [ -z "$cv" ] || ! printf '%s\n%s\n' 2.24.0 "$cv" | sort -V -C; then
    log "docker compose ${cv:-ausente} < 2.24: instalando docker-compose-plugin do repositório oficial"
    apt-get install -y docker-compose-plugin || true
    cv=$(docker compose version --short 2>/dev/null | sed 's/^v//')
    [ -n "$cv" ] && printf '%s\n%s\n' 2.24.0 "$cv" | sort -V -C || die "docker compose ${cv:-ausente}: preciso de >= 2.24"
  fi
  log "docker compose $cv"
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
  # subshell: o umask 077 NÃO pode vazar (em 05/12 vazou e o clone do Supabase saiu 0600; o Postgres não leu roles.sql)
  [ -f "$LF_ETC/age.key" ] || { (umask 077; age-keygen -o "$LF_ETC/age.key" 2>/dev/null); log "chave age dos backups gerada (privada em $LF_ETC/age.key; exporte com: leoflow age-key export)"; }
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
  # defesa: scripts de init (roles.sql...) e configs montados precisam de leitura para o usuário do contêiner
  find "$LF_STACK/volumes" \( -path "$LF_STACK/volumes/db/data" -o -path "$LF_STACK/volumes/storage" \) -prune -o -exec chmod go+rX {} +
  log "commit $head conferido"
}

stack_env() {
  step "segredos e variáveis da pilha (gerados AQUI; nada vem do repositório)"
  local f=$LF_STACK/.env first=${LF_API_DOMAIN%%,*} doms
  doms=$(proxy_domains "$LF_API_DOMAIN")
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
  dns=$(public_a "$first")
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
  umask 022   # arquivos montados nos contêineres precisam ser legíveis por usuários não-root (postgres, supavisor)
  mkdir -p "$(dirname "$LF_LOG")"
  exec > >(tee -a "$LF_LOG") 2>&1
  preflight; base_os; hardening; docker_tools; supabase_src; stack_env; bring_up; schedule; summary
}

main "$@"
