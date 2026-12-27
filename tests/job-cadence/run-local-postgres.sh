#!/usr/bin/env bash
# Valida, num PostgreSQL local descartável (nenhum banco remoto), as migrações
# 20261203161000/20261203161100: o despertador do pg_cron para as tarefas
# refresh-stale-collection-snapshots-v1, leoflow-piece-reference-index-v2 e
# compact_consultation_revisions_v2. Sobre o despertador original
# (20261202150000/20261202150100), com um pg_cron simulado (tests/job-cadence/schema.sql).
#
# Cenários: ramos antigos intactos; instalação desligada; idempotência; o
# serviço calculado = o serviço que as funções reais encontram (teste de
# propriedade); fica ociosa; acorda pelo gatilho (na mesma transação); falha do
# gatilho não interrompe quem grava; tarefa desligada; reversão; trava da
# criação de gatilho; custo do gatilho; escala do verificador.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
MIG0="$ROOT/supabase/migrations/20261202150000_job_cadence_idle_wake_v1.sql"
EN0="$ROOT/supabase/migrations/20261202150100_job_cadence_idle_wake_enable_v1.sql"
RB0="$ROOT/supabase/rollbacks/20261202150000_job_cadence_idle_wake_v1.sql"
MIG="$ROOT/supabase/migrations/20261203161000_job_cadence_more_jobs_v1.sql"
EN="$ROOT/supabase/migrations/20261203161100_job_cadence_more_jobs_enable_v1.sql"
RB="$ROOT/supabase/rollbacks/20261203161000_job_cadence_more_jobs_v1.sql"
BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
BASE=${CADENCE_TEST_BASE:-/tmp}
PORT=${CADENCE_TEST_PORT:-55481}
AS=(); [ "$(id -u)" = 0 ] && AS=(runuser -u postgres --)
DIR=$(mktemp -d "$BASE/leoflow-cadence-XXXXXX")
[ "$(id -u)" = 0 ] && chown postgres "$DIR"; chmod 755 "$DIR"
stop() { "${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap stop EXIT
"${AS[@]}" "$BIN/initdb" -D "$DIR/data" -A trust -U postgres >/dev/null
"${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -o "-k $DIR -c listen_addresses='' -p $PORT -c fsync=off -c synchronous_commit=off" -l "$DIR/log" -w start >/dev/null
PSQL=("$BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$DIR" -p "$PORT" -U postgres -d postgres)
q() { "${PSQL[@]}" -A -t -c "$1"; }
# Aplica um arquivo numa transação única, como o apply_migration.
apply() { "${PSQL[@]}" -1 -f "$1"; }
ok() { echo "  ok  $1"; }
fail() { echo "  FALHOU  $1"; exit 1; }
eq() { [ "$2" = "$3" ] && ok "$1 ($3)" || fail "$1: esperado [$3], obtido [$2]"; }
now_ms() { echo $(( $(date +%s%N) / 1000000 )); }
J_STALE=refresh-stale-collection-snapshots-v1
J_PIECE=leoflow-piece-reference-index-v2
J_COMPACT=compact_consultation_revisions_v2
NEW3="'$J_STALE','$J_PIECE','$J_COMPACT'"
sched() { q "select schedule from cron.job where jobname='$1'"; }
mode() { q "select mode||'|'||case when enabled then 'on' else 'off' end from private.job_cadence_v1 where jobname='$1'"; }
events() { q "select coalesce(string_agg(from_mode||'>'||to_mode||':'||reason, ' , ' order by id),'-') from private.job_cadence_events_v1 where jobname='$1'"; }
set_old() { q "update private.job_cadence_v1 set last_activity_at = clock_timestamp() - interval '4 minutes' where jobname in ($NEW3)" >/dev/null; }
tick() { "${PSQL[@]}" -c "call private.job_cadence_tick_v1()"; }

echo "=== 0. Ambiente: pg_cron simulado + despertador original aplicado"
"${PSQL[@]}" -f "$ROOT/tests/job-cadence/schema.sql"
q "select cron.schedule('leoflow-file-jobs-v1-0','2 seconds','CALL private.drain_file_jobs_v1(40)'),
          cron.schedule('leoflow-file-jobs-v1-1','15 seconds','CALL private.drain_file_jobs_v1(40)'),
          cron.schedule('leoflow-file-jobs-v1-2','15 seconds','CALL private.drain_file_jobs_v1(40)'),
          cron.schedule('flush_production_realtime_counter_deltas_v1','2 seconds','select 1'),
          cron.schedule('admin-batch-completion-worker-v1','2 seconds','select 1'),
          cron.schedule('production-refresh-v1','2 seconds','select 1'),
          cron.schedule('$J_STALE','5 seconds','SET statement_timeout=''15s''; SELECT private.drain_collection_batch_refresh_pending_v1(4); SELECT private.refresh_stale_collection_batch_snapshots_v1(4);'),
          cron.schedule('$J_PIECE','10 seconds','SET statement_timeout=''3s''; SELECT private.process_piece_references_v2();'),
          cron.schedule('$J_COMPACT','30 seconds','SET statement_timeout=''20s''; SELECT private.compact_consultation_revisions_v2(20000);'),
          cron.schedule('run-collection-v3-decision','15 seconds','select 1'),
          cron.schedule('run-collection-v3-projection','15 seconds','select 1'),
          cron.schedule('run-process-collection-inbox','15 seconds','select 1')" >/dev/null
q "select jobname, schedule from cron.job order by 1" > "$DIR/cron_inicial.txt"
apply "$MIG0"; apply "$EN0"
eq "despertador original: 6 tarefas cadastradas e ligadas" "$(q "select count(*) from private.job_cadence_v1 where enabled")" 6
"${PSQL[@]}" -c "create schema t"
"${PSQL[@]}" <<'SQL'
create function t.old_matrix() returns text language plpgsql as $$
declare res text := ''; j text;
begin
  foreach j in array array['leoflow-file-jobs-v1-0','leoflow-file-jobs-v1-2','flush_production_realtime_counter_deltas_v1','admin-batch-completion-worker-v1','production-refresh-v1','run-collection-v3-decision','nao-existe'] loop
    res := res || j || '=' || private.job_cadence_has_work_v1(j)::text || ';';
  end loop;
  return res;
end $$;
-- Ramos antigos em vários estados de dados (cada estado é desfeito em subtransação).
create function t.matrix_all() returns text language plpgsql as $$
declare res text := '';
begin
  res := res || 'vazio:' || t.old_matrix() || E'\n';
  begin insert into private.file_jobs_v1(state) values ('queued'); res := res || 'fila_arquivos:' || t.old_matrix() || E'\n'; raise exception 'undo'; exception when raise_exception then null; end;
  begin insert into private.file_jobs_v1(state) values ('done'); res := res || 'fila_concluida:' || t.old_matrix() || E'\n'; raise exception 'undo'; exception when raise_exception then null; end;
  begin insert into private.production_realtime_counter_deltas_v1(payload) values ('{}'); res := res || 'contadores:' || t.old_matrix() || E'\n'; raise exception 'undo'; exception when raise_exception then null; end;
  begin insert into private.external_packaging_imports(source_kind,state) values ('admin_confirmation','applying'); res := res || 'admin_applying:' || t.old_matrix() || E'\n'; raise exception 'undo'; exception when raise_exception then null; end;
  begin insert into private.external_packaging_imports(source_kind,state) values ('admin_confirmation','done'); res := res || 'admin_done:' || t.old_matrix() || E'\n'; raise exception 'undo'; exception when raise_exception then null; end;
  begin update private.production_refresh_config_v1 set enabled = true; res := res || 'aviso_ligado:' || t.old_matrix() || E'\n'; raise exception 'undo'; exception when raise_exception then null; end;
  return res;
end $$;
SQL
q "select t.matrix_all()" > "$DIR/matriz_antes.txt"
q "select pg_get_functiondef('private.job_cadence_has_work_v1(text)'::regprocedure)" > "$DIR/has_work_antes.txt"
q "select jobname, fast_schedule, idle_schedule, mode, enabled, last_activity_at, changed_at from private.job_cadence_v1 order by 1" > "$DIR/antigas_antes.txt"
q "select jobname, schedule from cron.job order by 1" > "$DIR/cron_antes.txt"

echo "=== 1. Instalação desligada"
apply "$MIG"
eq "3 tarefas novas cadastradas" "$(q "select count(*) from private.job_cadence_v1 where jobname in ($NEW3)")" 3
eq "tarefas novas desligadas" "$(q "select count(*) from private.job_cadence_v1 where jobname in ($NEW3) and enabled")" 0
eq "rápida lida do cron: $J_STALE" "$(q "select fast_schedule||' / '||idle_schedule from private.job_cadence_v1 where jobname='$J_STALE'")" "5 seconds / 30 seconds"
eq "rápida lida do cron: $J_PIECE" "$(q "select fast_schedule||' / '||idle_schedule from private.job_cadence_v1 where jobname='$J_PIECE'")" "10 seconds / 30 seconds"
eq "rápida lida do cron: $J_COMPACT" "$(q "select fast_schedule||' / '||idle_schedule from private.job_cadence_v1 where jobname='$J_COMPACT'")" "30 seconds / */5 * * * *"
eq "redes de segurança da coleta fora do cadastro" "$(q "select count(*) from private.job_cadence_v1 where jobname like 'run-%'")" 0
q "select jobname, schedule from cron.job order by 1" | diff - "$DIR/cron_antes.txt" >/dev/null && ok "nenhuma cadência do cron mudou na instalação" || fail "cron mudou"
q "select jobname, fast_schedule, idle_schedule, mode, enabled, last_activity_at, changed_at from private.job_cadence_v1 where jobname not in ($NEW3) order by 1" | diff - "$DIR/antigas_antes.txt" >/dev/null && ok "6 tarefas antigas: linhas idênticas" || fail "linhas antigas mudaram"
q "select t.matrix_all()" | diff - "$DIR/matriz_antes.txt" >/dev/null && ok "ramos antigos de job_cadence_has_work_v1 respondem igual em 7 estados de dados" || fail "ramo antigo mudou"
eq "tarefa desconhecida (rede de segurança) segue 'tem serviço' (nunca ociosa)" "$(q "select private.job_cadence_has_work_v1('run-collection-v3-decision')")" t
eq "gatilhos novos instalados" "$(q "select count(*) from pg_trigger where tgname='job_cadence_wake_v1' and not tgisinternal and tgrelid in ('private.collection_batch_refresh_pending_v1'::regclass,'public.promob_import_batches'::regclass,'private.piece_reference_files_v2'::regclass)")" 3
eq "nenhum gatilho na fila de revisões nem nas tabelas da coleta" "$(q "select count(*) from pg_trigger where tgname='job_cadence_wake_v1' and tgrelid in ('private.consultation_revision_deltas_v2'::regclass,'public.production_cell_active_contexts'::regclass)")" 0
# Cada ramo antigo preservado literalmente: o texto de cada ramo está na função nova.
python3 - "$DIR/has_work_antes.txt" <<PY
import re,sys,subprocess
old=open(sys.argv[1]).read()
new=subprocess.check_output(["$BIN/psql","-X","-q","-A","-t","-h","$DIR","-p","$PORT","-U","postgres","-d","postgres","-c","select pg_get_functiondef('private.job_cadence_has_work_v1(text)'::regprocedure)"]).decode()
body=lambda s: s[s.index("begin"):s.rindex("return true;")]
ob=body(old); nb=body(new)
# remove o 'end if;' final do corpo antigo e confere que todo o resto aparece, na ordem, no novo
ob=ob[:ob.rindex("end if;")]
assert ob in nb, "ramos antigos nao estao preservados literalmente"
print("  ok  ramos antigos preservados literalmente no texto da função nova")
PY

echo "=== 2. Idempotência (migração e ativação aplicadas de novo)"
q "select jobname, fast_schedule, idle_schedule, mode, enabled, last_activity_at, changed_at from private.job_cadence_v1 order by 1" > "$DIR/antes_reaplicar.txt"
q "select pg_get_functiondef('private.job_cadence_has_work_v1(text)'::regprocedure)" > "$DIR/def1.txt"
apply "$MIG"; apply "$MIG"
q "select jobname, fast_schedule, idle_schedule, mode, enabled, last_activity_at, changed_at from private.job_cadence_v1 order by 1" | diff - "$DIR/antes_reaplicar.txt" >/dev/null && ok "reaplicar a migração 2x não altera o cadastro" || fail "reaplicar mudou o cadastro"
q "select pg_get_functiondef('private.job_cadence_has_work_v1(text)'::regprocedure)" | diff - "$DIR/def1.txt" >/dev/null && ok "função idêntica após reaplicar" || fail "função mudou"
eq "continuam 3 gatilhos novos (sem duplicar)" "$(q "select count(*) from pg_trigger where tgname='job_cadence_wake_v1' and not tgisinternal and tgrelid in ('private.collection_batch_refresh_pending_v1'::regclass,'public.promob_import_batches'::regclass,'private.piece_reference_files_v2'::regclass)")" 3
eq "continuam 9 tarefas cadastradas" "$(q "select count(*) from private.job_cadence_v1")" 9

echo "=== 3. Serviço calculado = serviço que as funções reais encontram (propriedade)"
"${PSQL[@]}" <<'SQL'
create function t.property(n integer) returns text language plpgsql as $$
declare
  i integer; b integer; bid uuid; ids uuid[]; r numeric; w integer; has boolean; work integer;
  mism integer := 0; after_has integer := 0; checked integer := 0; true_cases integer := 0;
  progress numeric[] := array[0, 50, 99.9, 100];
begin
  perform setseed(0.42);
  for i in 1..n loop
    begin
      -- ===== snapshots de lotes =====
      ids := '{}';
      for b in 1..(1 + floor(random() * 5)::int) loop
        insert into public.promob_import_batches(progress_percent) values (progress[1 + floor(random() * 4)::int]) returning id into bid;
        ids := ids || bid;
        r := random();
        if r < 0.34 then null;                                    -- sem snapshot
        elsif r < 0.67 then                                       -- snapshot em dia
          perform private.refresh_shared_collection_batch_snapshot(bid);
        else                                                      -- snapshot defasado
          perform private.refresh_shared_collection_batch_snapshot(bid);
          update private.collection_shared_batch_stage_snapshots set source_batch_updated_at = '2000-01-01' where pcp_import_batch_id = bid;
        end if;
        if random() < 0.25 then insert into public.production_cell_active_contexts(active_pcp_import_batch_id) values (bid); end if;
        if random() < 0.2 then update public.promob_import_batches set completed_parts = completed_parts + 1 where id = bid; end if;  -- regrava o carimbo
      end loop;
      if random() < 0.3 then insert into private.collection_batch_refresh_pending_v1(batch_id) values (ids[1 + floor(random() * cardinality(ids))::int]); end if;
      if random() < 0.1 then insert into private.collection_batch_refresh_pending_v1(batch_id) values (gen_random_uuid()); end if;  -- lote que não existe mais
      if random() < 0.4 then            -- 40% dos casos partem de um estado já em dia, com no máximo uma perturbação
        perform private.drain_collection_batch_refresh_pending_v1(20); perform private.refresh_stale_collection_batch_snapshots_v1(20);
        r := random();
        if r < 0.25 then update public.promob_import_batches set completed_parts = completed_parts + 1 where id = ids[1];
        elsif r < 0.4 then insert into private.collection_batch_refresh_pending_v1(batch_id) values (ids[1]);
        elsif r < 0.5 then insert into public.production_cell_active_contexts(active_pcp_import_batch_id) values (ids[1]); end if;
      end if;
      has := private.job_cadence_has_work_v1('refresh-stale-collection-snapshots-v1');
      work := private.drain_collection_batch_refresh_pending_v1(20) + private.refresh_stale_collection_batch_snapshots_v1(20);
      checked := checked + 1; if has then true_cases := true_cases + 1; end if;
      if has <> (work > 0) then mism := mism + 1; end if;
      if private.job_cadence_has_work_v1('refresh-stale-collection-snapshots-v1') then after_has := after_has + 1; end if;
      raise exception 'undo';
    exception when raise_exception then null; end;
  end loop;
  return format('snapshots: %s estados, %s com serviço, %s divergências, %s ainda com serviço depois de consumir', checked, true_cases, mism, after_has);
end $$;
create function t.property_other(n integer) returns text language plpgsql as $$
declare
  i integer; k integer; has boolean; work integer; mism integer := 0; chk integer := 0; tc1 integer := 0; tc2 integer := 0; after_has integer := 0;
  states text[] := array['receiving','needs_analysis','queued','processing','ready','failed','conflict'];
begin
  perform setseed(0.7);
  for i in 1..n loop
    begin
      for k in 1..floor(random() * 4)::int loop insert into private.piece_reference_files_v2(state) values (states[1 + floor(random() * 7)::int]); end loop;
      has := private.job_cadence_has_work_v1('leoflow-piece-reference-index-v2');
      work := private.process_piece_references_v2();
      chk := chk + 1; if has then tc1 := tc1 + 1; end if;
      if has <> (work > 0) then mism := mism + 1; end if;
      if private.job_cadence_has_work_v1('leoflow-piece-reference-index-v2') then after_has := after_has + 1; end if;
      raise exception 'undo';
    exception when raise_exception then null; end;
    begin
      for k in 1..floor(random() * 4)::int loop insert into private.consultation_revision_deltas_v2(kind, target_id) values ('batch', gen_random_uuid()); end loop;
      has := private.job_cadence_has_work_v1('compact_consultation_revisions_v2');
      work := private.compact_consultation_revisions_v2(20000);
      chk := chk + 1; if has then tc2 := tc2 + 1; end if;
      if has <> (work > 0) then mism := mism + 1; end if;
      if private.job_cadence_has_work_v1('compact_consultation_revisions_v2') then after_has := after_has + 1; end if;
      raise exception 'undo';
    exception when raise_exception then null; end;
  end loop;
  return format('referências+revisões: %s estados, %s/%s com serviço, %s divergências, %s ainda com serviço depois de consumir', chk, tc1, tc2, mism, after_has);
end $$;
SQL
R=$(q "select t.property(600)"); echo "  $R"
case "$R" in *" 0 divergências, 0 ainda"*) ok "tarefa de snapshots: tem serviço <=> a função real fez algo, e consumir zera o serviço";; *) fail "$R";; esac
R=$(q "select t.property_other(400)"); echo "  $R"
case "$R" in *" 0 divergências, 0 ainda"*) ok "referências e revisões: tem serviço <=> a função real fez algo";; *) fail "$R";; esac

