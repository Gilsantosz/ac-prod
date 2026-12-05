#!/usr/bin/env bash
# Regressão local da migração 20261114210000: sobe um PostgreSQL 17 temporário
# (só socket local), cria o volume de produção de 14/11 com dados sintéticos,
# e compara planos e resultados das duas consultas reais antes e depois dos
# índices, além de reaplicação e reversão. Nada fora do diretório temporário.
set -euo pipefail
cd "$(dirname "$0")/../.."
PG_BIN="${PG_BIN:-$(dirname "$(command -v pg_ctl-17 || command -v pg_ctl)")}"
work="$(mktemp -d)"; data="$work/data"; sock="$work"
trap '"$PG_BIN/pg_ctl" -D "$data" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
LC_ALL=C "$PG_BIN/initdb" -D "$data" -U postgres -A trust >/dev/null
LC_ALL=C "$PG_BIN/pg_ctl" -D "$data" -o "-k $sock -c listen_addresses='' -c lc_messages=C" -l "$work/log" -w start >/dev/null
sql() { "$PG_BIN/psql" -h "$sock" -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 "$@"; }
# Executa cada comando da migração isoladamente (autocommit), como em produção.
run_each() { grep -v '^--' "$1" | tr '\n' ' ' | tr ';' '\n' | sed 's/^ *//' | grep -v '^$' | while read -r stmt; do sql -c "$stmt;"; done; }

sql <<'SQL'
CREATE SCHEMA extensions;
CREATE EXTENSION pg_trgm WITH SCHEMA extensions;
CREATE TABLE public.production_tags(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lot_id uuid, piece_id uuid, tag_value text NOT NULL, active boolean DEFAULT true);
CREATE UNIQUE INDEX idx_production_tags_active_tag_value ON public.production_tags(tag_value) WHERE active = true;
CREATE INDEX production_tags_value_upper_active_v3_idx ON public.production_tags(upper(tag_value)) INCLUDE (piece_id) WHERE active IS TRUE AND piece_id IS NOT NULL;
CREATE TABLE public.production_pieces(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lot_id uuid, status text, is_active boolean DEFAULT true,
  traceability_code text UNIQUE, piece_code text, machining_side_a text, machining_side_b text, payload text);
-- Volume e seletividade de produção em 14/11: 62.394 peças; 56.163 com código
-- (55.841 distintos); 37.989 com usinagem A (21.014 distintos); 12.369 com B
-- (6.533 distintos); códigos de 12 caracteres; 62.394 tags, 9 inativas.
INSERT INTO public.production_pieces(lot_id, status, traceability_code, piece_code, machining_side_a, machining_side_b, payload)
SELECT md5((g % 760)::text)::uuid, CASE WHEN g % 50 = 0 THEN 'completed' END, lpad(g::text, 8, '0'),
  CASE WHEN g % 10 <> 0 THEN 'PC' || lpad((g % 55841)::text, 10, '0') END,
  CASE WHEN g % 5 < 3 THEN 'PAI' || lpad((g % 21014)::text, 9, '0') END,
  CASE WHEN g % 5 = 0 THEN 'PBI' || lpad((g % 6533)::text, 9, '0') END,
  repeat('x', 400)
FROM generate_series(1, 62394) g;
INSERT INTO public.production_tags(lot_id, piece_id, tag_value, active)
SELECT p.lot_id, p.id, p.traceability_code, true FROM public.production_pieces p;
UPDATE public.production_tags SET active = false WHERE tag_value IN (SELECT lpad(g::text, 8, '0') FROM generate_series(1, 9) g);
ANALYZE;
SQL

tag_q="EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) SELECT lot_id FROM public.production_tags WHERE tag_value = '00031415' LIMIT 1"
piece_q="SELECT id FROM public.production_pieces WHERE (status IS NULL OR NOT status = ANY('{cancelled,canceled,replaced}')) AND (traceability_code = 'PAI000004321' OR machining_side_a ILIKE 'pai000004321' OR machining_side_b ILIKE 'PAI000004321' OR piece_code = 'PAI000004321') AND is_active = true ORDER BY id LIMIT 50"
inactive_q="SELECT lot_id FROM public.production_tags WHERE tag_value = '00000003'"
plan() { sql -At -c "$1"; }
buffers() { plan "$1" | grep -m1 -o 'shared hit=[0-9]*' | cut -d= -f2; }

