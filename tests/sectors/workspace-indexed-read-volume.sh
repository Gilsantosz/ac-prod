#!/usr/bin/env bash
# Mede a migração 20261114230000 com volume de produção (14/11) num PostgreSQL 17
# temporário só com socket local: 62.385 itens de lote, 15.393 reposições e
# 1,2 milhão de posses. Lê como "authenticated" (administrador com setor
# escolhido, e operador com um setor) antes e depois, comparando tempo e resultado.
set -euo pipefail
cd "$(dirname "$0")/../.."
PG_BIN="${PG_BIN:-$(dirname "$(command -v pg_ctl-17 || command -v pg_ctl)")}"
work="$(mktemp -d)"; data="$work/data"; sock="$work"
trap '"$PG_BIN/pg_ctl" -D "$data" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
LC_ALL=C "$PG_BIN/initdb" -D "$data" -U postgres -A trust >/dev/null
LC_ALL=C "$PG_BIN/pg_ctl" -D "$data" -o "-k $sock -c listen_addresses='' -c lc_messages=C -c shared_buffers=256MB" -l "$work/log" -w start >/dev/null
sql() { "$PG_BIN/psql" -h "$sock" -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 "$@"; }

# Esquema e funções: os mesmos do teste de equivalência (corpos de produção).
node -e '
const fs=require("fs");const s=fs.readFileSync("tests/sectors/workspace-indexed-read-lot-items-replacements.test.mjs","utf8");
const a=s.indexOf("await db.exec(`\nCREATE ROLE")+"await db.exec(`".length;const b=s.indexOf("`);",a);
process.stdout.write(s.slice(a,b).replace(/\$\{(\w+)\}/g,(m,k)=>({ADMIN:"00000000-0000-4000-8000-000000000010",U1:"00000000-0000-4000-8000-000000000011",U12:"00000000-0000-4000-8000-000000000012",INACTIVE:"00000000-0000-4000-8000-000000000013",S1:"00000000-0000-4000-8000-000000000001",S2:"00000000-0000-4000-8000-000000000002"})[k]));
' > "$work/schema.sql"
sql -f "$work/schema.sql"
sql <<'SQL'
CREATE TABLE public.production_lot_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lot_id uuid, infer_sector uuid, payload text);
CREATE INDEX ON public.production_lot_items(lot_id);
CREATE TABLE public.replacement_orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text, infer_sector uuid, payload text);
CREATE INDEX ON public.replacement_orders(status);
INSERT INTO public.production_lot_items(lot_id, payload) SELECT md5((g % 760)::text)::uuid, repeat('x', 250) FROM generate_series(1, 62385) g;
INSERT INTO public.replacement_orders(status, payload) SELECT CASE WHEN g % 5 = 0 THEN 'requested' ELSE 'completed' END, repeat('x', 400) FROM generate_series(1, 15393) g;
INSERT INTO private.ws_ownership SELECT 'production_lot_items', id::text, '00000000-0000-4000-8000-000000000001' FROM public.production_lot_items;
INSERT INTO private.ws_ownership SELECT 'replacement_orders', id::text, '00000000-0000-4000-8000-000000000001' FROM public.replacement_orders;
INSERT INTO private.ws_ownership SELECT r, gen_random_uuid()::text, '00000000-0000-4000-8000-000000000001'
FROM (VALUES ('production_pieces', 76617), ('production_entries', 4000), ('pcp_import_rows', 62400), ('external_packaging_decisions', 388000),
  ('external_packaging_evidence', 401000), ('production_tags', 62400), ('system_audit_logs', 66000), ('production_events', 66700)) v(r, n), generate_series(1, n);
SQL
for t in production_entries production_pieces production_stage_readings production_collection_events production_lots alert_logs; do
  sql -c "CREATE TABLE public.$t(id uuid PRIMARY KEY, infer_sector uuid)"