echo "=== 4. Tarefa desligada: gatilhos inertes e o verificador devolve a cadência rápida"
for J in "$J_STALE" "$J_PIECE" "$J_COMPACT"; do eq "desligada: $J" "$(mode $J)" "fast|off"; done
BEF=$(q "select md5(string_agg(c::text, ',' order by jobname)) from private.job_cadence_v1 c")
q "insert into private.collection_batch_refresh_pending_v1(batch_id) values (gen_random_uuid())" >/dev/null
q "insert into public.promob_import_batches default values" >/dev/null
q "update public.promob_import_batches set completed_parts = completed_parts + 1" >/dev/null
q "insert into private.piece_reference_files_v2(state) values ('queued')" >/dev/null
eq "gatilhos com a tarefa desligada não gravam nada em job_cadence_v1 nem nos eventos" "$(q "select md5(string_agg(c::text, ',' order by jobname)) from private.job_cadence_v1 c")|$(q "select count(*) from private.job_cadence_events_v1 where jobname in ($NEW3)")" "$BEF|0"
q "delete from private.collection_batch_refresh_pending_v1; delete from public.promob_import_batches; delete from private.piece_reference_files_v2" >/dev/null
# Força o modo ocioso numa tarefa desligada (como se alguém a desligasse enquanto ociosa) e roda o verificador.
q "update private.job_cadence_v1 set mode='idle' where jobname='$J_PIECE'; select cron.alter_job(job_id := (select jobid from cron.job where jobname='$J_PIECE'), schedule := '30 seconds')" >/dev/null
tick
eq "desligada e ociosa volta à cadência rápida no verificador" "$(sched $J_PIECE) $(mode $J_PIECE) $(events $J_PIECE)" "10 seconds fast|off idle>fast:desligado"
q "delete from private.job_cadence_events_v1 where jobname='$J_PIECE'" >/dev/null

