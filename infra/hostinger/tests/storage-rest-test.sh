#!/usr/bin/env bash
# Teste FUNCIONAL da cópia do Storage pela opção (c): política temporária com token na ORIGEM + storage-probe + storage-rest.
# Sobe com Docker um Postgres do Supabase e DOIS storage-api (origem com os arquivos, destino vazio) no MESMO banco, com um
# Caddy que imita o gateway (/storage/v1 -> storage-api): origem em 127.0.0.1:8001, destino em 127.0.0.1:8000.
# Confere: sem token = 400, token errado = 400, token certo = 200 só para LEITURA (escrita continua negada), cópia de todos os
# objetos com bytes idênticos (inclusive vazio e nomes com espaço/parênteses/&/+/=), mesmo com o bucket restrito depois do
# upload (tipo/tamanho), retomada e fechamento da política. Origem e destino dividem o banco: a volta dos limites não é conferida.
# Uso: SB_DOCKER_DIR=<supabase/docker do self-hosted/v0.8.6> bash tests/storage-rest-test.sh   (usa as portas 8000/8001 locais)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1
W=$PWD; : "${SB_DOCKER_DIR:?defina SB_DOCKER_DIR}"
T=$(mktemp -d); P=lfsttest
cleanup() { docker rm -f "$P-dst" "$P-gw" >/dev/null 2>&1 || true; (cd "$T/sb" && docker compose -p "$P" down -v >/dev/null 2>&1) || true; rm -rf "$T"; }
trap cleanup EXIT
ok() { printf 'OK    %s\n' "$*"; }; fail() { printf 'FALHA %s\n' "$*"; exit 1; }
cp -r "$SB_DOCKER_DIR" "$T/sb"; cp "$T/sb/.env.example" "$T/sb/.env"
cd "$T/sb"; docker compose -p "$P" up -d db >/dev/null 2>&1
for _ in $(seq 60); do [ "$(docker inspect -f '{{.State.Health.Status}}' supabase-db 2>/dev/null)" = healthy ] && break; sleep 3; done
docker compose -p "$P" up -d --no-deps storage >/dev/null 2>&1
for _ in $(seq 60); do [ "$(docker inspect -f '{{.State.Health.Status}}' supabase-storage 2>/dev/null)" = healthy ] && break; sleep 3; done
mkdir -p "$T/dstfiles" "$T/gw"
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' supabase-storage | grep -v '^$' >"$T/storage.env"
docker run -d --name "$P-dst" --network "${P}_default" --env-file "$T/storage.env" -v "$T/dstfiles:/var/lib/storage" supabase/storage-api:"$(docker inspect -f '{{.Config.Image}}' supabase-storage | cut -d: -f2)" >/dev/null
printf '{\n\tauto_https off\n\tadmin off\n}\n:8000 {\n\thandle_path /storage/v1/* {\n\t\treverse_proxy %s:5000\n\t}\n}\n:8001 {\n\thandle_path /storage/v1/* {\n\t\treverse_proxy supabase-storage:5000\n\t}\n}\n' "$P-dst" >"$T/gw/Caddyfile"
docker run -d --name "$P-gw" --network "${P}_default" -p 127.0.0.1:8000:8000 -p 127.0.0.1:8001:8001 -v "$T/gw/Caddyfile:/etc/caddy/Caddyfile:ro" "${CADDY_IMAGE:-caddy:2.11.9}" >/dev/null
for _ in $(seq 30); do curl -fsS -m 3 http://127.0.0.1:8000/storage/v1/status >/dev/null 2>&1 && curl -fsS -m 3 http://127.0.0.1:8001/storage/v1/status >/dev/null 2>&1 && break; sleep 2; done
# objetos na origem (pela chave de serviço, direto no storage-api da origem)
cat >"$T/seed.js" <<'JS'
const B='http://127.0.0.1:5000', K=process.env.SERVICE_KEY, A=process.env.ANON_KEY, tok=process.argv[2]||'', mode=process.argv[3]||'seed';
const h=(k,x={})=>({apikey:k, Authorization:'Bearer '+k, ...x}); const enc=n=>n.split('/').map(encodeURIComponent).join('/');
(async()=>{
  if (mode==='seed') {
    await fetch(B+'/bucket',{method:'POST',headers:h(K,{'content-type':'application/json'}),body:JSON.stringify({id:'b1',name:'b1',public:false})});
    for (const [n,b,t] of [['pasta/f1.txt',Buffer.from('ola mundo'),'text/plain'],['fotos/acao 1 (x)&y.jpg',Buffer.from([0,1,2,255,254,10,13]),'image/jpeg'],
                           ['vazio/.emptyFolderPlaceholder',Buffer.alloc(0),'application/octet-stream'],['a+b/c d,e=1.png',Buffer.alloc(300000,7),'image/png']]) {
      const r=await fetch(B+'/object/b1/'+enc(n),{method:'POST',headers:h(K,{'content-type':t,'cache-control':'max-age=60'}),body:b}); if(r.status!==200) { console.log('SEED',n,r.status); process.exit(1); }
    }
    return;
  }
  const out=[];
  for (const hd of [{},{'x-lf-mig':'errado'},{'x-lf-mig':tok}]) {
    const g=await fetch(B+'/object/authenticated/b1/pasta/f1.txt',{headers:h(A,hd)});
    const p=await fetch(B+'/object/b1/novo.txt',{method:'POST',headers:h(A,{...hd,'content-type':'text/plain'}),body:'x'});
    out.push(g.status+'/'+p.status);
  }
  console.log(out.join(' '));
})();
JS
docker cp "$T/seed.js" supabase-storage:/tmp/lf-seed.js; docker exec supabase-storage node /tmp/lf-seed.js x seed || fail "seed"
# restrição posterior aos objetos (só PNG, até 100 KB): sem tirar os limites durante a cópia, 3 dos 4 uploads seriam recusados
docker exec supabase-db psql -U supabase_admin -d postgres -X -q -c "update storage.buckets set allowed_mime_types = '{image/png}', file_size_limit = 100000 where id = 'b1'"
TOK=$(openssl rand -hex 32)
sed "s/__TOKEN__/$TOK/g" "$W/sql/source-storage-read-open.sql" | docker exec -i supabase-db psql -U postgres -X -q -At -v ON_ERROR_STOP=1 >/dev/null || fail "abrir política"
r=$(docker exec supabase-storage node /tmp/lf-seed.js "$TOK" check)
[ "$r" = "400/400 400/400 200/400" ] && ok "política temporária: só leitura e só com o token certo ($r)" || fail "política temporária: $r"
# a cópia, com as funções do próprio leoflow-migrate (modo nativo: psql do host no IP do contêiner)
DBIP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' supabase-db)
PW=$(grep '^POSTGRES_PASSWORD=' .env | cut -d= -f2-)
export LF_NATIVE=1 LF_PGBIN=${LF_PGBIN:-/usr/lib/postgresql/16/bin} LF_MIGRATE_SOURCE_ONLY=1
R=$T/run; mkdir -p "$R"/home "$R"/work "$R"/logs "$R"/etc "$R"/stack
export LF_HOME=$R/home LF_WORK=$R/work LF_LOGS=$R/logs LF_ETC=$R/etc LF_STACK=$R/stack
grep '^SERVICE_ROLE_KEY=' .env >"$LF_STACK/.env"
export SRC_DB_HOST=$DBIP SRC_DB_PORT=5432 SRC_DB_USER=postgres SRC_DB_PASSWORD=$PW SRC_PROJECT_REF=abcdefgh SRC_SSLMODE=disable
export DST_HOST=$DBIP DST_PORT=5432 DST_USER=postgres DST_PASSWORD=$PW LF_API_DOMAIN=api.exemplo.test
export SRC_SUPABASE_URL=http://127.0.0.1:8001 SRC_STORAGE_TOKEN=$TOK MIG_TRANSFERS=3
SRC_ANON_KEY=$(grep '^ANON_KEY=' .env | cut -d= -f2-); export SRC_ANON_KEY
cd "$W"
# shellcheck disable=SC1091
source bin/leoflow-migrate
( storage_probe ) >"$T/probe.log" 2>&1 && ok "storage-probe" || { cat "$T/probe.log"; fail "storage-probe"; }
( storage_rest ) >"$T/rest.log" 2>&1 || { cat "$T/rest.log"; fail "storage-rest"; }
grep -q '4 de 4 copiados; falhas nesta rodada: 0' "$T/rest.log" && ok "storage-rest copiou 4 de 4 na 1ª rodada" || { cat "$T/rest.log"; fail "storage-rest contagem"; }
( storage_rest ) >"$T/rest2.log" 2>&1 || true
grep -q 'a copiar 0' "$T/rest2.log" && ok "storage-rest retomável (2ª rodada não recopia nada)" || fail "retomada"
sums() { (cd "$1" && find . -type f -print0 | while IFS= read -r -d '' f; do printf '%s %s\n' "$(sha256sum <"$f" | cut -c1-64)" "$(dirname "$f" | sed 's#^\./[^/]*/[^/]*/##')"; done | sort -k2); }
diff <(sums "$T/sb/volumes/storage" | grep ' b1/') <(sums "$T/dstfiles") >/dev/null && ok "bytes idênticos na origem e no destino (4 objetos)" || fail "conteúdo divergente"
sed "s/__TOKEN__/x/g" sql/source-storage-read-close.sql | docker exec -i supabase-db psql -U postgres -X -q -At -v ON_ERROR_STOP=1 >/dev/null || fail "fechar política"
r=$(docker exec supabase-storage node /tmp/lf-seed.js "$TOK" check)
[ "$r" = "400/400 400/400 400/400" ] && ok "política fechada: token deixa de funcionar ($r)" || fail "política fechada: $r"
echo "TESTE DO STORAGE (opção c): OK"
