#!/usr/bin/env bash
# Gera infra/hostinger/post-install.sh = "bootstrap" legível (configuração NÃO secreta + extração) + carga embutida.
# A carga é um tar.xz em base64, determinístico, com cópias SEM COMENTÁRIOS de installer.sh, bin/, compose/, sql/
# (menos source-*.sql) e VERSIONS; os comentários ficam nos fontes do repositório. O caminho oficial é o bootstrap
# (bootstrap-post-install.sh, 2 KB) que baixa este arquivo do GitHub: o limite de 48 KB da Hostinger vale só para o bootstrap.
# Acima de 48 KB este arquivo deixa de caber como post-install direto (alternativa sem GitHub): o build avisa.
# Linhas "#:" dos scripts são mantidas: são o texto de ajuda (--help) de cada comando.
#   bash build-post-install.sh           gera/atualiza post-install.sh
#   bash build-post-install.sh --check   falha se o post-install.sh versionado não for igual ao gerado dos fontes
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
LIMIT=98304; HOSTINGER=49152

stage=$(mktemp -d); tmp=$(mktemp); trap 'rm -rf "$stage" "$tmp"' EXIT
mkdir -p "$stage/bin" "$stage/compose" "$stage/sql"
strip_sh()   { sed -E '1b;/^[[:space:]]*#([^:]|$)/d;/^[[:space:]]*$/d' "$1"; }
strip_conf() { sed -E '/^[[:space:]]*#/d;/^[[:space:]]*$/d' "$1"; }
strip_sql()  { sed -E '/^[[:space:]]*--/d;/^[[:space:]]*$/d' "$1"; }
strip_sh installer.sh >"$stage/installer.sh"; chmod 755 "$stage/installer.sh"
for f in bin/*;     do strip_sh   "$f" >"$stage/$f"; chmod 755 "$stage/$f"; done
for f in compose/*; do strip_conf "$f" >"$stage/$f"; done
# FORA da carga (não são usados no servidor): jobs/ (modelo que a sessão lê do repositório) e sql/source-*.sql
# (rodam na ORIGEM pela conexão autorizada da sessão).
for f in sql/*;     do case $(basename "$f") in source-*) continue;; esac; strip_sql "$f" >"$stage/$f"; done
strip_conf VERSIONS >"$stage/VERSIONS"

build() {
  cat <<'HDR'
#!/usr/bin/env bash
# Leo Flow - post-install da Hostinger (KVM 4, Ubuntu 24.04): constrói o Supabase self-hosted do zero (idempotente).
# ARQUIVO GERADO por infra/hostinger/build-post-install.sh; não edite à mão (o teste run-tests.sh acusa divergência),
# a não ser o bloco de configuração NÃO secreta logo abaixo. A lógica (installer.sh, bin/, compose/, sql/, VERSIONS) segue
# compactada (tar.xz + base64) no fim deste arquivo: o repositório tem tudo legível em infra/hostinger/. Sem segredos aqui.
# Ordem do que roda: este trecho extrai a carga em /opt/leoflow e executa /opt/leoflow/installer.sh.
# Para ver o instalador depois de instalado: less /opt/leoflow/installer.sh. Saída: /post_install.log e /var/log/leoflow-install.log.
set -Eeuo pipefail
export DEBIAN_FRONTEND=noninteractive LC_ALL=C.UTF-8
set -a
HDR
  awk '/^# @cfg-begin/{f=1; next} /^# @cfg-end/{f=0} f' installer.sh
  cat <<'BODY'
set +a

boot() {
  local home=/opt/leoflow self=/post_install
  [ "$(id -u)" -eq 0 ] || { echo "precisa ser root" >&2; exit 1; }
  command -v xz >/dev/null || { apt-get update -y && apt-get install -y --no-install-recommends xz-utils; }
  mkdir -p "$home"
  [ -f "$self" ] || self=$0
  if [ -f "$self" ] && [ "$self" != "$home/post-install.sh" ]; then cp -f "$self" "$home/post-install.sh"; chmod 700 "$home/post-install.sh"; fi
  payload | base64 -d | tar -xJ -C "$home" --no-same-owner
  exec bash "$home/installer.sh" "$@"
}

payload() {
cat <<'LF_PAYLOAD_EOF'
BODY
  (cd "$stage" && tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='2020-01-01 00:00:00' --mode='u+rwX,go+rX,go-w' \
      -cf - installer.sh bin compose sql VERSIONS | xz -9e -c | base64 -w 76)
  echo 'LF_PAYLOAD_EOF'
  echo '}'
  echo
  echo 'boot "$@"'
}

build >"$tmp"
size=$(stat -c %s "$tmp")
[ "$size" -le "$LIMIT" ] || { echo "ERRO: post-install.sh com $size bytes > limite $LIMIT" >&2; exit 1; }

case ${1:-} in
  --check)
    cmp -s "$tmp" post-install.sh || { echo "ERRO: post-install.sh está desatualizado em relação aos fontes (rode build-post-install.sh)" >&2; exit 1; }
    echo "OK: post-install.sh em dia ($size bytes, limite $LIMIT)"
    [ "$size" -le "$HOSTINGER" ] || echo "AVISO: $size bytes > 48 KB: só pelo bootstrap (não cabe como post-install direto)" ;;
  *)
    cp "$tmp" post-install.sh; chmod 755 post-install.sh
    echo "post-install.sh gerado: $size bytes (limite $LIMIT; folga $((LIMIT - size)))" ;;
esac