echo "=== 5. Ativação"
apply "$EN"; apply "$EN"
for J in "$J_STALE" "$J_PIECE" "$J_COMPACT"; do eq "ligada: $J" "$(mode $J)" "fast|on"; done
eq "ativação não liga nada fora das três" "$(q "select count(*) from private.job_cadence_v1 where enabled")" 9

echo "=== 6. Fica ociosa com a fila vazia há 3 minutos"
tick
for J in "$J_STALE" "$J_PIECE" "$J_COMPACT"; do eq "ainda rápida com atividade recente: $J" "$(mode $J)" "fast|on"; done
set_old; T0=$(now_ms); tick; T1=$(now_ms)
eq "$J_STALE ocioso" "$(sched $J_STALE) $(mode $J_STALE) $(events $J_STALE)" "30 seconds idle|on fast>idle:fila_vazia_3_min"
eq "$J_PIECE ocioso" "$(sched $J_PIECE) $(mode $J_PIECE)" "30 seconds idle|on"
eq "$J_COMPACT ocioso (expressão cron)" "$(sched $J_COMPACT) $(mode $J_COMPACT)" "*/5 * * * * idle|on"
eq "rápida guardada" "$(q "select string_agg(fast_schedule, ' ' order by jobname) from private.job_cadence_v1 where jobname in ($NEW3)")" "30 seconds 10 seconds 5 seconds"
eq "redes de segurança da coleta seguem na cadência de 15 s" "$(q "select string_agg(schedule, ',') from cron.job where jobname like 'run-%'")" "15 seconds,15 seconds,15 seconds"
echo "  (tick com troca de cadência e reconferência: $((T1 - T0)) ms)"

