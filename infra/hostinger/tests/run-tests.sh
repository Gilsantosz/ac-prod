#!/usr/bin/env bash
# Testes locais do kit (não sobem o Supabase): sintaxe bash, shellcheck, YAML, merge do compose com o upstream fixado,
# tamanho/atualização do post-install e ausência de segredos. Uso: bash infra/hostinger/tests/run-tests.sh
# Variável opcional SB_DOCKER_DIR: pasta docker/ do supabase/supabase na tag de VERSIONS (para testar o merge do compose).
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1
fail=0
ok()  { printf 'OK    %s\n' "$*"; }
bad() { printf 'FALHA %s\n' "$*"; fail=1; }

for f in installer.sh build-post-install.sh post-install.sh bin/* tests/*.sh; do
  bash -n "$f" 2>/tmp/lf-bash-n.err && ok "bash -n $f" || { bad "bash -n $f"; cat /tmp/lf-bash-n.err; }
done
if command -v shellcheck >/dev/null; then
  # SC1091: arquivos "source"d só existem no servidor; SC2034/SC2154: variáveis vindas de VERSIONS/secrets.env
  if shellcheck -x -S warning -e SC1091,SC2034,SC2154 -s bash installer.sh build-post-install.sh bin/* tests/*.sh; then ok "shellcheck"; else bad "shellcheck"; fi
else echo "PULADO shellcheck (não instalado)"; fi

if command -v yamllint >/dev/null; then
  yamllint -d '{extends: relaxed, rules: {line-length: disable, indentation: disable}}' compose/docker-compose.leoflow.yml jobs/*.yml && ok "yamllint" || bad "yamllint"
fi
for j in jobs/*.yml; do
  [ "$(wc -c <"$j")" -le 8192 ] && ok "$j <= 8192 caracteres" || bad "$j passa de 8192 caracteres (limite do Docker Manager)"
done

bash build-post-install.sh --check && ok "post-install.sh em dia (instalação pelo bootstrap)" || bad "post-install.sh"
[ "$(wc -c <bootstrap-post-install.sh)" -le 49152 ] && ok "bootstrap <= 48 KB (limite da Hostinger)" || bad "bootstrap passa de 48 KB"

# merge do compose (upstream fixado + overlay do Caddy + override do kit)
if [ -n "${SB_DOCKER_DIR:-}" ] && [ -f "$SB_DOCKER_DIR/docker-compose.yml" ] && command -v docker >/dev/null; then
  tmp=$(mktemp -d); cp -r "$SB_DOCKER_DIR/." "$tmp/"; mkdir -p "$tmp/leoflow"; cp compose/docker-compose.leoflow.yml "$tmp/leoflow/"
  cp "$SB_DOCKER_DIR/.env.example" "$tmp/.env"
  printf 'PROXY_DOMAIN=api.exemplo.test\nACME_EMAIL=a@b.test\nJWT_KEYS=[]\nJWT_JWKS={"keys":[]}\nPUBLIC_FUNCTIONS=a,b\n' >>"$tmp/.env"
  if (cd "$tmp" && docker compose --project-directory . -f docker-compose.yml -f docker-compose.caddy.yml -f leoflow/docker-compose.leoflow.yml config >/tmp/lf-merged.yaml 2>/tmp/lf-merge.err); then
    ok "docker compose config (merge) válido"
    # nenhuma porta pública além de 80/443 no compose renderizado
    if python3 -I - /tmp/lf-merged.yaml <<'PY'
import sys, re
t = open(sys.argv[1]).read()
bad = []
for m in re.finditer(r'published: "(\d+)"', t):
    if m.group(1) not in ('80', '443'):
        # só pode aparecer com host_ip 127.0.0.1 logo antes
        ctx = t[max(0, m.start()-80):m.start()]
        if 'host_ip: 127.0.0.1' not in ctx:
            bad.append(m.group(1))
print('portas publicadas fora de loopback/80/443:', bad or 'nenhuma')
sys.exit(1 if bad else 0)
PY
    then ok "só 80/443 públicos no compose"; else bad "porta pública inesperada no compose"; fi
    grep -q 'archive_command=' /tmp/lf-merged.yaml && ok "archive_command presente" || bad "archive_command ausente"
    grep -q 'reverse_proxy supabase-envoy:8000' compose/Caddyfile && ! grep -q 'reverse_proxy api-gw' compose/Caddyfile &&
      ok "Caddy da produção usa o nome do contêiner (sem ambiguidade com a rede do teste)" || bad "Caddyfile ainda usa api-gw"
    # instância de teste: sem Caddy, sem NENHUMA porta publicada, contêineres lfteste-*, spool próprio
    cp compose/docker-compose.teste.yml "$tmp/leoflow/"
    if (cd "$tmp" && docker compose --project-directory . -f docker-compose.yml -f leoflow/docker-compose.leoflow.yml -f leoflow/docker-compose.teste.yml config >/tmp/lf-teste.yaml 2>/tmp/lf-teste.err); then
      ok "docker compose config (teste) válido"
      if python3 -I - /tmp/lf-teste.yaml <<'PY'
import sys, yaml
d = yaml.safe_load(open(sys.argv[1]))['services']
bad = [n for n, s in d.items() if s.get('ports')]
bad += [n for n, s in d.items() if not str(s.get('container_name', '')).startswith('lfteste-')]
bad += ['caddy'] if 'caddy' in d else []
spool = [v for v in d['db'].get('volumes', []) if v.get('target') == '/wal-spool']
bad += [] if len(spool) == 1 and spool[0]['source'] == '/opt/leoflow/teste/wal-spool' else ['wal-spool']
bad += [n for n, s in d.items() if not s.get('mem_limit')]
bad += [] if yaml.safe_load(open(sys.argv[1])).get('name') == 'supabase-teste' else ['nome do projeto (seria o mesmo da produção)']
print('problemas no teste:', bad or 'nenhum')
sys.exit(1 if bad else 0)
PY
      then ok "teste: sem portas, sem Caddy, lfteste-*, spool e memória próprios"; else bad "isolamento do teste"; fi
    else bad "docker compose config (teste) falhou: $(head -3 /tmp/lf-teste.err)"; fi
  else bad "docker compose config falhou: $(head -3 /tmp/lf-merge.err)"; fi
  rm -rf "$tmp"
else echo "PULADO merge do compose (defina SB_DOCKER_DIR e tenha docker compose)"; fi

# incidente de 02/01/2027: o leoflow da produção chamava o leoflow-teste, que herdava LF_STACK=/docker/supabase e
# instalou o teste por cima da produção. Filho em outra instância recalcula tudo; teste na pasta da produção é recusado.
child=$(LF_HOME=/tmp/lf-t bash -c 'source bin/lib.sh; LF_INSTANCE=teste bash -c "source bin/lib.sh; echo \$LF_STACK \$LF_SPOOL \$LF_ETC \$(ct db)"' 2>&1)
forced=$(LF_INSTANCE=teste LF_STACK=/docker/supabase bash -c 'source bin/lib.sh; echo PASSOU' 2>&1)
if [ "$child" = "/docker/supabase-teste /tmp/lf-t/teste/wal-spool /etc/leoflow-teste lfteste-db" ] && [[ $forced != *PASSOU* ]]
then ok "teste não herda pastas da produção e é recusado em /docker/supabase"; else bad "instância de teste herdou a produção: $child | $forced"; fi

# segredos: nenhum padrão de chave/token no kit
if grep -rEn '(eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|sb_(secret|publishable)_[A-Za-z0-9_-]{16,}|AGE-SECRET-KEY-|sbp_[a-f0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY)' . ../../docs/migracao-hostinger.md --include='*' --exclude=run-tests.sh --exclude=post-install.sh 2>/dev/null; then
  bad "padrão de segredo encontrado"
else ok "sem padrões de segredo no kit e no roteiro"; fi
# a carga embutida: extrai do post-install.sh (sem rodar o instalador), confere sintaxe e procura segredos nos arquivos de dentro
px=$(mktemp -d)
if sed '$d' post-install.sh >"$px/boot.sh" && bash -c "source '$px/boot.sh' && payload | base64 -d | tar -xJ -C '$px' --no-same-owner" 2>/dev/null; then
  ok "carga embutida extrai (tar.xz em base64)"
  bad_n=0; for f in "$px"/installer.sh "$px"/bin/*; do bash -n "$f" 2>/dev/null || { bad "bash -n na carga: $f"; bad_n=1; }; done
  [ $bad_n -eq 0 ] && ok "scripts da carga com sintaxe válida"
  for f in installer.sh bin/leoflow bin/leoflow-migrate bin/leoflow-backup compose/docker-compose.leoflow.yml compose/Caddyfile sql/inventory.sql VERSIONS; do
    [ -s "$px/$f" ] || bad "carga sem $f"
  done
  [ -e "$px/jobs" ] || [ -e "$px/sql/source-migrator-role.sql" ] && bad "carga contém arquivos que deviam ficar de fora"
  if grep -rEn '(eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|sb_(secret|publishable)_[A-Za-z0-9_-]{16,}|AGE-SECRET-KEY-|sbp_[a-f0-9]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY)' "$px" --exclude=boot.sh; then
    bad "padrão de segredo na carga embutida"; else ok "sem padrões de segredo na carga embutida"; fi
  # o texto de ajuda (#:) sobrevive à remoção de comentários
  for c in leoflow-migrate leoflow-backup leoflow-functions; do
    grep -q '^#:' "$px/bin/$c" && ok "ajuda (#:) preservada em $c" || bad "ajuda (#:) perdida em $c"
  done
else bad "não consegui extrair a carga embutida do post-install.sh"; fi
rm -rf "$px"

# invariantes das decisões da revisão (baratos; quebram se alguém desfizer sem querer)
grep -q 'request>headers>X-Lf-Admin-Token delete' compose/Caddyfile && grep -q 'request>headers>Apikey delete' compose/Caddyfile \
  && ok "log do Caddy sem token do sqlgate e sem apikey" || bad "filtro de cabeçalhos secretos do log do Caddy ausente"
grep -q '^LF_DISABLE_SIGNUP=${LF_DISABLE_SIGNUP:-true}' installer.sh && ok "DISABLE_SIGNUP=true por padrão" || bad "DISABLE_SIGNUP padrão não é true"
pub=$(sed -n 's/^LF_PUBLIC_FUNCTIONS=${LF_PUBLIC_FUNCTIONS:-\([^}]*\)}.*/\1/p' installer.sh)
want=archive-production-history,drive-oauth-callback,drive-production-retention,process-collection-inbox,process-collection-v3,project-collection-v3,recover-password,send-scheduled-reports,telegram-report-webhook,whatsapp-report-schedules
[ "$pub" = "$want" ] && ok "funções públicas = as 10 com verify_jwt=false em produção" || bad "lista de funções públicas difere da produção: $pub"
grep -q 'test -f /wal-spool/PAUSED' compose/docker-compose.leoflow.yml && ok "archive_command pausável (restore sem encher o spool)" || bad "archive_command sem pausa"
# Conexões da API: com os padrões do PostgREST (vida de 30 min, ocioso de 30 s) as conexões eram trocadas antes de esquentar e a
# maioria das chamadas pagava o custo da 1ª execução. As duas travas precisam andar juntas: só a vida de 12 h não segura o pool,
# porque depois de uma rajada o ocioso de 30 s fecha e abre uma conexão a cada 5 s (medições de 21/12/2026 em docs/migracao-hostinger.md).
grep -q 'PGRST_DB_POOL_MAX_LIFETIME: ${PGRST_DB_POOL_MAX_LIFETIME:-43200}' compose/docker-compose.leoflow.yml \
  && grep -q 'PGRST_DB_POOL_MAX_IDLETIME: ${PGRST_DB_POOL_MAX_IDLETIME:-43200}' compose/docker-compose.leoflow.yml \
  && ok "conexões do PostgREST: vida e tempo ocioso de 12 h (pool quente)" || bad "conexões do PostgREST fora do combinado (vida e tempo ocioso de 12 h)"