done
sql <<'SQL'
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['production_entries','production_pieces','production_stage_readings','production_collection_events','production_lots','alert_logs','production_lot_items','replacement_orders'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  EXECUTE format('CREATE POLICY fixture_read ON public.%I FOR SELECT TO authenticated USING (true)', t);
  EXECUTE format('GRANT SELECT ON public.%I TO authenticated, service_role', t);
 END LOOP; END $$;
VACUUM ANALYZE;
SQL
# Estado de produção (views das seis tabelas, políticas com ws_matches_in_sector).
sed -e '/^DO \$current\$/,/^END \$current\$;/d' -e '/^DO \$proof\$/,/^END \$proof\$;/d' -e '/^DO \$state\$/,/^END \$state\$;/d' \
  -e 's/^ALTER POLICY workspace_selected_read ON public.production_lot_items USING (/CREATE POLICY workspace_selected_read ON public.production_lot_items AS RESTRICTIVE FOR SELECT TO authenticated USING (/' \
  -e 's/^ALTER POLICY workspace_selected_read ON public.replacement_orders USING (/CREATE POLICY workspace_selected_read ON public.replacement_orders AS RESTRICTIVE FOR SELECT TO authenticated USING (/' \
  supabase/rollbacks/20261114230000_workspace_indexed_read_lot_items_replacements_v1.sql > "$work/before.sql"
sql -f "$work/before.sql"
sql -c "GRANT SELECT ON private.ws_authorized_ownership_v2, private.ws_authorized_unowned_v2 TO authenticated, service_role; REVOKE ALL ON private.ws_authorized_ownership_v2, private.ws_authorized_unowned_v2 FROM PUBLIC;"

lot="$(sql -At -c "SELECT md5('7')::uuid")"
q_items="SELECT count(*), md5(string_agg(id::text, ',' ORDER BY id)) FROM public.production_lot_items WHERE lot_id = '$lot'"
q_all_items="SELECT count(*) FROM public.production_lot_items"
q_repl="SELECT count(*), md5(string_agg(id::text, ',' ORDER BY id)) FROM public.replacement_orders WHERE status = 'requested'"
run() { # ator setor consulta -> "ms resultado"
  local out
  out="$(sql -At -c "SET test.role='authenticated'; SET test.actor='$1'; SET test.selected='$2'; SET ROLE authenticated; EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY ON) $3" | grep 'Execution Time' | grep -o '[0-9.]*')"
  echo "$out $(sql -At -c "SET test.role='authenticated'; SET test.actor='$1'; SET test.selected='$2'; SET ROLE authenticated; $3" | md5)"
}
admin=00000000-0000-4000-8000-000000000010; op=00000000-0000-4000-8000-000000000011; s1=00000000-0000-4000-8000-000000000001
cases="admin_setor|$admin|$s1|items
admin_setor|$admin|$s1|all_items
admin_setor|$admin|$s1|repl
operador_setor|$op|$s1|items
operador_setor|$op|$s1|repl"
q() { case "$1" in items) echo "$q_items";; all_items) echo "$q_all_items";; repl) echo "$q_repl";; esac; }
: > "$work/before.txt"
while IFS='|' read -r name actor sector query; do run "$actor" "$sector" "$(q "$query")" >/dev/null; echo "$name $query $(run "$actor" "$sector" "$(q "$query")")" >> "$work/before.txt"; done <<<"$cases"
sql -f supabase/migrations/20261114230000_workspace_indexed_read_lot_items_replacements_v1.sql
sql -c ANALYZE
status=PASS
printf '%-15s %-10s %10s %10s\n' perfil consulta ms_antes ms_depois
while IFS='|' read -r name actor sector query; do
  read -r _ _ t1 r1 <<<"$(grep "^$name $query " "$work/before.txt")"
  run "$actor" "$sector" "$(q "$query")" >/dev/null
  read -r t2 r2 <<<"$(run "$actor" "$sector" "$(q "$query")")"
  printf '%-15s %-10s %10s %10s\n' "$name" "$query" "$t1" "$t2"
  [[ "$r1" == "$r2" ]] || { echo "FAIL: resultado mudou em $name/$query"; status=FAIL; }
done <<<"$cases"
echo "WORKSPACE_INDEXED_READ_VOLUME_$status"
[[ "$status" == PASS ]]
