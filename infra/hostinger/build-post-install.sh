#!/usr/bin/env bash
# Gera infra/hostinger/post-install.sh = installer.sh + carga embutida (bin/, compose/, sql/, jobs/, VERSIONS) + chamada main.
# A carga é um tar.xz em base64, determinístico. Limite da Hostinger para o script: 48 KB (49152 bytes).
#   bash build-post-install.sh           gera/atualiza post-install.sh
#   bash build-post-install.sh --check   falha se o post-install.sh versionado não for igual ao gerado dos fontes
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
LIMIT=49152

build() {
  cat installer.sh
  echo 'extract_payload() {'
  echo "  base64 -d <<'LF_PAYLOAD_EOF' | tar -xJ -C \"\$LF_HOME\" --no-same-owner"
  tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='2020-01-01 00:00:00' --mode='u+rwX,go+rX,go-w' \
      -cf - bin compose sql jobs VERSIONS | xz -9e -c | base64 -w 76
  echo 'LF_PAYLOAD_EOF'
  echo '}'
  echo 'main "$@"'
}

tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
build >"$tmp"
size=$(stat -c %s "$tmp")
[ "$size" -le "$LIMIT" ] || { echo "ERRO: post-install.sh com $size bytes > limite $LIMIT" >&2; exit 1; }

case ${1:-} in
  --check)
    cmp -s "$tmp" post-install.sh || { echo "ERRO: post-install.sh está desatualizado em relação aos fontes (rode build-post-install.sh)" >&2; exit 1; }
    echo "OK: post-install.sh em dia ($size bytes, limite $LIMIT)" ;;
  *)
    cp "$tmp" post-install.sh; chmod 755 post-install.sh
    echo "post-install.sh gerado: $size bytes (limite $LIMIT; folga $((LIMIT - size)))" ;;
esac
