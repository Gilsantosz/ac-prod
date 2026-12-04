#!/usr/bin/env bash
# Prova, num PostgreSQL local descartável (nenhum banco remoto), a migração
# 20261204120000_alerts_counters_update_first_v1:
#   (a) antes: N conciliações do mesmo alerta criam N posses;
#   (b) depois: criam 1;
#   (c) valores finais de alert_logs / production_realtime_counters idênticos
#       antes e depois para o mesmo roteiro (alerta novo, redetectado, resolvido,
#       reaberto, baixa manual, contador novo e existente...);
#   (d) corrida: outra sessão grava a mesma chave nova ao mesmo tempo e nada falha;
#   (e) a reversão restaura as definições vivas (md5) e o comportamento antigo;
#   (f) reaplicar falha limpo na guarda; definição divergente aborta sem alterar nada.
# Uso: tests/alerts-update-first/run.sh   (PG_BIN=/caminho/bin para outro PostgreSQL)
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
HERE="$ROOT/tests/alerts-update-first"
NAME=20261204120000_alerts_counters_update_first_v1
MIG="$ROOT/supabase/migrations/$NAME.sql"
RB="$ROOT/supabase/rollbacks/$NAME.sql"
BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
AS=(); [ "$(id -u)" = 0 ] && AS=(runuser -u postgres --)
DIR=$(mktemp -d /tmp/leoflow-alerts-update-first-XXXX); chmod 777 "$DIR"
PORT=55481
stop() { "${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap stop EXIT
"${AS[@]}" "$BIN/initdb" -D "$DIR/data" -A trust -U fixture >/dev/null
# track_functions: conta as execuções do gatilho de posse; checkpoints só quando o roteiro pede.
"${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -o "-k $DIR -c listen_addresses='' -p $PORT -c track_functions=all -c fsync=off -c checkpoint_timeout=1h -c max_wal_size=2GB" -l "$DIR/log" -w start >/dev/null
PSQL=("$BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$DIR" -p $PORT -U fixture -d postgres)
q() { "${PSQL[@]}" -A -t -c "$1"; }
ok() { echo "  ok  $1"; }
fail() { echo "  FALHOU  $1"; exit 1; }
eq() { [ "$2" = "$3" ] && ok "$1 ($2)" || fail "$1: obtido '$2', esperado '$3'"; }
lt() { awk -v a="$2" -v b="$3" 'BEGIN { exit !(a + 0 < b + 0) }' && ok "$1 ($2 < $3)" || fail "$1: $2 não é menor que $3"; }

REC='private.reconcile_mes_alerts_config_core_v1(jsonb,text[])'
FLU='private.flush_production_realtime_counter_deltas_v1(integer)'
GRD='private.ws_guard_write()'
src() { q "SELECT md5(prosrc) FROM pg_proc WHERE oid = '$1'::regprocedure"; }
def() { q "SELECT md5(pg_get_functiondef('$1'::regprocedure))"; }
acl() { q "SELECT coalesce(proacl::text, 'NULL') FROM pg_proc WHERE oid = '$1'::regprocedure"; }

# Pistas vivas de produção (04/12/2026): md5 de prosrc e de pg_get_functiondef.
LIVE_REC_SRC=6bc73ea3fb3f185d48967813c31015af;   LIVE_REC_DEF=60e17778decae83719650af317bcc4fe
LIVE_FLU_SRC=2f0d1eb56649643b82d22aac7887f0dc;   LIVE_FLU_DEF=d79ae5393fdb2c7741b79882c4059a76
LIVE_GRD_SRC=0d0b05ab87f3c9d3109ab72733b616be
LIVE_BEF_SRC=313c7df9a4e253200f6f88d3ab00c1a1
LIVE_AFT_SRC=fd917e7b53bbdea3ab1781f4f044efc9
LIVE_ENQ_SRC=bfb61eb90e205b6df49d79ed04b6180d

echo "== esquema (cópia fiel das funções vivas)"
"${PSQL[@]}" -f "$HERE/schema.sql" >/dev/null
eq "ws_guard_write idêntica à produção (prosrc)" "$(src "$GRD")" $LIVE_GRD_SRC
eq "handle_alert_logs_before idêntica à produção" "$(src 'public.handle_alert_logs_before()')" $LIVE_BEF_SRC
eq "handle_alert_logs_after idêntica à produção" "$(src 'public.handle_alert_logs_after()')" $LIVE_AFT_SRC
eq "enqueue_production_refresh_v1 idêntica à produção" "$(src 'private.enqueue_production_refresh_v1()')" $LIVE_ENQ_SRC
eq "conciliador vivo (prosrc)" "$(src "$REC")" $LIVE_REC_SRC
eq "conciliador vivo (pg_get_functiondef, o md5 informado pelo revisor)" "$(def "$REC")" $LIVE_REC_DEF
eq "descarga viva (prosrc)" "$(src "$FLU")" $LIVE_FLU_SRC
eq "descarga viva (pg_get_functiondef)" "$(def "$FLU")" $LIVE_FLU_DEF
ACL_REC=$(acl "$REC"); ACL_FLU=$(acl "$FLU")

# Pistas gravadas na própria migração: as de antes têm de ser as vivas.
pin() { grep -m1 "^      ('$1'" "$MIG" | cut -d"'" -f"$2"; }
eq "migração fixa o prosrc vivo do conciliador" "$(pin 'private.reconcile_mes_alerts_config_core_v1(jsonb,text\[\])' 4)" $LIVE_REC_SRC
eq "migração fixa a definição viva do conciliador" "$(pin 'private.reconcile_mes_alerts_config_core_v1(jsonb,text\[\])' 6)" $LIVE_REC_DEF
eq "migração fixa o prosrc vivo da descarga" "$(pin 'private.flush_production_realtime_counter_deltas_v1(integer)' 4)" $LIVE_FLU_SRC
eq "migração fixa a definição viva da descarga" "$(pin 'private.flush_production_realtime_counter_deltas_v1(integer)' 6)" $LIVE_FLU_DEF
NEW_REC_SRC=$(pin 'private.reconcile_mes_alerts_config_core_v1(jsonb,text\[\])' 8); NEW_REC_DEF=$(pin 'private.reconcile_mes_alerts_config_core_v1(jsonb,text\[\])' 10)
NEW_FLU_SRC=$(pin 'private.flush_production_realtime_counter_deltas_v1(integer)' 8); NEW_FLU_DEF=$(pin 'private.flush_production_realtime_counter_deltas_v1(integer)' 10)
q "SELECT prosrc FROM pg_proc WHERE oid = '$REC'::regprocedure" > "$DIR/old_rec.src"
q "SELECT prosrc FROM pg_proc WHERE oid = '$FLU'::regprocedure" > "$DIR/old_flu.src"

echo "== antes da migração (versão viva)"
"${PSQL[@]}" -o /dev/null -v phase=before -f "$HERE/test.sql"

echo "== migração"
"${PSQL[@]}" --single-transaction -f "$MIG"
eq "conciliador novo (prosrc)" "$(src "$REC")" "$NEW_REC_SRC"
eq "conciliador novo (definição)" "$(def "$REC")" "$NEW_REC_DEF"
eq "descarga nova (prosrc)" "$(src "$FLU")" "$NEW_FLU_SRC"
eq "descarga nova (definição)" "$(def "$FLU")" "$NEW_FLU_DEF"
eq "ws_guard_write intocada" "$(src "$GRD")" $LIVE_GRD_SRC
eq "permissões do conciliador inalteradas" "$(acl "$REC")" "$ACL_REC"
eq "permissões da descarga inalteradas" "$(acl "$FLU")" "$ACL_FLU"
for f in rec flu; do
  case $f in rec) F="$REC";; flu) F="$FLU";; esac
  q "SELECT prosrc FROM pg_proc WHERE oid = '$F'::regprocedure" > "$DIR/new_$f.src"
  REMOVED=$(diff -w "$DIR/old_$f.src" "$DIR/new_$f.src" | grep -c '^<' || true)
  ADDED=$(diff -w "$DIR/old_$f.src" "$DIR/new_$f.src" | grep -c '^>' || true)
  eq "$f: diff sem espaços não remove nenhuma linha (só acrescenta $ADDED)" "$REMOVED" 0
