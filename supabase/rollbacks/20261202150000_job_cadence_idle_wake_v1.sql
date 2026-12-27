-- Desfaz 20261202150000_job_cadence_idle_wake_v1.sql e 20261202150100_job_cadence_idle_wake_enable_v1.sql:
-- devolve a cadência rápida a todas as tarefas, remove gatilhos, verificador,
-- funções e tabelas do despertador.
set local lock_timeout = '3s';

do $rollback$
declare
  r record;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and to_regclass('private.job_cadence_v1') is not null then
    for r in execute $q$
      select j.jobid, c.fast_schedule
        from private.job_cadence_v1 c
        join cron.job j on j.jobname = c.jobname and j.username = 'postgres'
       where j.schedule is distinct from c.fast_schedule
    $q$ loop
      execute 'select cron.alter_job(job_id := $1, schedule := $2)' using r.jobid, r.fast_schedule;
    end loop;
    if exists (select 1 from cron.job where jobname = 'leoflow-job-cadence-v1' and username = 'postgres') then
      perform cron.unschedule('leoflow-job-cadence-v1');
    end if;
  end if;
end
$rollback$;

drop trigger if exists job_cadence_wake_v1 on private.file_jobs_v1;
drop trigger if exists job_cadence_wake_v1 on private.production_realtime_counter_deltas_v1;
drop trigger if exists job_cadence_wake_v1 on private.external_packaging_imports;
drop trigger if exists job_cadence_wake_v1 on private.production_refresh_config_v1;

drop procedure if exists private.job_cadence_tick_v1();
drop function if exists private.job_cadence_recheck_v1(text[]);
drop function if exists private.job_cadence_decide_v1();
drop function if exists private.job_cadence_wake_trigger_v1();
drop function if exists private.job_cadence_wake_v1(text[], text);
drop function if exists private.job_cadence_apply_v1(text, text, text);
drop function if exists private.job_cadence_has_work_v1(text);

drop table if exists private.job_cadence_events_v1;
drop table if exists private.job_cadence_v1;
