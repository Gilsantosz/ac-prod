#!/usr/bin/env bash
# Testa a migração do motor de capacidade (e a reversão) num Postgres vazio e descartável.
# Local: cria um cluster temporário com initdb/pg_ctl do PATH ou de CAP_TEST_PGBIN.
# CI: CAP_TEST_PGHOST/PORT/USER/PASSWORD/DATABASE apontam para um banco vazio e dedicado (CI=true obrigatório).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
migration="$root/supabase/migrations/20261210230000_capacity_engine_foundation_v1.sql"
rollback="$root/supabase/rollbacks/20261210230000_capacity_engine_foundation_v1.sql"
migration2="$root/supabase/migrations/20261211160000_capacity_engine_setup_state_v2.sql"
rollback2="$root/supabase/rollbacks/20261211160000_capacity_engine_setup_state_v2.sql"
migration3="$root/supabase/migrations/20261211200000_capacity_engine_absences_v3.sql"
rollback3="$root/supabase/rollbacks/20261211200000_capacity_engine_absences_v3.sql"
migration4="$root/supabase/migrations/20261212160000_capacity_engine_single_page_v4.sql"
rollback4="$root/supabase/rollbacks/20261212160000_capacity_engine_single_page_v4.sql"
migration5="$root/supabase/migrations/20261224070000_capacity_engine_single_source_v5.sql"
rollback5="$root/supabase/rollbacks/20261224070000_capacity_engine_single_source_v5.sql"
migration6="$root/supabase/migrations/20261224213000_capacity_engine_lots_v6.sql"
rollback6="$root/supabase/rollbacks/20261224213000_capacity_engine_lots_v6.sql"
migration7="$root/supabase/migrations/20261226120000_capacity_shift_plan_v7.sql"
rollback7="$root/supabase/rollbacks/20261226120000_capacity_shift_plan_v7.sql"
migration8="$root/supabase/migrations/20261227050000_capacity_engine_machine_rate_v8.sql"
rollback8="$root/supabase/rollbacks/20261227050000_capacity_engine_machine_rate_v8.sql"
bin="${CAP_TEST_PGBIN:+$CAP_TEST_PGBIN/}"
if [[ -n "${CAP_TEST_PGHOST:-}" ]]; then
  [[ "${CI:-}" == "true" ]] || { echo "CAP_TEST_PGHOST só é aceito no CI, num banco vazio e dedicado" >&2; exit 2; }
  export PGHOST="$CAP_TEST_PGHOST" PGPORT="${CAP_TEST_PGPORT:-5432}" PGUSER="$CAP_TEST_PGUSER" PGPASSWORD="${CAP_TEST_PGPASSWORD:-}"
  url="dbname=$CAP_TEST_PGDATABASE"
else
  dir="$(mktemp -d /tmp/leoflow-cap-postgres-XXXXXX)"
  trap '"${bin}pg_ctl" -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$dir"' EXIT
  "${bin}initdb" -D "$dir/data" -A trust -U cap_test_owner --no-locale -E UTF8 >/dev/null
  "${bin}pg_ctl" -D "$dir/data" -l "$dir/postgres.log" -o "-h '' -k $dir -p 55470" -w start >/dev/null
  url="dbname=postgres host=$dir port=55470 user=cap_test_owner"
fi
run() { psql "$url" -X -q -v ON_ERROR_STOP=1 "$@"; }
[[ "$(run -tAc "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname <> 'information_schema' AND c.relkind='r'")" == 0 ]] \
  || { echo "o banco de teste não está vazio" >&2; exit 2; }
run -f "$here/fixture.sql"
run -1 -f "$migration"
run -f "$here/assertions.sql"
run -1 -f "$migration2"
run -f "$here/assertions-v2.sql"
# Reversão da etapa 2: volta às funções da etapa 1 (meta da célula deixa de valer) e reaplica.
run -1 -f "$rollback2"
[[ "$(run -tAc "SELECT count(*) FROM pg_proc WHERE proname IN ('cap_setup_state_v1','cap_shift_code')")" == 0 ]] \
  || { echo "a reversão da etapa 2 deixou funções" >&2; exit 1; }