done
echo "  --- diff conceitual (diff -w) do conciliador"; diff -w "$DIR/old_rec.src" "$DIR/new_rec.src" | sed 's/^/  | /' || true
echo "  --- diff conceitual (diff -w) da descarga"; diff -w "$DIR/old_flu.src" "$DIR/new_flu.src" | sed 's/^/  | /' || true

echo "== o UPDATE novo usa os índices únicos (plano genérico, varredura sequencial desligada)"
"${PSQL[@]}" -A -t >"$DIR/plan.out" <<'SQL'
SET enable_seqscan = off;
SET plan_cache_mode = force_generic_plan;
PREPARE u1(text) AS UPDATE public.alert_logs SET message = message WHERE signature = $1;
EXPLAIN (COSTS OFF) EXECUTE u1('x');
PREPARE u2(date, uuid, text, text, text, text, uuid) AS
  UPDATE public.production_realtime_counters AS c SET approved_quantity = c.approved_quantity
   WHERE c.date = $1
     AND COALESCE(c.lot_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($2, '00000000-0000-0000-0000-000000000000'::uuid)
     AND COALESCE(c.load_number, '') = COALESCE($3, '')
     AND COALESCE(c.order_number, '') = COALESCE($4, '')
     AND COALESCE(c.environment_name, '') = COALESCE($5, '')
     AND c.cell_name = $6
     AND COALESCE(c.machine_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($7, '00000000-0000-0000-0000-000000000000'::uuid);
EXPLAIN (COSTS OFF) EXECUTE u2('2026-12-04', NULL, NULL, 'P1', NULL, 'Corte', NULL);
SQL
grep -q 'Index Scan using alert_logs_signature_key' "$DIR/plan.out" && ok "UPDATE de alert_logs usa alert_logs_signature_key" || { cat "$DIR/plan.out"; fail "UPDATE de alert_logs sem índice"; }
grep -q 'Index Scan using uq_production_realtime_counters' "$DIR/plan.out" && ok "UPDATE do contador usa uq_production_realtime_counters" || { cat "$DIR/plan.out"; fail "UPDATE do contador sem índice"; }

echo "== depois da migração (versão nova)"
"${PSQL[@]}" -o /dev/null -v phase=after -f "$HERE/test.sql"

echo "== (c) mesmos valores finais, passada a passada"
NSNAP=$(q "SELECT count(*) FROM t.snap WHERE phase='before'")
[ "$NSNAP" -gt 150 ] && ok "fotografias comparadas: $NSNAP linhas por fase" || fail "poucas fotografias ($NSNAP)"
DIFF=$(q "SELECT count(*) FROM ((SELECT scen,pass,kind,key,data FROM t.snap WHERE phase='before' EXCEPT SELECT scen,pass,kind,key,data FROM t.snap WHERE phase='after')
  UNION ALL (SELECT scen,pass,kind,key,data FROM t.snap WHERE phase='after' EXCEPT SELECT scen,pass,kind,key,data FROM t.snap WHERE phase='before')) d")
[ "$DIFF" = 0 ] || "${PSQL[@]}" -P pager=off -c "SELECT 'so_antes' lado, scen,pass,kind,key,data FROM (SELECT scen,pass,kind,key,data FROM t.snap WHERE phase='before' EXCEPT SELECT scen,pass,kind,key,data FROM t.snap WHERE phase='after') x LIMIT 5"
eq "diferenças entre antes e depois (alert_logs, contadores, posse dos existentes, histórico)" "$DIFF" 0
DIFFR=$(q "SELECT count(*) FROM ((SELECT scen,pass,result FROM t.results WHERE phase='before' EXCEPT SELECT scen,pass,result FROM t.results WHERE phase='after')
  UNION ALL (SELECT scen,pass,result FROM t.results WHERE phase='after' EXCEPT SELECT scen,pass,result FROM t.results WHERE phase='before')) d")
eq "diferenças nos retornos (detected/resolved/normalized e linhas aplicadas)" "$DIFFR" 0
eq "alerta resolvido automaticamente e reaberto vira a 2a ocorrência" \
  "$(q "SELECT (data->>'occurrence_count') FROM t.snap WHERE phase='after' AND scen='alerts_main' AND pass=10 AND key='high_rejections:Corte'")" 2
eq "baixa manual preservada e depois reaberta como nova ocorrência" \
  "$(q "SELECT (data->>'occurrence_count') FROM t.snap WHERE phase='after' AND scen='alerts_main' AND pass=10 AND key='blocked_lot:L2'")" 2
eq "alerta de outra origem mantém a origem" \
  "$(q "SELECT data->>'source' FROM t.snap WHERE phase='after' AND scen='alerts_main' AND pass=10 AND key='oee:Corte'")" oee
eq "cela legada normalizada no catálogo" \
  "$(q "SELECT data->>'cell' FROM t.snap WHERE phase='after' AND scen='alerts_main' AND pass=10 AND key='stuck_pieces_group:Borda:7'")" Coladeira
eq "assinatura repetida no mesmo lote fica com a última leitura" \
  "$(q "SELECT data->>'message' FROM t.snap WHERE phase='after' AND scen='alerts_main' AND pass=10 AND key='collection_error:X'")" "Erro de coleta (2a leitura)"
eq "alerta de outro setor: conciliação negada igual antes e depois (SQLSTATE)" \
  "$(q "SELECT result->>'sqlstate' FROM t.results WHERE phase='after' AND scen='alerts_denied'")" 42501
eq "alerta de outro setor: mesma mensagem" \
  "$(q "SELECT result->>'message' FROM t.results WHERE phase='after' AND scen='alerts_denied'")" WORKSPACE_WRITE_DENIED
eq "alerta de outro setor: linha intacta" \
  "$(q "SELECT data->>'message' FROM t.snap WHERE phase='after' AND scen='alerts_denied' AND pass=2 AND key='late_lot:OUTRO'")" "alerta do setor 2"
eq "contador existente soma deltas e mantém o valor antigo quando o novo é nulo" \
  "$(q "SELECT concat_ws('/', data->>'approved', data->>'customer_name', data->>'lot_code') FROM t.snap WHERE phase='after' AND scen='counters_main' AND pass=6 AND key LIKE '2026-12-04|11111111-%|C1|P1|Cozinha|Corte|%'")" "9/Cliente B/L1b"

metric() { q "SELECT v FROM t.metrics WHERE phase='$1' AND scen='$2' AND k='$3'"; }
echo "== (a) antes: N conciliações do mesmo alerta = N posses"
eq "alerta único, 10 conciliações: linhas em alert_logs" "$(metric before alerts_single alert_rows)" 1
eq "alerta único, 10 conciliações: posses em ws_ownership (antes)" "$(metric before alerts_single ownership_alert_logs)" 10
eq "alerta único: posses órfãs (antes)" "$(metric before alerts_single orphans_alert_logs)" 9
echo "== (b) depois: 1 posse"
eq "alerta único, 10 conciliações: posses (depois)" "$(metric after alerts_single ownership_alert_logs)" 1
eq "alerta único: posses órfãs (depois)" "$(metric after alerts_single orphans_alert_logs)" 0
eq "rajada 30 x 50 alertas: posses (antes)" "$(metric before alerts_burst ownership_alert_logs)" 1500
eq "rajada 30 x 50 alertas: posses (depois)" "$(metric after alerts_burst ownership_alert_logs)" 50
eq "rajada: órfãs (antes)" "$(metric before alerts_burst orphans_alert_logs)" 1450
eq "rajada: órfãs (depois)" "$(metric after alerts_burst orphans_alert_logs)" 0
eq "descarga 20 chaves x 15 passadas: órfãs (antes)" "$(metric before counters_burst orphans_counters)" 280
eq "descarga 20 chaves x 15 passadas: órfãs (depois)" "$(metric after counters_burst orphans_counters)" 0
eq "descarga 20 chaves x 15 passadas: posses (depois = uma por contador)" "$(metric after counters_burst ownership_counters)" 20
BO=$(metric before counters_main orphans_counters); AO=$(metric after counters_main orphans_counters)
echo "  descarga do roteiro principal: órfãs antes=$BO depois=$AO (as que restam são de linhas que a própria função apaga ao zerar)"
lt "descarga do roteiro principal: menos órfãs depois" "$AO" "$BO"
eq "alertas do roteiro principal: órfãs depois" "$(metric after alerts_main orphans_alert_logs)" 0
echo "== execuções do gatilho de posse (ws_guard_write): 2 por alerta já existente antes (tentativa de INSERT + UPDATE), 1 depois"
eq "rajada de alertas: execuções de ws_guard_write antes (29 passadas x 50 alertas x 2)" "$(metric before alerts_burst guard_calls)" 2900
eq "rajada de alertas: execuções de ws_guard_write depois (29 x 50 x 1)" "$(metric after alerts_burst guard_calls)" 1450
eq "rajada de alertas: INSERT em ws_ownership por execução do gatilho (antes)" "$(metric before alerts_burst ownership_stmt_trigger_calls)" 2900
eq "rajada de alertas: INSERT em ws_ownership por execução do gatilho (depois)" "$(metric after alerts_burst ownership_stmt_trigger_calls)" 1450
eq "rajada da descarga: execuções de ws_guard_write antes (14 passadas x 20 contadores x 2)" "$(metric before counters_burst guard_calls)" 560
eq "rajada da descarga: execuções de ws_guard_write depois (14 x 20 x 1)" "$(metric after counters_burst guard_calls)" 280
lt "WAL da rajada de alertas (bytes)" "$(metric after alerts_burst wal_bytes)" "$(metric before alerts_burst wal_bytes)"
lt "WAL da rajada da descarga (bytes)" "$(metric after counters_burst wal_bytes)" "$(metric before counters_burst wal_bytes)"

echo "== medidas locais (antes -> depois)"
"${PSQL[@]}" -P pager=off -c "
SELECT m.scen, m.k, m.v AS antes, a.v AS depois,
       CASE WHEN m.v > 0 THEN round(100 * (m.v - a.v) / m.v, 1) END AS economia_pct
  FROM t.metrics m JOIN t.metrics a ON a.scen = m.scen AND a.k = m.k AND a.phase = 'after'
 WHERE m.phase = 'before' AND m.k IN ('ownership_alert_logs','orphans_alert_logs','ownership_counters','orphans_counters','guard_calls','ownership_stmt_trigger_calls','wal_bytes')
   AND (m.v <> 0 OR a.v <> 0)
 ORDER BY m.scen, m.k"

echo "== (d) corrida: outra sessão grava a mesma chave nova ao mesmo tempo (ON CONFLICT cobre)"
"${PSQL[@]}" -c "SELECT t.reset()" >/dev/null
( "${PSQL[@]}" -o /dev/null <<'SQL'
SELECT t.ctx(true, 'aaaaaaaa-0000-0000-0000-0000000000a1');
BEGIN;
INSERT INTO public.alert_logs (signature, cell, message, source) VALUES ('late_lot:RACE', 'Corte', 'gravada pela outra sessao', 'mes_diagnostic');
SELECT pg_sleep(2);
COMMIT;
SQL
) &
HOLDER=$!; sleep 0.7
T0=$(date +%s%N)
RES=$("${PSQL[@]}" -A -t <<'SQL'
SELECT t.ctx(true, 'aaaaaaaa-0000-0000-0000-0000000000a1') \gset
SELECT private.reconcile_mes_alerts_config_core_v1('[{"signature":"late_lot:RACE","cell":"Corte","message":"conciliador","severity":"critical","metadata":{"type":"late_lot"}}]'::jsonb, ARRAY['late_lot:RACE'])->>'detected_count';
SQL
)
MS=$(( ($(date +%s%N) - T0) / 1000000 )); wait $HOLDER
eq "conciliador concorrente terminou sem erro (detectados)" "$RES" 1
[ "$MS" -ge 1000 ] && ok "esperou a outra sessão pelo ON CONFLICT (${MS} ms)" || fail "não passou pelo ON CONFLICT (${MS} ms)"
eq "uma única linha para a assinatura" "$(q "SELECT count(*) FROM public.alert_logs WHERE signature='late_lot:RACE'")" 1
eq "a conciliação ficou por cima (UPDATE do ON CONFLICT)" "$(q "SELECT message || '/' || severity FROM public.alert_logs WHERE signature='late_lot:RACE'")" "conciliador/critical"

"${PSQL[@]}" -c "SELECT t.reset()" >/dev/null
( "${PSQL[@]}" -o /dev/null <<'SQL'
SELECT t.ctx(false, NULL);
BEGIN;
INSERT INTO public.production_realtime_counters (date, order_number, cell_name, approved_quantity, planned_quantity) VALUES ('2026-12-06', 'PRACE', 'Corte', 5, 5);
SELECT pg_sleep(2);
COMMIT;
SQL
) &
HOLDER=$!; sleep 0.7
T0=$(date +%s%N)
"${PSQL[@]}" -A -t -o /dev/null <<'SQL'
SELECT t.d('{"date":"2026-12-06","order_number":"PRACE","cell_name":"Corte","approved_delta":2,"planned_delta":1}'::jsonb);
SELECT private.flush_production_realtime_counter_deltas_v1(5000);
SQL
MS=$(( ($(date +%s%N) - T0) / 1000000 )); wait $HOLDER
[ "$MS" -ge 1000 ] && ok "descarga esperou a outra sessão pelo ON CONFLICT (${MS} ms)" || fail "descarga não passou pelo ON CONFLICT (${MS} ms)"
eq "contador da corrida: uma linha, soma de gravação concorrente e delta" "$(q "SELECT count(*) || '/' || max(approved_quantity) || '/' || max(planned_quantity) FROM public.production_realtime_counters WHERE order_number='PRACE'")" "1/7/6"

echo "== (f) reaplicar e definição divergente"
cp /dev/null "$DIR/reapply.out"
"${PSQL[@]}" --single-transaction -f "$MIG" >"$DIR/reapply.out" 2>&1 && fail "reaplicar deveria falhar" || true
grep -q 'ALERTS_COUNTERS_UPDATE_FIRST_ALREADY_APPLIED' "$DIR/reapply.out" && ok "reaplicar falha limpo na guarda: $(grep -m1 -o 'ALREADY_APPLIED: .*' "$DIR/reapply.out")" || { cat "$DIR/reapply.out"; fail "mensagem de reaplicação ausente"; }
eq "reaplicar não alterou o conciliador" "$(src "$REC")" "$NEW_REC_SRC"
drift() { # $1 = regprocedure, $2 = arquivo que deve falhar, $3 = mensagem esperada
  "${PSQL[@]}" -X -v ON_ERROR_STOP=0 >"$DIR/drift.out" 2>&1 <<SQL || true
BEGIN;
DO \$d\$ DECLARE o oid := '$1'::regprocedure; BEGIN
  EXECUTE replace(pg_get_functiondef(o), E'\nBEGIN', E'\nBEGIN\n  -- divergencia'); END \$d\$;
\\i $2
ROLLBACK;
SQL
  grep -q "$3" "$DIR/drift.out" && ok "definição divergente aborta com $3" || { cat "$DIR/drift.out"; fail "esperava $3"; }
}
echo "== (e) reversão"
"${PSQL[@]}" --single-transaction -f "$RB"
eq "conciliador restaurado (prosrc vivo)" "$(src "$REC")" $LIVE_REC_SRC
eq "conciliador restaurado (md5 informado pelo revisor)" "$(def "$REC")" $LIVE_REC_DEF
eq "descarga restaurada (prosrc vivo)" "$(src "$FLU")" $LIVE_FLU_SRC
eq "descarga restaurada (definição viva)" "$(def "$FLU")" $LIVE_FLU_DEF
eq "ws_guard_write intocada pela reversão" "$(src "$GRD")" $LIVE_GRD_SRC
eq "permissões do conciliador após reversão" "$(acl "$REC")" "$ACL_REC"
eq "permissões da descarga após reversão" "$(acl "$FLU")" "$ACL_FLU"
"${PSQL[@]}" --single-transaction -f "$RB"
eq "reversão repetida é inofensiva (conciliador)" "$(def "$REC")" $LIVE_REC_DEF
"${PSQL[@]}" -o /dev/null -v phase=rolled_back -f "$HERE/test.sql"
DIFFB=$(q "SELECT count(*) FROM ((SELECT scen,pass,kind,key,data FROM t.snap WHERE phase='before' EXCEPT SELECT scen,pass,kind,key,data FROM t.snap WHERE phase='rolled_back')
  UNION ALL (SELECT scen,pass,kind,key,data FROM t.snap WHERE phase='rolled_back' EXCEPT SELECT scen,pass,kind,key,data FROM t.snap WHERE phase='before')) d")
eq "após a reversão o roteiro volta a dar exatamente o resultado de antes" "$DIFFB" 0
eq "após a reversão o comportamento antigo volta (10 posses para 1 alerta)" "$(metric rolled_back alerts_single ownership_alert_logs)" 10

echo "== (f) guardas sobre definições divergentes (tudo dentro de transação desfeita)"
drift "$REC" "$MIG" ALERTS_COUNTERS_UPDATE_FIRST_BASELINE_CHANGED
drift "$FLU" "$MIG" ALERTS_COUNTERS_UPDATE_FIRST_BASELINE_CHANGED
drift 'public.handle_alert_logs_before()' "$MIG" ALERTS_COUNTERS_UPDATE_FIRST_PREMISE_CHANGED
drift "$GRD" "$MIG" ALERTS_COUNTERS_UPDATE_FIRST_PREMISE_CHANGED
eq "nada foi alterado pelas tentativas (conciliador)" "$(def "$REC")" $LIVE_REC_DEF
eq "nada foi alterado pelas tentativas (descarga)" "$(def "$FLU")" $LIVE_FLU_DEF

echo "== reaplicar depois da reversão e reverter de novo"
"${PSQL[@]}" --single-transaction -f "$MIG"
eq "migração reaplicada depois da reversão (conciliador)" "$(def "$REC")" "$NEW_REC_DEF"
eq "migração reaplicada depois da reversão (descarga)" "$(def "$FLU")" "$NEW_FLU_DEF"
drift "$REC" "$RB" ALERTS_COUNTERS_UPDATE_FIRST_ROLLBACK_DRIFT
eq "reversão recusada não alterou a descarga" "$(def "$FLU")" "$NEW_FLU_DEF"
"${PSQL[@]}" --single-transaction -f "$RB"
eq "estado final igual ao de produção de antes" "$(def "$REC")/$(def "$FLU")" "$LIVE_REC_DEF/$LIVE_FLU_DEF"
echo "TUDO OK"
