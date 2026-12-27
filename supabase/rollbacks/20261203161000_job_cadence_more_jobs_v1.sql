-- Desfaz 20261203161000_job_cadence_more_jobs_v1.sql e
-- 20261203161100_job_cadence_more_jobs_enable_v1.sql: devolve a cadência rápida
-- às três tarefas, remove os gatilhos novos, tira as tarefas do cadastro e
-- restaura job_cadence_has_work_v1 com os quatro ramos originais.
-- O despertador de 20261202150000 continua instalado e ligado.
--
-- Ordem: rode esta reversão ANTES da de 20261202150000 (ela apaga a função dos
-- gatilhos; com estes gatilhos ainda instalados o DROP FUNCTION falharia).
-- Idempotente: pode ser executada de novo sem efeito.
set local lock_timeout = '3s';

-- 1. Cadência rápida de volta no cron, antes de tirar as tarefas do cadastro.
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
       where c.jobname in ('refresh-stale-collection-snapshots-v1',
                           'leoflow-piece-reference-index-v2',
                           'compact_consultation_revisions_v2')
         and j.schedule is distinct from c.fast_schedule
    $q$ loop
      execute 'select cron.alter_job(job_id := $1, schedule := $2)' using r.jobid, r.fast_schedule;
    end loop;
  end if;
end
$rollback$;

-- 2. Gatilhos. DROP TRIGGER pega ACCESS EXCLUSIVE: enquanto espera, até as
-- leituras de promob_import_batches ficam na fila. Espera máxima de 1 s; se
-- estourar, nada é desfeito: rode de novo (fora de rajadas de coleta).
set local lock_timeout = '1s';
drop trigger if exists job_cadence_wake_v1 on private.collection_batch_refresh_pending_v1;
drop trigger if exists job_cadence_wake_v1 on public.promob_import_batches;
drop trigger if exists job_cadence_wake_v1 on private.piece_reference_files_v2;

-- 3. Cadastro e histórico das três tarefas.
do $rollback$
begin
  if to_regclass('private.job_cadence_v1') is not null then
    delete from private.job_cadence_v1
     where jobname in ('refresh-stale-collection-snapshots-v1',
                       'leoflow-piece-reference-index-v2',
                       'compact_consultation_revisions_v2');
  end if;
  if to_regclass('private.job_cadence_events_v1') is not null then
    delete from private.job_cadence_events_v1
     where jobname in ('refresh-stale-collection-snapshots-v1',
                       'leoflow-piece-reference-index-v2',
                       'compact_consultation_revisions_v2');
  end if;
end
$rollback$;

-- 4. Função de serviço: só os quatro ramos de 20261202150000 (corpo sem recuo, idêntico ao original).
do $rollback$
begin
  if to_regprocedure('private.job_cadence_has_work_v1(text)') is not null then
    execute $f$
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
$fn$
    $f$;
    revoke all on function private.job_cadence_has_work_v1(text) from public, anon, authenticated;
  end if;
end
$rollback$;