echo "=== 7. Acorda pelo gatilho"
eq "estado antes: ocioso" "$(sched $J_STALE)" "30 seconds"
# Na mesma transação de quem grava: dentro da transação a cadência já é a rápida; se ela desfizer, volta.
R=$(q "begin; insert into private.collection_batch_refresh_pending_v1(batch_id) values (gen_random_uuid()); select schedule||' '||(select mode from private.job_cadence_v1 where jobname='$J_STALE') from cron.job where jobname='$J_STALE'; rollback;" | tail -1)
eq "dentro da transação do gravador já está rápida" "$R" "5 seconds fast"
eq "se o gravador desfaz, a cadência ociosa continua" "$(sched $J_STALE) $(mode $J_STALE)" "30 seconds idle|on"
T0=$(now_ms); q "insert into private.collection_batch_refresh_pending_v1(batch_id) values (gen_random_uuid())" >/dev/null; T1=$(now_ms)
eq "pendência de atualização acorda a tarefa" "$(sched $J_STALE) $(mode $J_STALE)" "5 seconds fast|on"
eq "evento do gatilho" "$(events $J_STALE)" "fast>idle:fila_vazia_3_min , idle>fast:gatilho:collection_batch_refresh_pending_v1"
echo "  (INSERT que acordou a tarefa: $((T1 - T0)) ms incluindo o psql)"
# Consome o serviço com as funções reais e volta a ociosa.
q "select private.drain_collection_batch_refresh_pending_v1(20)" | grep -qx 1 && ok "tarefa real drenou a pendência"
set_old; tick
eq "sem serviço volta a ociosa" "$(sched $J_STALE)" "30 seconds"
# INSERT/UPDATE em lotes
q "insert into public.promob_import_batches default values" >/dev/null
eq "INSERT de lote acorda a tarefa de snapshots" "$(sched $J_STALE) $(events $J_STALE | sed 's/.* , //')" "5 seconds idle>fast:gatilho:promob_import_batches"
q "select private.refresh_stale_collection_batch_snapshots_v1(20)" | grep -qx 1 && ok "tarefa real atualizou o snapshot do lote novo"
set_old; tick; eq "volta a ociosa" "$(sched $J_STALE)" "30 seconds"
q "update public.promob_import_batches set completed_parts = completed_parts + 1" >/dev/null
eq "UPDATE de lote acorda a tarefa de snapshots" "$(sched $J_STALE)" "5 seconds"
q "select private.refresh_stale_collection_batch_snapshots_v1(20)" >/dev/null
set_old; tick
q "update public.promob_import_batches set completed_parts = completed_parts + 1 where false" >/dev/null
eq "UPDATE que não altera linha nenhuma NÃO acorda a tarefa" "$(sched $J_STALE)" "30 seconds"
# Lote concluído e sem contexto: não é serviço (o verificador não o trata como pendente)
q "insert into public.promob_import_batches(progress_percent) values (100)" >/dev/null
q "select private.refresh_stale_collection_batch_snapshots_v1(20)" >/dev/null   # (a tarefa roda por causa do gatilho)
set_old; tick
eq "lote concluído sem snapshot e sem contexto não segura a tarefa rápida" "$(sched $J_STALE) $(q "select private.job_cadence_has_work_v1('$J_STALE')")" "30 seconds f"
q "delete from public.promob_import_batches" >/dev/null

