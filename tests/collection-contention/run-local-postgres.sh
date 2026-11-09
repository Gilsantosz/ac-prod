#!/usr/bin/env bash
# Valida, num PostgreSQL local descartável (nenhum banco remoto), a migração
# 20261109040000: revisões e contadores sem espera entre transações, com o
# mesmo resultado final da versão anterior e reversão sem perda.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
MIG="$ROOT/supabase/migrations/20261109040000_collection_contention_free_counters_v1.sql"
RB="$ROOT/supabase/rollbacks/20261109040000_collection_contention_free_counters_v1.sql"
BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
AS=(); [ "$(id -u)" = 0 ] && AS=(runuser -u postgres --)
DIR=$(mktemp -d /tmp/leoflow-contention-XXXX); chmod 777 "$DIR"
stop() { "${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap stop EXIT
"${AS[@]}" "$BIN/initdb" -D "$DIR/data" -A trust -U fixture >/dev/null
"${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -o "-k $DIR -c listen_addresses='' -p 55472" -l "$DIR/log" -w start >/dev/null
"$BIN/psql" -X -q -h "$DIR" -p 55472 -U fixture -d postgres -c "ALTER DATABASE postgres SET fixture.sector='cccccccc-0000-0000-0000-000000000003'"
PSQL=("$BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$DIR" -p 55472 -U fixture -d postgres)
q() { "${PSQL[@]}" -A -t -c "$1"; }
ok() { echo "  ✓ $1"; }
fail() { echo "  ✗ $1"; exit 1; }

X="'aaaaaaaa-0000-0000-0000-000000000001'::uuid"
ADJ="SELECT public.adjust_production_realtime_counter(date, lot_id, lot_code, load_number, order_number, customer_name, environment_name, cell_name, machine_id, machine_name, NULL, NULL, planned_delta, approved_delta, rejected_delta, blocked_delta, pending_delta) FROM public.adjust_input"
KEY="SELECT public.adjust_production_realtime_counter(date '2026-11-09', NULL, 'L', NULL, 'P-1', 'C', NULL, 'Corte', NULL, 'M', NULL, NULL, 0, 1, 0, 0, 0)"
COLS="date, lot_id, lot_code, coalesce(load_number,'') ln, coalesce(order_number,'') o, customer_name, coalesce(environment_name,'') e, cell_name, machine_id, machine_name, metric_unit, metric_unit_label, planned_quantity, approved_quantity, rejected_quantity, blocked_quantity, pending_quantity"

"${PSQL[@]}" -f "$ROOT/tests/collection-contention/schema.sql"
# Versão anterior = definições restauradas pela reversão.
awk '/^CREATE OR REPLACE FUNCTION private.bump_consultation_revision_v2/{on=1} /^DROP FUNCTION/{on=0} on' "$RB" | "${PSQL[@]}"

echo "--- versão anterior"
"${PSQL[@]}" -c "$ADJ" >/dev/null
q "CREATE TABLE public.old_counters AS SELECT $COLS FROM public.production_realtime_counters"
for _ in 1 2 3; do q "SELECT private.bump_consultation_revision_v2('general_lot', $X)" >/dev/null; done
OLD_REV=$(q "SELECT (public.get_order_consultation_revision_v2('general_lot', $X))->>'revision'")
echo "  revisão antes da migração: $OLD_REV"

# Concorrência na versão anterior: a segunda transação espera e estoura o lock_timeout.
contend() {
  ( "${PSQL[@]}" -c "BEGIN; SELECT private.bump_consultation_revision_v2('general_lot', $X); $KEY; SELECT pg_sleep(2); COMMIT;" >/dev/null ) &
  local holder=$!; sleep 0.4
  local t0; t0=$(date +%s%N)
  local out; out=$("${PSQL[@]}" -A -t -c "SET lock_timeout='500ms'; BEGIN; SELECT private.bump_consultation_revision_v2('general_lot', $X); $KEY; COMMIT;" 2>&1 || true)
  local ms=$(( ($(date +%s%N) - t0) / 1000000 ))
  wait $holder
  echo "$ms|$out"
}
R=$(contend)
case "$R" in *"lock timeout"*) ok "anterior: segunda leitura do mesmo lote geral esperou e estourou o lock_timeout (${R%%|*} ms)";; *) fail "anterior deveria bloquear: $R";; esac
q "TRUNCATE public.production_realtime_counters"
BEFORE=$(q "SELECT (public.get_order_consultation_revision_v2('general_lot', $X))->>'revision'")