# Laço "while read" cuja lista vem pelo stdin e cujo corpo chama o pg17/docker (`docker run -i`): o contêiner come o resto da
# lista (aconteceu em 05/12: só o 1º role foi criado). Esses laços precisam ler do fd 3 (`read ... <&3` + `done 3< <(...)`).
stdin_loops=$(awk '
  function hit(b) { return b ~ /(^|[^a-z_])(sq|dq|dx|src|dst|pg17|psql_new|psql_src|docker)[[:space:]]/ }
  /while[^#]*read/ && !/<&3/ { if (/; *done/) { if (hit($0)) print FILENAME ":" FNR; next } inl=1; start=FNR; body=""; next }
  inl { body=body $0 "\n"; if ($0 ~ /^[[:space:]]*done/) { if (hit(body)) print FILENAME ":" start; inl=0 } }
' bin/leoflow bin/leoflow-* bin/lib.sh installer.sh | paste -sd' ' -)
[ -z "$stdin_loops" ] && ok "laços while-read não deixam o docker comer a lista" || bad "laço while-read com docker no corpo lendo do stdin: $stdin_loops"
# `$(consulta | head -N)`: o head fecha o pipe antes do fim, a consulta (psql via docker) morre por SIGPIPE e, com pipefail,
# o job inteiro cai com rc 141 (aconteceu na virada de 05/12 no storage-probe). Use `sed -n 1p`, que lê tudo.
head_pipes=$(grep -nE '(storage_list|(^|[^a-z_])(sq|dq|dx|psql_new|psql_src)[[:space:]][^|]*)[[:space:]]*\|[[:space:]]*head' bin/leoflow bin/leoflow-* bin/lib.sh installer.sh | grep -v '|| true' | cut -d: -f1,2 | paste -sd' ' -)
[ -z "$head_pipes" ] && ok "consulta | head não derruba job com SIGPIPE" || bad "consulta com saída grande cortada por head (rc 141 com pipefail): $head_pipes"
# CREATE PUBLICATION ... publish_via_partition_root = %s com um booleano: format() dá 't'/'f' e o Postgres recusa
# (virada de 05/12: supabase_realtime_messages_publication não foi criada). Tem de ir como texto (true/false).
grep -q "publish_via_partition_root = %s" bin/leoflow-migrate && ! grep -q "case when pubtruncate then 'truncate' end), pubviaroot)" bin/leoflow-migrate \
  && ok "publicações do Realtime com publish_via_partition_root em texto" || bad "publish_via_partition_root formatado como t/f (CREATE PUBLICATION falha)"
grep -q "policyname <> 'lf_migracao_leitura_tmp'" sql/managed-objs.sql && grep -qF 'lf\\_mig\\_%' bin/leoflow-migrate \
  && ok "política temporária e segredos lf_mig_* não vão para o destino" || bad "exclusão de lf_migracao_leitura_tmp/lf_mig_* ausente"
if grep -qE 'for select to anon' sql/source-storage-read-open.sql && ! grep -qiE 'for (all|insert|update|delete)|to (public|authenticated)' sql/source-storage-read-open.sql
then ok "política temporária do Storage: só SELECT, só anon"; else bad "política temporária do Storage larga demais"; fi

# pgmq.meta não tem coluna "name" (é queue_name): o laço antigo falhava calado e a virada de 05/12 abriu sem filas.
# A sequência do msg_id tem de passar do maior id do ARQUIVO (PK em msg_id) e o laço que chama psql via docker -i lê do fd 3.
if ! grep -qE 'select name from pgmq\.meta' bin/leoflow-migrate && grep -q 'select queue_name, is_partitioned, is_unlogged from pgmq.meta' bin/leoflow-migrate \
  && grep -q "coalesce(max(msg_id),0) from pgmq.a_" bin/leoflow-migrate && grep -q 'read -r q part unl <&3' bin/leoflow-migrate \
  && grep -q 'pgmq_check || ndiff' bin/leoflow-migrate
then ok "filas pgmq: queue_name, sequência acima do arquivo, conferidas no verify"; else bad "cópia das filas pgmq quebrada (coluna, sequência, fd ou verify)"; fi

# /etc/hosts da Hostinger põe o domínio do servidor em 127.0.1.1: dentro do contêiner do banco isso é o loopback dele e o
# pg_net dava "Couldn't connect to server" na própria URL (virada de 05/12). hosts_fix tira o domínio das linhas 127.*.
hprog=$(sed -n '/^hosts_fix() {/,/^}/p' bin/leoflow | sed -n '/awk -v doms/,/\/etc\/hosts >"$tmp"/p' | sed "1s/.*awk -v doms=\"\$doms\" -v ip=\"\$ip\" '//; \$s/' \/etc\/hosts >\"\$tmp\"//")
hin=$'127.0.0.1 localhost\n127.0.1.1 srv1.hstgr.cloud srv1\n::1 localhost ip6-localhost'
hout=$(printf '%s\n' "$hin" | awk -v doms="srv1.hstgr.cloud,1-2-3-4.sslip.io" -v ip=1.2.3.4 "$hprog")
hout2=$(printf '%s\n' "$hout" | awk -v doms="srv1.hstgr.cloud,1-2-3-4.sslip.io" -v ip=1.2.3.4 "$hprog")
if printf '%s\n' "$hout" | grep -qx '127.0.1.1 srv1' && printf '%s\n' "$hout" | grep -qx '1.2.3.4 srv1.hstgr.cloud 1-2-3-4.sslip.io # leoflow-hosts' \
  && ! printf '%s\n' "$hout" | grep -q '^127.*hstgr' && [ "$hout" = "$hout2" ] && grep -q '^  hosts_fix$' bin/leoflow && grep -qE 'unban\|hosts-fix(\|teste)?\) ;;' bin/leoflow
then ok "domínio público fora de 127.0.1.1 no /etc/hosts (idempotente, no kit apply e em job)"; else bad "hosts_fix não tira o domínio de 127.0.1.1 (pg_net chama o próprio loopback)"; fi

# Segredos pelo formulário do Docker Manager: um campo LF_SET_* deixado vazio não pode apagar o segredo que já existe.
st=$(mktemp -d); mkdir -p "$st/etc" "$st/stack"
sfn=$(sed -n '/^secrets_set() {/,/^}/p' bin/leoflow)
sres=$( (env_set() { grep -v "^$2=" "$1" 2>/dev/null >"$1.t"; printf '%s=%s\n' "$2" "$3" >>"$1.t"; mv "$1.t" "$1"; }; log() { :; }; warn() { :; }; die() { exit 1; }
  LF_ETC=$st/etc LF_STACK=$st/stack; printf 'RESEND_API_KEY=antigo\nTELEGRAM_BOT_TOKEN=antigo\n' >"$LF_STACK/functions.env"
  eval "$sfn"; export LF_SET_FN_RESEND_API_KEY=novo LF_SET_FN_TELEGRAM_BOT_TOKEN=; secrets_set >/dev/null 2>&1; sort "$LF_STACK/functions.env") )
rm -rf "$st"
if [ "$sres" = $'RESEND_API_KEY=novo\nTELEGRAM_BOT_TOKEN=antigo' ]
then ok "LF_SET_* vazio é ignorado (não apaga segredo existente); preenchido é gravado"; else bad "secrets_set gravou valor vazio por cima de segredo: $sres"; fi

# verify --strict: uma view que o pg_restore não criou (ws_data_*, sector_workspace.*) tem de aparecer como diferença de estrutura.
grep -q "c.relkind in ('v','m')) v" bin/leoflow-migrate && ok "verify conta views e matviews na estrutura" || bad "verify não compara views (view faltando passaria no --strict)"

# Segredo novo de LF_SET_FN_* só chega às funções com o contêiner RECRIADO: `docker compose restart` reaproveita o
# ambiente da criação e não relê functions.env (em 06/12 a senha do Gmail ficou gravada e invisível para a função).
if grep -q 'reload_functions() { compose up -d --no-deps --force-recreate functions; }' bin/leoflow-functions \
  && grep -q '  restart) reload_functions ;;' bin/leoflow-functions && ! grep -q 'compose restart functions' bin/leoflow-functions
then ok "functions restart recria o contêiner (as funções leem os segredos novos)"; else bad "functions restart não recria o contêiner: segredo novo não chega às funções"; fi

# O bootstrap da Hostinger baixa o post-install.sh FIXADO num commit: se o kit mudou e o pino não, uma reinstalação do zero
# pega o kit velho (ex.: sem o acl-sync de colunas). O sha256 fixado tem de ser o do post-install.sh atual.
bsum=$(sed -n 's/^SUM=//p' bootstrap-post-install.sh); brev=$(sed -n 's/^REV=//p' bootstrap-post-install.sh)
if [ "$bsum" = "$(sha256sum post-install.sh | cut -d' ' -f1)" ]; then
  if git cat-file -e "$brev:infra/hostinger/post-install.sh" 2>/dev/null; then
    [ "$(git show "$brev:infra/hostinger/post-install.sh" | sha256sum | cut -d' ' -f1)" = "$bsum" ] \
      && ok "bootstrap fixado no kit atual ($brev, sha256 confere)" || bad "bootstrap: o commit $brev não tem o post-install.sh com o sha256 fixado"
  else ok "bootstrap fixado no sha256 do kit atual (commit $brev não está neste clone para conferir)"; fi
else bad "bootstrap fixado em kit VELHO ($brev): rode build, commite e aponte REV/SUM para o commit novo"; fi

exit $fail