before_tag="$(plan "$tag_q")"; before_piece="$(plan "EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) $piece_q")"
rows_before="$(sql -At -c "$piece_q" | sort | md5)"; inactive_before="$(sql -At -c "$inactive_q" | md5)"
echo "$before_tag" | grep -q 'Seq Scan on production_tags' || { echo "FAIL: baseline tag lookup should be Seq Scan"; echo "$before_tag"; exit 1; }
echo "$before_piece" | grep -q 'Seq Scan on production_pieces' || { echo "FAIL: baseline piece search should be Seq Scan"; echo "$before_piece"; exit 1; }

run_each supabase/migrations/20261114210000_piece_code_tag_lookup_indexes_v1.sql
run_each supabase/migrations/20261114210000_piece_code_tag_lookup_indexes_v1.sql   # reaplicação
sql -c 'ANALYZE'
after_tag="$(plan "$tag_q")"; after_piece="$(plan "EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) $piece_q")"
rows_after="$(sql -At -c "$piece_q" | sort | md5)"; inactive_after="$(sql -At -c "$inactive_q" | md5)"
echo "$after_tag" | grep -q 'idx_production_tags_tag_value_any_v1' || { echo "FAIL: tag lookup does not use the new index"; echo "$after_tag"; exit 1; }
for idx in production_pieces_traceability_code_key idx_production_pieces_piece_code_v1 idx_production_pieces_machining_a_trgm_v1 idx_production_pieces_machining_b_trgm_v1; do
  echo "$after_piece" | grep -q "$idx" || { echo "FAIL: piece search does not use $idx"; echo "$after_piece"; exit 1; }
done
[[ "$rows_before" == "$rows_after" ]] || { echo "FAIL: piece search results changed"; exit 1; }
[[ "$inactive_before" == "$inactive_after" ]] || { echo "FAIL: inactive tag lookup changed"; exit 1; }
[[ "$(sql -At -c "$piece_q" | wc -l | tr -d ' ')" -ge 2 ]] || { echo "FAIL: case-insensitive match lost"; exit 1; }
valid="$(sql -At -c "SELECT count(*) FROM pg_index WHERE indexrelid::regclass::text LIKE '%\_v1' AND indisvalid AND indisready")"
[[ "$valid" == 4 ]] || { echo "FAIL: expected 4 valid indexes, got $valid"; exit 1; }
sizes="$(sql -At -c "SELECT string_agg(indexrelid::regclass::text || '=' || pg_size_pretty(pg_relation_size(indexrelid)), ', ' ORDER BY 1) FROM pg_index WHERE indexrelid::regclass::text LIKE '%\_v1'")"

run_each supabase/rollbacks/20261114210000_piece_code_tag_lookup_indexes_v1.sql
run_each supabase/rollbacks/20261114210000_piece_code_tag_lookup_indexes_v1.sql
left="$(sql -At -c "SELECT count(*) FROM pg_class WHERE relname LIKE 'idx\_production\_%\_v1'")"
[[ "$left" == 0 ]] || { echo "FAIL: rollback left $left indexes"; exit 1; }
plan "$tag_q" | grep -q 'Seq Scan on production_tags' || { echo "FAIL: rollback did not restore the original plan"; exit 1; }

printf 'PIECE_LOOKUP_INDEXES_PASS\n'
printf 'tag lookup buffers: before=%s after=%s\n' "$(echo "$before_tag" | grep -m1 -o 'shared hit=[0-9]*' | cut -d= -f2)" "$(echo "$after_tag" | grep -m1 -o 'shared hit=[0-9]*' | cut -d= -f2)"
printf 'piece search buffers: before=%s after=%s\n' "$(echo "$before_piece" | grep -m1 -o 'shared hit=[0-9]*' | cut -d= -f2)" "$(echo "$after_piece" | grep -m1 -o 'shared hit=[0-9]*' | cut -d= -f2)"
printf 'piece search time: before=%s after=%s\n' "$(echo "$before_piece" | grep 'Execution Time')" "$(echo "$after_piece" | grep 'Execution Time')"
printf 'tag lookup time: before=%s after=%s\n' "$(echo "$before_tag" | grep 'Execution Time')" "$(echo "$after_tag" | grep 'Execution Time')"
printf 'index sizes: %s\n' "$sizes"