echo "--- migração"
"${PSQL[@]}" -f "$MIG"
AFTER=$(q "SELECT (public.get_order_consultation_revision_v2('general_lot', $X))->>'revision'")
[ "$BEFORE" = "$AFTER" ] && ok "revisão preservada na troca ($AFTER)" || fail "revisão mudou: $BEFORE -> $AFTER"

R=$(contend)
MS=${R%%|*}
case "$R" in *ERROR*|*"lock timeout"*) fail "nova versão não deveria esperar: $R";; esac
[ "$MS" -lt 300 ] && ok "nova: a segunda leitura não espera a primeira (${MS} ms)" || fail "esperou ${MS} ms"
q "SELECT private.flush_production_realtime_counter_deltas_v1()" >/dev/null
[ "$(q "SELECT approved_quantity FROM public.production_realtime_counters WHERE order_number='P-1' AND cell_name='Corte' AND lot_id IS NULL AND machine_id IS NULL")" = 2 ] \
  && ok "as duas leituras concorrentes foram somadas no contador" || fail "contador concorrente incorreto"
q "TRUNCATE public.production_realtime_counters"

"${PSQL[@]}" -c "$ADJ" >/dev/null
[ "$(q "SELECT count(*) FROM public.production_realtime_counters")" = 0 ] && ok "ajustes viram deltas (nenhuma linha travada na transação)" || fail "upsert síncrono ainda ativo"
while [ "$(q "SELECT private.flush_production_realtime_counter_deltas_v1(700)")" != 0 ]; do :; done
DIFF=$(q "SELECT count(*) FROM ((SELECT * FROM public.old_counters EXCEPT ALL SELECT $COLS FROM public.production_realtime_counters) UNION ALL (SELECT $COLS FROM public.production_realtime_counters EXCEPT ALL SELECT * FROM public.old_counters)) d")
ROWS=$(q "SELECT count(*) FROM public.old_counters")
[ "$DIFF" = 0 ] || "${PSQL[@]}" -P pager=off -c "(SELECT 'old' s,* FROM public.old_counters EXCEPT ALL SELECT 'old',$COLS FROM public.production_realtime_counters) UNION ALL (SELECT 'new',$COLS FROM public.production_realtime_counters EXCEPT ALL SELECT 'new',* FROM public.old_counters) ORDER BY 3,4,5,10,2 LIMIT 6"
[ "$DIFF" = 0 ] && ok "contadores idênticos à versão anterior ($ROWS linhas, 3000 ajustes, aplicados em lotes de 700)" || fail "$DIFF diferenças nos contadores"

V0=$(q "SELECT private.consultation_revision_value_v2('general_lot', $X)")
q "BEGIN; SELECT private.bump_consultation_revision_v2('general_lot', $X); SELECT private.bump_consultation_revision_v2('general_lot', $X); COMMIT;" >/dev/null
q "SELECT private.bump_consultation_revision_v2('general_lot', $X)" >/dev/null
V1=$(q "SELECT private.consultation_revision_value_v2('general_lot', $X)")
[ $((V1 - V0)) = 2 ] && ok "uma revisão por transação (2 transações = +2)" || fail "incremento $V0 -> $V1"
q "SELECT private.compact_consultation_revisions_v2()" >/dev/null
V2=$(q "SELECT private.consultation_revision_value_v2('general_lot', $X)")
[ "$V1" = "$V2" ] && [ "$(q "SELECT count(*) FROM private.consultation_revision_deltas_v2")" = 0 ] && ok "compactação mantém a revisão e esvazia as marcas" || fail "compactação alterou $V1 -> $V2"