# Referências de peças
eq "estado antes: referências ocioso" "$(sched $J_PIECE)" "30 seconds"
q "insert into private.piece_reference_files_v2(state) values ('receiving')" >/dev/null
eq "arquivo recebendo NÃO acorda a tarefa de referências" "$(sched $J_PIECE)" "30 seconds"
q "update private.piece_reference_files_v2 set state='needs_analysis'" >/dev/null
eq "arquivo em análise NÃO acorda" "$(sched $J_PIECE)" "30 seconds"
q "update private.piece_reference_files_v2 set state='queued', accepted_at=now()" >/dev/null
eq "state passa a 'queued': acorda" "$(sched $J_PIECE) $(events $J_PIECE | sed 's/.* , //')" "10 seconds idle>fast:gatilho:piece_reference_files_v2"
q "select private.process_piece_references_v2()" | grep -qx 1 && ok "tarefa real concluiu o arquivo da fila"
set_old; tick; eq "referências voltam a ociosa" "$(sched $J_PIECE)" "30 seconds"
q "insert into private.piece_reference_files_v2(state, accepted_at) values ('queued', now())" >/dev/null
eq "INSERT já em 'queued' acorda" "$(sched $J_PIECE)" "10 seconds"
q "select private.process_piece_references_v2()" >/dev/null; set_old; tick
q "update private.piece_reference_files_v2 set state='failed'; update private.piece_reference_files_v2 set state='queued'" >/dev/null
eq "reenvio de arquivo com falha (failed -> queued) acorda" "$(sched $J_PIECE)" "10 seconds"
q "select private.process_piece_references_v2()" >/dev/null; q "delete from private.piece_reference_files_v2" >/dev/null; set_old; tick

# Compactação: sem gatilho; o verificador acorda
eq "estado antes: compactação ociosa" "$(sched $J_COMPACT)" "*/5 * * * *"
q "insert into private.consultation_revision_deltas_v2(kind, target_id) values ('batch', gen_random_uuid())" >/dev/null
eq "revisão pendente não acorda por gatilho (sem gatilho na fila)" "$(sched $J_COMPACT)" "*/5 * * * *"
tick
eq "o verificador acorda a compactação" "$(sched $J_COMPACT) $(events $J_COMPACT | sed 's/.* , //')" "30 seconds idle>fast:verificador_encontrou_servico"
q "select private.compact_consultation_revisions_v2()" | grep -qx 1 && ok "tarefa real compactou a pendência"
eq "compactar não muda o valor da revisão (gravada + pendências)" "$(q "select count(*) from private.consultation_resource_revisions_v2")" 1
set_old; tick; eq "compactação volta a ociosa" "$(sched $J_COMPACT)" "*/5 * * * *"

echo "=== 8. A tarefa só fica ociosa depois de 3 minutos sem serviço (nunca com serviço na fila)"
q "insert into private.collection_batch_refresh_pending_v1(batch_id) values (gen_random_uuid())" >/dev/null   # acorda
set_old; tick
eq "com serviço na fila e atividade antiga o verificador NÃO deixa ociosa" "$(sched $J_STALE) $(mode $J_STALE)" "5 seconds fast|on"
q "select private.drain_collection_batch_refresh_pending_v1(20)" >/dev/null; set_old; tick
eq "fila esvaziou: agora fica ociosa" "$(sched $J_STALE)" "30 seconds"

echo "=== 9. Falha do gatilho não interrompe quem grava"
# 9a. a função de acordar levanta erro
q "select pg_get_functiondef('private.job_cadence_wake_v1(text[],text)'::regprocedure)" > "$DIR/wake_def.sql"
q "create or replace function private.job_cadence_wake_v1(p_jobs text[], p_reason text default 'x') returns void language plpgsql as \$f\$ begin raise exception 'falha simulada'; end \$f\$" >/dev/null
OUT=$("${PSQL[@]}" -c "insert into private.collection_batch_refresh_pending_v1(batch_id) values ('00000000-0000-0000-0000-00000000000a')" 2>&1 || true)
case "$OUT" in *"WARNING:  job_cadence_wake_trigger_v1 (collection_batch_refresh_pending_v1): falha simulada"*) ok "falha vira WARNING";; *) fail "sem WARNING: $OUT";; esac
eq "o serviço foi gravado mesmo com o gatilho falhando" "$(q "select count(*) from private.collection_batch_refresh_pending_v1 where batch_id='00000000-0000-0000-0000-00000000000a'")" 1
OUT=$("${PSQL[@]}" -c "insert into public.promob_import_batches default values; insert into private.piece_reference_files_v2(state, accepted_at) values ('queued', now())" 2>&1 || true)
eq "lotes e referências também gravam com o gatilho falhando" "$(q "select (select count(*) from public.promob_import_batches) || '/' || (select count(*) from private.piece_reference_files_v2)")" "1/1"
"${PSQL[@]}" -f "$DIR/wake_def.sql" >/dev/null
eq "tarefa continua ociosa (a cadência ociosa e o verificador cobrem)" "$(sched $J_STALE)" "30 seconds"
tick
eq "o verificador acorda as tarefas com serviço que o gatilho perdeu" "$(sched $J_STALE) $(sched $J_PIECE)" "5 seconds 10 seconds"
q "delete from private.collection_batch_refresh_pending_v1; delete from public.promob_import_batches; delete from private.piece_reference_files_v2" >/dev/null; set_old; tick
# 9b. contenção real: outra sessão segura a linha da tarefa no cron (lock_timeout de 500 ms da função)
JOBID=$(q "select jobid from cron.job where jobname='$J_STALE'")
( "${PSQL[@]}" -c "begin; select cron.alter_job(job_id := $JOBID, schedule := '30 seconds'); select pg_sleep(2.5); commit;" >/dev/null ) &
H=$!; sleep 0.5
T0=$(now_ms)
OUT=$("${PSQL[@]}" -c "insert into private.collection_batch_refresh_pending_v1(batch_id) values (gen_random_uuid())" 2>&1 || true)
MS=$(( $(now_ms) - T0 ))
wait $H
case "$OUT" in *"lock timeout"*) ok "linha do cron travada: acordar estoura o lock_timeout e vira WARNING";; *) fail "esperava WARNING de lock timeout: $OUT";; esac
[ "$MS" -ge 400 ] && [ "$MS" -lt 1500 ] && ok "quem grava esperou no máximo ~500 ms (lock_timeout da função), medido: ${MS} ms" || fail "espera fora do esperado: ${MS} ms"
eq "o serviço foi gravado" "$(q "select count(*) from private.collection_batch_refresh_pending_v1")" 1
eq "e a tarefa seguiu ociosa até o verificador" "$(mode $J_STALE)" "idle|on"
tick; eq "o verificador acordou" "$(sched $J_STALE)" "5 seconds"
q "delete from private.collection_batch_refresh_pending_v1" >/dev/null; set_old; tick

