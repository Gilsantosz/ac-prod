#!/usr/bin/env bash
# Valida o gatilho enrich_production_entry_metric em um PostgreSQL local descartável
# (nenhum banco remoto): mesma entrada nas versões antiga e nova, resultado idêntico.
# Uso: tests/collection-entry-metric/run-local-postgres.sh [itens] [entradas]
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
ITEMS=${1:-49000}; ENTRIES=${2:-400}
BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
AS=(); [ "$(id -u)" = 0 ] && AS=(runuser -u postgres --)
DIR=$(mktemp -d /tmp/leoflow-entry-metric-XXXX); chmod 777 "$DIR"
stop() { "${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap stop EXIT
"${AS[@]}" "$BIN/initdb" -D "$DIR/data" -A trust -U fixture >/dev/null
"${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -o "-k $DIR -c listen_addresses='' -p 55471" -l "$DIR/log" -w start >/dev/null
PSQL=("$BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$DIR" -p 55471 -U fixture -d postgres)
{
  cat "$ROOT/tests/collection-entry-metric/schema.sql"
  sed "s/:items/$ITEMS/g" "$ROOT/tests/collection-entry-metric/seed.sql"
  sed -e 's/public\.enrich_production_entry_metric()/public.enrich_production_entry_metric_old()/' "$ROOT/supabase/rollbacks/20261109020000_collection_entry_metric_lookup_v1.sql"
  cat "$ROOT/supabase/migrations/20261109020000_collection_entry_metric_lookup_v1.sql"
  sed "s/__ENTRIES__/$ENTRIES/g" "$ROOT/tests/collection-entry-metric/compare.sql"
  echo "\\echo '--- tempos (ms)'"
  echo "SELECT label, round(ms) AS ms, round(ms / $ENTRIES, 2) AS ms_por_linha FROM public.timings ORDER BY label;"
  echo "\\echo '--- resultado da versão nova por unidade'"
  echo "SELECT metric_unit, count(*) AS linhas, sum(realized_quantity) AS realizado, sum(edge_meters) AS metros, sum(sheet_count) AS chapas FROM public.entries_new GROUP BY 1 ORDER BY 1;"
  echo "SELECT count(*) AS bordas_com_desenho_analisado FROM public.entries_new e JOIN public.production_stage_readings r ON r.client_event_id = e.client_event_id JOIN public.production_pieces p ON p.legacy_production_lot_item_id = r.item_id JOIN public.pcp_import_rows ir ON ir.batch_id = p.pcp_import_batch_id AND ir.barcode_normalized = p.traceability_code JOIN public.pcp_piece_images i ON i.batch_id = ir.batch_id AND i.file_key = upper(btrim(regexp_replace(replace(coalesce(ir.raw_cells->>23, ir.normalized_payload->'raw_cells'->>23, ''), chr(92), '/'), '^.*/', ''))) WHERE e.metric_unit = 'meters' AND i.diagram_analysis->>'status' IN ('detected','reviewed');"
  echo "SELECT count(*) FILTER (WHERE e.order_item_id IS NOT NULL) AS com_item_do_pedido, count(*) FILTER (WHERE e.client_event_id LIKE 'inexistente%') AS leitura_inexistente, count(*) FILTER (WHERE r.id IS NOT NULL AND h.resource_id IS NOT NULL) AS leitura_fora_do_setor FROM public.entries_new e LEFT JOIN public.production_stage_readings r ON r.client_event_id = e.client_event_id LEFT JOIN private.hidden_rows h ON h.resource_id = r.id;"
  echo "SELECT count(*) AS itens_resolvidos_por_leitura FROM public.entries_new e JOIN public.production_stage_readings r ON r.client_event_id = e.client_event_id;"
} | "${PSQL[@]}" -P pager=off
DIFF=$("${PSQL[@]}" -A -t -c "SELECT count(*) FROM public.entry_diff")
echo "--- diferenças entre antiga e nova: $DIFF"
[ "$DIFF" = 0 ] || { "${PSQL[@]}" -P pager=off -c "SELECT * FROM public.entry_diff ORDER BY id, side LIMIT 20"; exit 1; }