q "SELECT public.adjust_production_realtime_counter(date '2026-11-10', 'ffffffff-0000-0000-0000-000000000009', 'X', NULL, 'P', 'C', NULL, 'Corte', NULL, NULL, NULL, NULL, 0, 5, 0, 0, 0)" >/dev/null
q "SELECT private.flush_production_realtime_counter_deltas_v1()" >/dev/null
[ "$(q "SELECT count(*) FROM public.production_realtime_counters WHERE lot_id='ffffffff-0000-0000-0000-000000000009'")" = 0 ] && ok "lote excluído antes da aplicação não é recriado" || fail "lote excluído recriado"

q "SET fixture.sector='bbbbbbbb-0000-0000-0000-000000000002'; SELECT public.adjust_production_realtime_counter(date '2026-11-10', NULL, NULL, NULL, 'P-S', NULL, NULL, 'Embalagem', NULL, NULL, NULL, NULL, 0, 1, 0, 0, 0)" >/dev/null
q "SELECT private.flush_production_realtime_counter_deltas_v1()" >/dev/null
[ "$(q "SELECT o.sector_id FROM public.production_realtime_counters c JOIN private.ws_ownership o ON o.resource_id=c.id::text WHERE c.order_number='P-S'")" = "bbbbbbbb-0000-0000-0000-000000000002" ] \
  && ok "linha nova herda o setor da requisição original" || fail "setor não registrado"

q "SELECT public.adjust_production_realtime_counter(date '2026-11-10', NULL, NULL, NULL, 'P-Z', NULL, NULL, 'Corte', NULL, NULL, NULL, NULL, 0, 1, 0, 0, 0)" >/dev/null
q "SELECT public.adjust_production_realtime_counter(date '2026-11-10', NULL, NULL, NULL, 'P-Z', NULL, NULL, 'Corte', NULL, NULL, NULL, NULL, 0, -1, 0, 0, 0)" >/dev/null
q "SELECT private.flush_production_realtime_counter_deltas_v1()" >/dev/null
[ "$(q "SELECT count(*) FROM public.production_realtime_counters WHERE order_number='P-Z'")" = 0 ] && ok "ajustes que se anulam não deixam linha zerada" || fail "linha zerada criada"

[ "$(q "SELECT string_agg(jobname||'='||schedule, ',' ORDER BY jobname) FROM cron.job")" = "compact_consultation_revisions_v2=30 seconds,flush_production_realtime_counter_deltas_v1=2 seconds" ] && ok "agendas de 2 s e 30 s criadas" || fail "agendas"
[ "$(q "SELECT rollout_scope->>'max_workers' FROM private.collection_pipeline_flags WHERE flag_name='collection_pipeline_v3_projection'")" = 2 ] && ok "projeção limitada a 2 workers" || fail "workers"
"${PSQL[@]}" -f "$MIG" && ok "migração reaplicável sem erro"

echo "--- reversão"
q "SELECT private.bump_consultation_revision_v2('general_lot', $X)" >/dev/null
q "SELECT public.adjust_production_realtime_counter(date '2026-11-10', NULL, NULL, NULL, 'P-R', NULL, NULL, 'Corte', NULL, NULL, NULL, NULL, 0, 3, 0, 0, 0)" >/dev/null
V3=$(q "SELECT (public.get_order_consultation_revision_v2('general_lot', $X))->>'revision'")
"${PSQL[@]}" -f "$RB" >/dev/null
V4=$(q "SELECT (public.get_order_consultation_revision_v2('general_lot', $X))->>'revision'")
[ "$V3" = "$V4" ] && ok "reversão preserva a revisão ($V4)" || fail "reversão alterou $V3 -> $V4"
[ "$(q "SELECT approved_quantity FROM public.production_realtime_counters WHERE order_number='P-R'")" = 3 ] && ok "reversão aplica os deltas pendentes" || fail "delta pendente perdido"
[ "$(q "SELECT count(*) FROM cron.job")" = 0 ] && [ -z "$(q "SELECT to_regclass('private.production_realtime_counter_deltas_v1')")" ] && ok "reversão remove agendas e tabelas" || fail "reversão incompleta"
R=$(contend)
case "$R" in *"lock timeout"*) ok "após reverter, comportamento anterior restaurado";; *) fail "reversão não restaurou: $R";; esac
echo "OK"