[[ "$(run -tAc "SELECT public.get_capacity_engine_release_state()->>'release_version'")" == "20261210_capacity_engine_foundation_v1" ]]
[[ "$(run -tAc "SELECT count(*) FROM private.cap_compute('11111111-1111-1111-1111-111111111111','2026-12-16','2026-12-16') WHERE rate_source = 'meta_celula'")" == 0 ]]
run -1 -f "$migration2"
run -1 -f "$migration3"
run -f "$here/assertions-v3.sql"
# Reversão da etapa 3: sem gatilhos, sem cópias, calendário e versão da etapa 2; a reaplicação copia de novo.
run -1 -f "$rollback3"
[[ "$(run -tAc "SELECT count(*) FROM pg_trigger WHERE tgname = 'cap_sync_absence'")$(run -tAc "SELECT count(*) FROM public.cap_absences WHERE source LIKE 'legado:%'")" == "00" ]] \
  || { echo "a reversão da etapa 3 deixou gatilhos ou cópias" >&2; exit 1; }
[[ "$(run -tAc "SELECT public.get_capacity_engine_release_state()->>'release_version'")" == "20261211_capacity_engine_setup_state_v2" ]]
run -1 -f "$migration3"
[[ "$(run -tAc "SELECT count(*) FROM public.cap_absences WHERE source LIKE 'legado:%'")" -ge 8 ]]
run -1 -f "$migration4"
run -f "$here/assertions-v4.sql"
# Reversão da etapa 4: sem gatilhos e com as alocações antigas como estavam (fim original, sem as criadas pelo espelho).
run -1 -f "$rollback4"
[[ "$(run -tAc "SELECT count(*) FROM pg_trigger WHERE tgname IN ('cap_mirror_staffing','cap_sync_assignment','cap_operator_inactive')")" == 0 ]] \
  || { echo "a reversão da etapa 4 deixou gatilhos" >&2; exit 1; }
[[ "$(run -tAc "SELECT public.get_capacity_engine_release_state()->>'release_version'")" == "20261211_capacity_engine_absences_v3" ]]
[[ "$(run -tAc "SELECT count(*) FROM public.hr_allocations")$(run -tAc "SELECT count(*) FROM public.hr_allocations WHERE valid_until IS NOT NULL")" == "61" ]] \
  || { echo "a reversão da etapa 4 não devolveu as alocações antigas" >&2; run -c "TABLE public.hr_allocations" >&2; exit 1; }
run -1 -f "$migration4"
[[ "$(run -tAc "SELECT count(*) FROM private.cap_staffing_allocations")" -ge 1 ]]
run -f "$here/seed-v5.sql"
run -1 -f "$migration5"
run -f "$here/assertions-v5.sql"
run -f "$here/seed-v6.sql"
run -1 -f "$migration6"
run -f "$here/assertions-v6.sql"
run -1 -f "$migration7"
run -f "$here/assertions-v7.sql"
# Reversão da etapa 7: cálculo da etapa 6, sem os dados do plano nem as conferências, e a migração reaplica.
run -1 -f "$rollback7"
[[ "$(run -tAc "SELECT count(*) FROM pg_proc WHERE proname IN ('cap_shift_plan_v1','cap_reallocation_guard','production_machine_key_v1','production_machine_name_guard_v1')")$(run -tAc "SELECT count(*) FROM pg_trigger WHERE tgname IN ('cap_reallocation_guard','production_machine_name_guard_v1')")" == "00" ]] \
  || { echo "a reversão da etapa 7 deixou sobras" >&2; exit 1; }
[[ "$(run -tAc "SELECT public.get_capacity_engine_release_state()->>'release_version'")" == "20261224_capacity_engine_lots_v6" ]]
run -1 -f "$migration7"
[[ "$(run -tAc "SELECT public.get_capacity_engine_release_state()->>'schema_ready'")" == "true" ]]
run -1 -f "$migration8"
run -f "$here/assertions-v8.sql"
# Reversão da etapa 8: o ritmo volta a sair da meta (etapa 7), e a migração reaplica.
run -1 -f "$rollback8"
[[ "$(run -tAc "SELECT public.get_capacity_engine_release_state()->>'release_version'")" == "20261226_capacity_shift_plan_v7" ]]
[[ "$(run -tAc "SELECT rate_source FROM private.cap_compute('33333333-3333-3333-3333-333333333333', (now() AT TIME ZONE 'America/Sao_Paulo')::date + 5, (now() AT TIME ZONE 'America/Sao_Paulo')::date + 5) WHERE machine_id = 'e3000000-0000-0000-0000-000000000001' AND shift_code = 'T1'")" == meta_* ]] \
  || { echo "a reversão da etapa 8 não voltou ao ritmo pela meta" >&2; exit 1; }
