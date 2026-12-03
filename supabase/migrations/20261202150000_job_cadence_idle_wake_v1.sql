-- Tarefas frequentes do pg_cron: cadência rápida só quando há serviço ("despertador").
--
-- Medição (pg_cron e pg_stat_statements, 29/11 a 02/12/2026, plano Micro):
-- * Quatro tarefas rodavam a cada 2 s (1.800 execuções por hora cada uma) e
--   os slots 1 e 2 da fila de arquivos a cada 15 s.
-- * Serviço real no período: contadores em tempo real 2 vezes em 4 dias; fila
--   de arquivos ~14 trabalhos por dia; conclusão administrativa 3 em 7 dias;
--   aviso por setor nenhum (private.production_refresh_config_v1.enabled = false).
-- * Cada execução abre um processo novo no banco (cron.use_background_workers =
--   off) e grava cron.job_run_details. As tarefas agendadas e esse registro
--   respondiam por ~85% de toda a escrita em disco (WAL); as telas, por ~4%.
--
-- Como funciona:
-- * O verificador (leoflow-job-cadence-v1, a cada minuto) passa a tarefa para a
--   cadência ociosa quando a fila dela está vazia há 3 minutos: 30 s para as
--   tarefas de 2 s e 1 min para os slots 1 e 2 da fila de arquivos.
-- * Quando entra serviço, um gatilho na própria fila devolve a tarefa à
--   cadência rápida na mesma transação (cron.alter_job). A tarefa não espera o
--   verificador, então as atualizações continuam no mesmo tempo de hoje.
-- * A cadência ociosa continua processando a fila: é a rede de segurança caso
--   algum aviso se perca. Nenhum serviço é descartado.
-- * O gatilho nunca interrompe quem gravou o serviço: qualquer falha vira
--   WARNING e a cadência ociosa processa a fila.
-- * Para mudar a cadência rápida dessas tarefas, altere fast_schedule em
--   private.job_cadence_v1 (ou desligue o despertador da tarefa). Ao entrar em
--   modo ocioso, o verificador guarda a cadência vigente do cron como rápida.
--
-- Esta migração instala tudo DESLIGADO (enabled = false): nada muda até
-- 20261202150100_job_cadence_idle_wake_enable_v1.sql.
-- Desligar sem reverter: update private.job_cadence_v1 set enabled = false;
-- (até 1 min depois, todas voltam à cadência rápida).
-- Reversão completa: supabase/rollbacks/20261202150000_job_cadence_idle_wake_v1.sql

set local lock_timeout = '3s';

create table if not exists private.job_cadence_v1 (
  jobname text primary key,
  fast_schedule text not null,
  idle_schedule text not null,
  mode text not null default 'fast' check (mode in ('fast', 'idle')),
  enabled boolean not null default false,
  last_activity_at timestamptz not null default clock_timestamp(),
  changed_at timestamptz not null default clock_timestamp()
);
comment on table private.job_cadence_v1 is
  'Despertador do pg_cron: tarefas frequentes ficam na cadência ociosa com a fila vazia e voltam à rápida quando entra serviço.';

create table if not exists private.job_cadence_events_v1 (
  id bigint generated always as identity primary key,
  jobname text not null,
  from_mode text,
  to_mode text not null,
  reason text not null,
  at timestamptz not null default clock_timestamp()
);
create index if not exists job_cadence_events_v1_at on private.job_cadence_events_v1 (at);
comment on table private.job_cadence_events_v1 is
  'Trocas de cadência do despertador (guardadas por 14 dias).';

alter table private.job_cadence_v1 enable row level security;
alter table private.job_cadence_events_v1 enable row level security;
revoke all on table private.job_cadence_v1, private.job_cadence_events_v1 from public, anon, authenticated;

-- Existe serviço para a tarefa? Precisa ser barato: roda no verificador.
create or replace function private.job_cadence_has_work_v1(p_jobname text)
returns boolean
language plpgsql
stable
security definer
set search_path to 'pg_catalog'
as $fn$
begin
  if p_jobname like 'leoflow-file-jobs-v1-%' then
    -- Mesmos estados de private.process_file_job_v1 (índice file_jobs_v1_ready).
    -- Inclui trabalhos aguardando nova tentativa: a tarefa segue rápida até a fila esvaziar.
    return exists (
      select 1 from private.file_jobs_v1
       where state in ('queued', 'waiting_pcp', 'recoverable', 'validating', 'processing'));
  elsif p_jobname = 'flush_production_realtime_counter_deltas_v1' then
    return exists (select 1 from private.production_realtime_counter_deltas_v1);
  elsif p_jobname = 'admin-batch-completion-worker-v1' then
    return exists (
      select 1 from private.external_packaging_imports
       where source_kind = 'admin_confirmation' and state = 'applying');
  elsif p_jobname = 'production-refresh-v1' then
    -- Com o aviso por setor ligado, a tarefa fica sempre rápida, como hoje.
    return coalesce((select c.enabled from private.production_refresh_config_v1 c where c.id), false);
  end if;
  -- Tarefa desconhecida: nunca deixar ociosa.
  return true;