echo "=== 10. Corrida: serviço gravado enquanto o verificador decide (reconferência)"
# Alarga a janela: depois de avaliar o serviço da tarefa de snapshots, o verificador dorme 0,6 s
# antes de decidir; o gravador entra nesse intervalo, com a linha da tarefa travada pelo verificador.
"${PSQL[@]}" <<'SQL'
alter function private.job_cadence_has_work_v1(text) rename to job_cadence_has_work_orig_v1;
create function private.job_cadence_has_work_v1(p_jobname text) returns boolean language plpgsql stable security definer set search_path to 'pg_catalog' as $f$
declare r boolean;
begin
  r := private.job_cadence_has_work_orig_v1(p_jobname);
  if p_jobname = 'refresh-stale-collection-snapshots-v1' then perform pg_sleep(0.6); end if;
  return r;
end $f$;
SQL
q "insert into private.collection_batch_refresh_pending_v1(batch_id) values (gen_random_uuid())" >/dev/null   # acorda (rápida)
q "select private.drain_collection_batch_refresh_pending_v1(20)" >/dev/null
eq "preparo da corrida: tarefa rápida, sem serviço" "$(sched $J_STALE) $(q "select private.job_cadence_has_work_v1('$J_STALE')")" "5 seconds f"
set_old
( tick >/dev/null 2>&1 ) & TK=$!
sleep 0.25
"${PSQL[@]}" -c "begin; insert into private.collection_batch_refresh_pending_v1(batch_id) values (gen_random_uuid()); commit;" >/dev/null
wait $TK
eq "decidiu ocioso (o gatilho do gravador pulou a linha travada) e a reconferência, 1 s depois, viu o serviço e acordou" "$(events $J_STALE | sed 's/.* , //' ) $(sched $J_STALE)" "idle>fast:verificador_reconferencia 5 seconds"
"${PSQL[@]}" <<'SQL'
drop function private.job_cadence_has_work_v1(text);
alter function private.job_cadence_has_work_orig_v1(text) rename to job_cadence_has_work_v1;
SQL
q "delete from private.collection_batch_refresh_pending_v1" >/dev/null; set_old; tick

echo "=== 11. Trava da criação do gatilho (migração) e lock_timeout"
q "insert into public.promob_import_batches default values" >/dev/null
TRG="create or replace trigger job_cadence_wake_v1 after insert or update on public.promob_import_batches for each row execute function private.job_cadence_wake_trigger_v1('$J_STALE')"
( "${PSQL[@]}" -c "begin; $TRG; select pg_sleep(2.5); rollback;" >/dev/null ) & H=$!; sleep 0.6
T0=$(now_ms); q "select count(*) from public.promob_import_batches" >/dev/null; RD=$(( $(now_ms) - T0 ))
T0=$(now_ms); q "insert into public.promob_import_batches default values" >/dev/null; WR=$(( $(now_ms) - T0 ))
wait $H
[ "$RD" -lt 300 ] && ok "CREATE OR REPLACE TRIGGER não bloqueia leituras (SELECT levou ${RD} ms durante a trava)" || fail "leitura bloqueada: ${RD} ms"
[ "$WR" -gt 1500 ] && ok "gravações esperam o fim da transação da migração (INSERT esperou ${WR} ms; a migração real termina em milissegundos)" || fail "gravação não esperou: ${WR} ms"
q "delete from public.promob_import_batches" >/dev/null
# lock_timeout: uma gravação em andamento na tabela faz a migração desistir sem aplicar nada (transação única).
apply "$RB" >/dev/null
q "select pg_get_functiondef('private.job_cadence_has_work_v1(text)'::regprocedure)" > "$DIR/hw_apos_rb.txt"
q "insert into public.promob_import_batches default values" >/dev/null
( "${PSQL[@]}" -c "begin; update public.promob_import_batches set completed_parts = completed_parts + 1; select pg_sleep(3.5); rollback;" >/dev/null ) & H=$!; sleep 0.5
T0=$(now_ms); OUT=$("${PSQL[@]}" -1 -f "$MIG" 2>&1 || true); MS=$(( $(now_ms) - T0 ))
wait $H
case "$OUT" in *"lock timeout"*) ok "com gravação em curso a migração desiste pelo lock_timeout (${MS} ms) e não aplica nada";; *) fail "esperava lock timeout: $OUT";; esac
q "select pg_get_functiondef('private.job_cadence_has_work_v1(text)'::regprocedure)" | diff - "$DIR/hw_apos_rb.txt" >/dev/null && ok "atômica: a função não mudou nem o cadastro (transação única desfeita)" || fail "migração parcial"
eq "nenhuma tarefa nova cadastrada após a desistência" "$(q "select count(*) from private.job_cadence_v1 where jobname in ($NEW3)")" 0
q "delete from public.promob_import_batches" >/dev/null
apply "$MIG"; apply "$EN"
eq "reaplicada sem a gravação em curso" "$(q "select count(*) from private.job_cadence_v1 where jobname in ($NEW3) and enabled")" 3

