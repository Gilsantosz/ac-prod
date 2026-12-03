-- Desfaz 20261203040000_oee_alerts_run_on_change_v1.sql: as duas tarefas voltam
-- aos comandos de antes (recalcular e conferir a cada minuto, sempre).
set local lock_timeout = '3s';

do $jobs$
declare
  v_jobid bigint;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;
  execute $q$select jobid from cron.job where jobname = 'atualiza_oee_minuto' and username = 'postgres'$q$ into v_jobid;
  if v_jobid is not null then
    execute 'select cron.alter_job(job_id := $1, command := $2)'
      using v_jobid, 'REFRESH MATERIALIZED VIEW CONCURRENTLY public.ciclos_observados; REFRESH MATERIALIZED VIEW CONCURRENTLY public.oee_tempo_real;';
  end if;
  v_jobid := null;
  execute $q$select jobid from cron.job where jobname = 'mes-alert-completion-sync-v1' and username = 'postgres'$q$ into v_jobid;
  if v_jobid is not null then
    execute 'select cron.alter_job(job_id := $1, command := $2)'
      using v_jobid, 'SET statement_timeout=''8s''; SET lock_timeout=''1s''; SELECT private.reconcile_mes_completion_alerts_v1(250);';
  end if;
end
$jobs$;

drop function if exists private.reconcile_mes_completion_alerts_if_changed_v1(integer);
drop function if exists private.refresh_oee_if_changed_v1();
drop function if exists private.table_change_fingerprint_v1(regclass[]);
drop table if exists private.mes_alert_sync_guard_v1;
drop table if exists private.oee_refresh_guard_v1;
