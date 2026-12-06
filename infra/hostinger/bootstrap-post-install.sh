#!/usr/bin/env bash
# Leo Flow - bootstrap do post-install da Hostinger: baixa infra/hostinger/post-install.sh fixado no commit,
# confere o sha256 e só então o executa no lugar de /post_install (saída continua em /post_install.log).
set -Eeuo pipefail
REV=38941b58f6b4677a0e5130637c90df79669351c0
SUM=ba1376d46d531d5bac2712b995cc47d4156d46e1a52ebdca085d752338e1d218
URL="https://raw.githubusercontent.com/Gilsantosz/ac-prod/$REV/infra/hostinger/post-install.sh"
TMP=/root/leoflow-post-install.sh.part
echo "bootstrap $(date -Is): baixando $URL"
command -v curl >/dev/null || { apt-get update -y && apt-get install -y --no-install-recommends curl ca-certificates; }
ok=0
for i in $(seq 1 40); do
  if curl -fsSL --connect-timeout 10 --max-time 120 -o "$TMP" "$URL" && echo "$SUM  $TMP" | sha256sum -c --status -; then ok=1; break; fi
  echo "bootstrap: tentativa $i falhou; nova em 15 s"; sleep 15
done
[ "$ok" = 1 ] || { echo "BOOTSTRAP_FAIL: o kit não veio com o sha256 esperado"; exit 1; }
chmod 700 "$TMP"; mv -f "$TMP" /post_install.new; mv -f /post_install.new /post_install
echo "bootstrap: kit conferido (sha256 $SUM); executando /post_install numa unidade própria do systemd"
# A Hostinger roda o post-install como filho do qemu-guest-agent. O apt upgrade do instalador atualiza esse pacote, o serviço
# reinicia e mata o processo junto (aconteceu em 05/12, 20 s depois do início). Numa unidade própria, o instalador sobrevive.
exec systemd-run --unit=leoflow-install --collect --setenv=DEBIAN_FRONTEND=noninteractive --setenv=NEEDRESTART_MODE=l \
  -p StandardOutput=append:/post_install.log -p StandardError=append:/post_install.log /bin/bash /post_install