echo "=== 12. Reversão"
# Uma tarefa ociosa e uma rápida na hora de reverter.
set_old; tick
q "select count(*) from cron.job where jobname in ($NEW3) and schedule in ('30 seconds','*/5 * * * *')" | grep -qx 3 || fail "preparo: três ociosas"
apply "$RB"
eq "cadência rápida de volta no cron" "$(q "select string_agg(schedule, ' ' order by jobname) from cron.job where jobname in ($NEW3)")" "30 seconds 10 seconds 5 seconds"
eq "gatilhos novos removidos" "$(q "select count(*) from pg_trigger where tgname='job_cadence_wake_v1' and tgrelid in ('private.collection_batch_refresh_pending_v1'::regclass,'public.promob_import_batches'::regclass,'private.piece_reference_files_v2'::regclass)")" 0
eq "tarefas novas fora do cadastro e do histórico" "$(q "select (select count(*) from private.job_cadence_v1 where jobname in ($NEW3)) || '/' || (select count(*) from private.job_cadence_events_v1 where jobname in ($NEW3))")" "0/0"
q "select pg_get_functiondef('private.job_cadence_has_work_v1(text)'::regprocedure)" | diff - "$DIR/has_work_antes.txt" >/dev/null && ok "job_cadence_has_work_v1 volta ao texto exato do despertador original" || fail "função diferente do original"
q "select t.matrix_all()" | diff - "$DIR/matriz_antes.txt" >/dev/null && ok "ramos antigos respondem como antes" || fail "ramo antigo mudou"
eq "despertador original intacto (6 tarefas ligadas, verificador agendado)" "$(q "select count(*) from private.job_cadence_v1 where enabled")/$(q "select count(*) from cron.job where jobname='leoflow-job-cadence-v1'")" "6/1"
# O despertador antigo ainda acorda: gatilho da fila de arquivos.
q "update private.job_cadence_v1 set last_activity_at = now() - interval '4 minutes'" >/dev/null; tick
q "insert into private.file_jobs_v1(state) values ('queued')" >/dev/null
eq "tarefas antigas seguem acordando pelos gatilhos originais" "$(sched leoflow-file-jobs-v1-0)" "2 seconds"
q "delete from private.file_jobs_v1" >/dev/null
apply "$RB"; ok "reversão idempotente (segunda execução sem erro)"
apply "$MIG"; apply "$EN"
eq "reinstala depois de reverter" "$(q "select count(*) from private.job_cadence_v1 where jobname in ($NEW3) and enabled")" 3
q "select jobname, mode from private.job_cadence_v1 where jobname in ($NEW3) order by 1" >/dev/null

echo "=== 13. Custo do gatilho em promob_import_batches (UPDATE de 1 linha por transação, pgbench)"
q "delete from public.promob_import_batches; insert into public.promob_import_batches default values; update private.job_cadence_v1 set mode='fast', last_activity_at = clock_timestamp()" >/dev/null
q "update cron.job set schedule='5 seconds' where jobname='$J_STALE'" >/dev/null
cat > "$DIR/upd.sql" <<'SQL'
update public.promob_import_batches set completed_parts = completed_parts + 1;
SQL
bench() { "$BIN/pgbench" -n -f "$DIR/upd.sql" -c 1 -T 4 -h "$DIR" -p "$PORT" -U postgres postgres | awk '/latency average/{print $4}'; }
for v in a b c; do
  q "alter table public.promob_import_batches disable trigger job_cadence_wake_v1" >/dev/null; SEM=$(bench)
  q "alter table public.promob_import_batches enable trigger job_cadence_wake_v1" >/dev/null; COM=$(bench)
  q "update private.job_cadence_v1 set enabled=false where jobname='$J_STALE'" >/dev/null; DESL=$(bench)
  q "update private.job_cadence_v1 set enabled=true, mode='fast', last_activity_at=clock_timestamp() where jobname='$J_STALE'" >/dev/null
  echo "  rodada $v: sem gatilho ${SEM} ms | com gatilho (tarefa ligada) ${COM} ms | com gatilho (tarefa desligada) ${DESL} ms por UPDATE"
done

echo "=== 14. Escala do verificador (checagem de serviço dos snapshots com muitos lotes)"
q "delete from public.promob_import_batches" >/dev/null
q "alter table public.promob_import_batches disable trigger job_cadence_wake_v1" >/dev/null
q "insert into public.promob_import_batches(progress_percent) select 100 from generate_series(1,20000)" >/dev/null
q "insert into private.collection_shared_batch_stage_snapshots(pcp_import_batch_id, step_code, source_batch_updated_at) select id, 'corte', collection_snapshot_updated_at from public.promob_import_batches" >/dev/null
q "analyze public.promob_import_batches; analyze private.collection_shared_batch_stage_snapshots" >/dev/null
bench_hw() { q "do \$\$ declare t timestamptz := clock_timestamp(); b boolean; begin for i in 1..10 loop b := private.job_cadence_has_work_v1('$J_STALE'); end loop; raise notice '%', round(extract(epoch from clock_timestamp() - t) * 100, 1); end \$\$" 2>&1 | sed 's/.*NOTICE:  //'; }
echo "  20.000 lotes concluídos, todos com snapshot em dia: $(bench_hw) ms por checagem"
q "update public.promob_import_batches set progress_percent = 50" >/dev/null
q "delete from private.collection_shared_batch_stage_snapshots; insert into private.collection_shared_batch_stage_snapshots(pcp_import_batch_id, step_code, source_batch_updated_at) select id, 'corte', collection_snapshot_updated_at from public.promob_import_batches; analyze public.promob_import_batches; analyze private.collection_shared_batch_stage_snapshots" >/dev/null
echo "  20.000 lotes abertos, todos com snapshot em dia: $(bench_hw) ms por checagem"
q "delete from public.promob_import_batches; delete from private.collection_shared_batch_stage_snapshots; alter table public.promob_import_batches enable trigger job_cadence_wake_v1" >/dev/null