end
$fn$;

-- Troca a cadência de uma tarefa. Quem chama já segura a linha (FOR UPDATE).
create or replace function private.job_cadence_apply_v1(p_jobname text, p_mode text, p_reason text)
returns void
language plpgsql
security definer
set search_path to 'pg_catalog'
as $fn$
declare
  v_row private.job_cadence_v1;
  v_jobid bigint;
  v_current text;
  v_fast text;
  v_target text;
begin
  select * into v_row from private.job_cadence_v1 where jobname = p_jobname;
  if not found or v_row.mode = p_mode then
    return;
  end if;
  select j.jobid, j.schedule into v_jobid, v_current
    from cron.job j
   where j.jobname = p_jobname and j.username = 'postgres'
   order by j.jobid
   limit 1;
  if v_jobid is null then
    return;
  end if;
  v_fast := v_row.fast_schedule;
  if p_mode = 'idle' then
    -- Guarda a cadência rápida vigente, inclusive se uma migração a alterou.
    if v_current is distinct from v_row.idle_schedule then
      v_fast := v_current;
    end if;
    v_target := v_row.idle_schedule;
  else
    v_target := v_fast;
  end if;
  if v_current is distinct from v_target then
    perform cron.alter_job(job_id := v_jobid, schedule := v_target);
  end if;
  update private.job_cadence_v1
     set mode = p_mode, fast_schedule = v_fast, changed_at = clock_timestamp()
   where jobname = p_jobname;
  insert into private.job_cadence_events_v1 (jobname, from_mode, to_mode, reason)
  values (p_jobname, v_row.mode, p_mode, p_reason);
end
$fn$;

-- Acorda as tarefas (cadência rápida) e registra atividade no máximo 1 vez por minuto.
create or replace function private.job_cadence_wake_v1(p_jobs text[], p_reason text default 'gatilho')
returns void
language plpgsql
security definer
set search_path to 'pg_catalog'
set lock_timeout to '500ms'
as $fn$
declare
  r record;
begin
  -- Caminho comum: tarefa já rápida e com atividade registrada há menos de 1 min.
  if not exists (
    select 1 from private.job_cadence_v1 c
     where c.jobname = any (p_jobs) and c.enabled
       and (c.mode = 'idle' or c.last_activity_at < clock_timestamp() - interval '1 minute')
  ) then
    return;
  end if;
  -- SKIP LOCKED: nunca espera por outra transação. Se outra já está acordando
  -- a tarefa, esta segue; o verificador e a cadência ociosa cobrem o resto.
  for r in
    select c.jobname, c.mode
      from private.job_cadence_v1 c
     where c.jobname = any (p_jobs) and c.enabled
       and (c.mode = 'idle' or c.last_activity_at < clock_timestamp() - interval '1 minute')
     order by c.jobname
       for update skip locked
  loop
    if r.mode = 'idle' then
      perform private.job_cadence_apply_v1(r.jobname, 'fast', p_reason);
    end if;
    update private.job_cadence_v1 set last_activity_at = clock_timestamp() where jobname = r.jobname;
  end loop;
end
$fn$;

-- Gatilho das filas: nunca interrompe quem gravou o serviço.
create or replace function private.job_cadence_wake_trigger_v1()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog'
as $fn$
begin
  begin
    perform private.job_cadence_wake_v1(tg_argv, 'gatilho:' || tg_table_name);
  exception when others then
    raise warning 'job_cadence_wake_trigger_v1 (%): % (%)', tg_table_name, sqlerrm, sqlstate;
  end;
  return null;
end
$fn$;

-- Decisão do verificador. Devolve as tarefas que acabaram de ficar ociosas.
create or replace function private.job_cadence_decide_v1()
returns text[]
language plpgsql
security definer
set search_path to 'pg_catalog'
set lock_timeout to '2s'
as $fn$
declare
  r private.job_cadence_v1;
  v_idled text[] := '{}';
begin
  for r in select * from private.job_cadence_v1 order by jobname for update skip locked loop
    begin
      if not r.enabled then
        -- Desligado: devolve a cadência rápida e não mexe mais na tarefa.
        if r.mode = 'idle' then
          perform private.job_cadence_apply_v1(r.jobname, 'fast', 'desligado');
        end if;
      elsif private.job_cadence_has_work_v1(r.jobname) then
        update private.job_cadence_v1 set last_activity_at = clock_timestamp() where jobname = r.jobname;
        if r.mode = 'idle' then
          perform private.job_cadence_apply_v1(r.jobname, 'fast', 'verificador_encontrou_servico');
        end if;
      elsif r.mode = 'fast' and r.last_activity_at < clock_timestamp() - interval '3 minutes' then
        perform private.job_cadence_apply_v1(r.jobname, 'idle', 'fila_vazia_3_min');
        v_idled := v_idled || r.jobname;
      end if;
    exception when others then
      -- Uma tarefa com problema não impede a decisão das demais.
      raise warning 'job_cadence_decide_v1 (%): % (%)', r.jobname, sqlerrm, sqlstate;
    end;
  end loop;
  delete from private.job_cadence_events_v1 where at < clock_timestamp() - interval '14 days';
  return v_idled;