run -1 -f "$migration8"
[[ "$(run -tAc "SELECT public.get_capacity_engine_release_state()->>'release_version'")" == "20261227_capacity_engine_machine_rate_v8" ]]
run -1 -f "$rollback8"
run -1 -f "$rollback7"
# Reversão da etapa 6: sem funções, tabela nem campos dos lotes, e a migração reaplica.
run -1 -f "$rollback6"
[[ "$(run -tAc "SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.cap_settings'::regclass AND attname IN ('lot_mode','lot_batches','cut_settings') AND NOT attisdropped")$(run -tAc "SELECT count(*) FROM pg_proc WHERE proname LIKE 'cap\_lot\_%' OR proname IN ('cap_board_v2','cap_board_suggestions_v1','cap_route_key','cap_carry_skills','cap_stage_type')")$(run -tAc "SELECT count(*) FROM pg_class WHERE relname = 'cap_lot_plans'")" == "000" ]] \
  || { echo "a reversão da etapa 6 deixou sobras" >&2; exit 1; }
[[ "$(run -tAc "SELECT public.get_capacity_engine_release_state()->>'release_version'")" == "20261224_capacity_engine_single_source_v5" ]]
run -1 -f "$migration6"
[[ "$(run -tAc "SELECT public.get_capacity_engine_release_state()->>'schema_ready'")" == "true" ]]
run -1 -f "$rollback6"
# Reversão da etapa 5: sem gatilhos nem marca nas células; horas e metas gravadas ficam; meta só no dia exato de novo.
run -1 -f "$rollback5"
[[ "$(run -tAc "SELECT count(*) FROM pg_trigger WHERE tgname IN ('cap_shift_hours_push','cap_cell_hours_guard','cap_cell_hours_link','cap_link_machine')")$(run -tAc "SELECT count(*) FROM public.cells WHERE shift_hours ?| ARRAY['source','base']")" == "00" ]] \
  || { echo "a reversão da etapa 5 deixou gatilhos ou marcas" >&2; exit 1; }
[[ "$(run -tAc "SELECT public.get_capacity_engine_release_state()->>'release_version'")" == "20261212_capacity_engine_single_page_v4" ]]
run -1 -f "$migration5"
[[ "$(run -tAc "SELECT public.get_capacity_engine_release_state()->>'schema_ready'")" == "true" ]]
run -1 -f "$rollback5"
run -1 -f "$rollback4"
run -1 -f "$rollback3"
run -1 -f "$rollback2"
# A reversão tem que deixar o banco como antes da migração, e a migração tem que poder voltar depois.
run -1 -f "$rollback"
left="$(run -tAc "SELECT count(*) FROM pg_class WHERE relname LIKE 'cap\_%'")$(run -tAc "SELECT count(*) FROM pg_proc WHERE proname LIKE 'cap\_%' OR proname = 'get_capacity_engine_release_state'")"
[[ "$left" == "00" ]] || { echo "a reversão deixou objetos cap_* ($left)" >&2; exit 1; }
run -1 -f "$migration"
run -1 -f "$migration2"
run -1 -f "$migration3"
run -1 -f "$migration4"
run -1 -f "$migration5"
run -1 -f "$migration6"
run -1 -f "$migration7"
run -1 -f "$migration8"
[[ "$(run -tAc "SELECT public.get_capacity_engine_release_state()->>'release_version'")" == "20261227_capacity_engine_machine_rate_v8" ]]
[[ "$(run -tAc "SELECT public.get_capacity_engine_release_state()->>'schema_ready'")" == "true" ]]
echo "capacity-engine: migração, verificações e reversão ok"