echo "=== 15. Reversão completa do despertador (ordem correta: a nova, depois a original)"
apply "$RB" >/dev/null
apply "$RB0" >/dev/null
eq "tabelas do despertador removidas" "$(q "select to_regclass('private.job_cadence_v1') is null")" t
q "select jobname, schedule from cron.job where jobname <> 'leoflow-job-cadence-v1' order by 1" | diff - "$DIR/cron_inicial.txt" >/dev/null && ok "todas as 12 tarefas de volta à cadência original do cron; verificador removido" || fail "cron diferente do inicial"
eq "verificador removido do cron" "$(q "select count(*) from cron.job where jobname='leoflow-job-cadence-v1'")" 0

echo "=== 16. Casos de borda em bancos separados (sem pg_cron, sem o despertador original, ordem de reversão, cadastro com tarefa já ociosa)"
DBP() { "$BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$DIR" -p "$PORT" -U postgres -d "$1" "${@:2}"; }
newdb() { "$BIN/createdb" -h "$DIR" -p "$PORT" -U postgres "$1"; DBP "$1" -f "$ROOT/tests/job-cadence/schema.sql" >/dev/null; }
# 16a. desenvolvimento local sem a extensão pg_cron: nada de cadastro, mas as funções e gatilhos instalam
newdb nocron
DBP nocron -c "delete from pg_extension where extname='pg_cron'" >/dev/null
DBP nocron -f "$MIG0" >/dev/null 2>&1; DBP nocron -f "$EN0" >/dev/null
DBP nocron -1 -f "$MIG" >/dev/null; DBP nocron -1 -f "$EN" >/dev/null
eq "sem pg_cron: migração aplica sem erro, nada cadastrado" "$(DBP nocron -A -t -c "select count(*) from private.job_cadence_v1")" 0
eq "sem pg_cron: gatilhos e função instalados" "$(DBP nocron -A -t -c "select count(*) from pg_trigger where tgname='job_cadence_wake_v1' and tgrelid in ('public.promob_import_batches'::regclass,'private.piece_reference_files_v2'::regclass,'private.collection_batch_refresh_pending_v1'::regclass)")" 3
DBP nocron -A -t -c "insert into public.promob_import_batches default values; insert into private.collection_batch_refresh_pending_v1(batch_id) values (gen_random_uuid())" >/dev/null && ok "sem pg_cron: os gravadores continuam gravando com os gatilhos instalados"
DBP nocron -1 -f "$RB" >/dev/null && ok "sem pg_cron: reversão roda"
# 16b. sem o despertador original
newdb semdesp
OUT=$(DBP semdesp -1 -f "$MIG" 2>&1 || true)
case "$OUT" in *"Aplique antes 20261202150000"*) ok "sem o despertador original: a migração para com a mensagem 'Aplique antes 20261202150000...'";; *) fail "esperava a mensagem de pré-requisito: $OUT";; esac
eq "e não deixa nada pela metade" "$(DBP semdesp -A -t -c "select to_regprocedure('private.job_cadence_has_work_v1(text)') is null")" t
# 16c. ordem de reversão: a original primeiro falha por causa dos gatilhos novos (e nada muda, transação única)
newdb ordem
DBP ordem -A -t -c "select cron.schedule('$J_STALE','5 seconds','x'), cron.schedule('$J_PIECE','10 seconds','x'), cron.schedule('$J_COMPACT','30 seconds','x')" >/dev/null
DBP ordem -f "$MIG0" >/dev/null 2>&1; DBP ordem -f "$EN0" >/dev/null; DBP ordem -1 -f "$MIG" >/dev/null; DBP ordem -1 -f "$EN" >/dev/null
OUT=$(DBP ordem -1 -f "$RB0" 2>&1 || true)
case "$OUT" in *"depend on it"*|*"depende"*|*"other objects depend"*) ok "reversão original ANTES da nova falha (gatilhos novos dependem da função): a ordem importa";; *) fail "esperava erro de dependência: $OUT";; esac
eq "e a falha não desfaz nada (transação única)" "$(DBP ordem -A -t -c "select count(*) from private.job_cadence_v1")" 3
DBP ordem -1 -f "$RB" >/dev/null; DBP ordem -1 -f "$RB0" >/dev/null && ok "ordem certa (nova, depois original): tudo removido"
# 16d. tarefa já na cadência ociosa na hora do cadastro: não cadastra (a rápida seria perdida)
newdb ociosa
DBP ociosa -A -t -c "select cron.schedule('$J_STALE','30 seconds','x'), cron.schedule('$J_PIECE','10 seconds','x'), cron.schedule('$J_COMPACT','30 seconds','x')" >/dev/null
DBP ociosa -f "$MIG0" >/dev/null 2>&1; DBP ociosa -1 -f "$MIG" >/dev/null
eq "tarefa já em '30 seconds' (= ociosa) não é cadastrada; as outras duas sim" "$(DBP ociosa -A -t -c "select string_agg(jobname, ',' order by jobname) from private.job_cadence_v1")" "compact_consultation_revisions_v2,leoflow-piece-reference-index-v2"
# 16e. despertador original instalado, mas falta uma das filas (a de atualização de lotes existe em produção, mas nenhuma migração do repositório a cria)
for fila in "private.collection_batch_refresh_pending_v1" "private.piece_reference_files_v2"; do
  nome=${fila#private.}
  newdb "semfila_$nome"
  DBP "semfila_$nome" -f "$MIG0" >/dev/null 2>&1; DBP "semfila_$nome" -f "$EN0" >/dev/null
  DBP "semfila_$nome" -c "drop table $fila cascade" >/dev/null
  OUT=$(DBP "semfila_$nome" -1 -f "$MIG" 2>&1 || true)
  case "$OUT" in *"Faltam as filas"*) ok "sem $nome: a migração para com a mensagem 'Faltam as filas ...'";; *) fail "esperava a mensagem de fila ausente ($nome): $OUT";; esac
  eq "sem $nome: nada pela metade (função e cadastro intactos, nenhum gatilho novo)" "$(DBP "semfila_$nome" -A -t -c "select (select count(*) from private.job_cadence_v1 where jobname in ('$J_STALE','$J_PIECE','$J_COMPACT')) || '/' || (select count(*) from pg_trigger where tgname='job_cadence_wake_v1' and tgrelid='public.promob_import_batches'::regclass) || '/' || (position('$J_COMPACT' in pg_get_functiondef('private.job_cadence_has_work_v1(text)'::regprocedure)))")" "0/0/0"
done

echo "RESULTADO: todos os cenários passaram."