end
$fn$;

-- Reconfere, após a confirmação, as tarefas que ficaram ociosas: cobre o
-- serviço gravado por transações que leram o modo rápido pouco antes da troca.
create or replace function private.job_cadence_recheck_v1(p_jobs text[])
returns void
language plpgsql
security definer
set search_path to 'pg_catalog'
as $fn$
declare
  j text;
begin
  foreach j in array coalesce(p_jobs, '{}'::text[]) loop
    begin
      if private.job_cadence_has_work_v1(j) then
        perform private.job_cadence_wake_v1(array[j], 'verificador_reconferencia');
      end if;
    exception when others then
      raise warning 'job_cadence_recheck_v1 (%): % (%)', j, sqlerrm, sqlstate;
    end;
  end loop;
end
$fn$;

-- Verificador. Procedimento sem SECURITY DEFINER e sem SET para poder confirmar
-- (COMMIT) entre a decisão e a reconferência; o pg_cron o executa como postgres.
create or replace procedure private.job_cadence_tick_v1()
language plpgsql
as $fn$
declare
  v_idled text[];
begin
  v_idled := private.job_cadence_decide_v1();
  commit;
  if coalesce(cardinality(v_idled), 0) > 0 then
    perform pg_catalog.pg_sleep(1);
    perform private.job_cadence_recheck_v1(v_idled);
    commit;
  end if;
end
$fn$;

revoke all on function private.job_cadence_has_work_v1(text) from public, anon, authenticated;
revoke all on function private.job_cadence_apply_v1(text, text, text) from public, anon, authenticated;
revoke all on function private.job_cadence_wake_v1(text[], text) from public, anon, authenticated;
revoke all on function private.job_cadence_wake_trigger_v1() from public, anon, authenticated;
revoke all on function private.job_cadence_decide_v1() from public, anon, authenticated;
revoke all on function private.job_cadence_recheck_v1(text[]) from public, anon, authenticated;
revoke all on procedure private.job_cadence_tick_v1() from public, anon, authenticated;

-- Gatilhos: acordam a tarefa no instante em que entra serviço na fila dela.
drop trigger if exists job_cadence_wake_v1 on private.file_jobs_v1;
create trigger job_cadence_wake_v1
  after insert or update of state, next_attempt_at on private.file_jobs_v1
  for each row
  when (new.state in ('queued', 'waiting_pcp', 'recoverable', 'validating', 'processing'))
  execute function private.job_cadence_wake_trigger_v1(
    'leoflow-file-jobs-v1-0', 'leoflow-file-jobs-v1-1', 'leoflow-file-jobs-v1-2');

drop trigger if exists job_cadence_wake_v1 on private.production_realtime_counter_deltas_v1;
create trigger job_cadence_wake_v1
  after insert on private.production_realtime_counter_deltas_v1
  for each statement
  execute function private.job_cadence_wake_trigger_v1('flush_production_realtime_counter_deltas_v1');

drop trigger if exists job_cadence_wake_v1 on private.external_packaging_imports;
create trigger job_cadence_wake_v1
  after insert or update of state, source_kind on private.external_packaging_imports
  for each row
  when (new.source_kind = 'admin_confirmation' and new.state = 'applying')
  execute function private.job_cadence_wake_trigger_v1('admin-batch-completion-worker-v1');

drop trigger if exists job_cadence_wake_v1 on private.production_refresh_config_v1;
create trigger job_cadence_wake_v1
  after insert or update on private.production_refresh_config_v1
  for each row
  when (new.enabled)
  execute function private.job_cadence_wake_trigger_v1('production-refresh-v1');

-- Cadastro (cadência rápida = a vigente no cron) e verificador a cada minuto.
do $cadence$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;
  execute $q$
    insert into private.job_cadence_v1 (jobname, fast_schedule, idle_schedule)
    select j.jobname, j.schedule, v.idle_schedule
      from (values
        ('leoflow-file-jobs-v1-0', '30 seconds'),
        ('leoflow-file-jobs-v1-1', '* * * * *'),
        ('leoflow-file-jobs-v1-2', '* * * * *'),
        ('flush_production_realtime_counter_deltas_v1', '30 seconds'),
        ('admin-batch-completion-worker-v1', '30 seconds'),
        ('production-refresh-v1', '30 seconds')
      ) v(jobname, idle_schedule)
      join cron.job j on j.jobname = v.jobname and j.username = 'postgres'
    on conflict (jobname) do nothing
  $q$;
  execute $q$select cron.schedule('leoflow-job-cadence-v1', '* * * * *', 'CALL private.job_cadence_tick_v1()')$q$;
end
$cadence$;
