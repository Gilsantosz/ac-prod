-- Despertador do pg_cron: mais três tarefas frequentes (snapshots de lotes,
-- índice de referências de peças e compactação de revisões de consulta).
-- Continuação de 20261202150000_job_cadence_idle_wake_v1.sql (leia-a antes).
--
-- Medição (pg_cron, pg_stat_statements e contagens, 29/11 a 03/12/2026, plano Micro):
-- * Cada execução do pg_cron abre um processo novo e grava 5 comandos em
--   cron.job_run_details (~1,2 KB de WAL por execução, medido em pg_stat_statements).
-- * refresh-stale-collection-snapshots-v1 (a cada 5 s, 717 execuções/h): 63.337
--   chamadas em 3,7 dias, 9,3 ms em média, todas vazias exceto ~376 atualizações
--   de lote (2.632 gravações em collection_shared_batch_stage_snapshots / 7 passos
--   por lote; teto, pois o caminho do trabalhador de projeção também grava ali):
--   <= 0,6% das execuções tiveram serviço. A checagem de serviço custa 1,1 ms.
-- * leoflow-piece-reference-index-v2 (a cada 10 s, 359 execuções/h): a tabela
--   private.piece_reference_files_v2 está vazia (nenhuma linha, nenhuma inserção
--   desde 29/11). 100% das execuções vazias. A checagem custa 0,2 ms (índice
--   parcial piece_references_queue_v2).
-- * compact_consultation_revisions_v2 (a cada 30 s, 120 execuções/h): 70 de ~3.000
--   execuções em 25 h passaram de 30 ms (~2,3%); as demais têm mediana de 5,7 ms
--   (fila vazia). As revisões chegam em rajadas (60.321 linhas em 3,7 dias).
--
-- Como funciona (mesma mecânica do despertador original):
-- * O verificador (leoflow-job-cadence-v1, a cada minuto) passa a tarefa para a
--   cadência ociosa quando não há serviço há 3 minutos e a devolve à cadência
--   rápida assim que encontra serviço.
-- * Gatilhos nas filas acordam a tarefa na mesma transação de quem grava o serviço
--   (em 13 das 16 trocas medidas em produção em 02 e 03/12 a tarefa rodou de 0,1
--   a 0,8 s depois; nas outras 3 esperou 2,5 s e 5 s, no máximo um intervalo da
--   cadência rápida); a tarefa não espera o verificador, então as atualizações
--   continuam no mesmo tempo de hoje.
-- * O gatilho nunca interrompe quem gravou: qualquer falha vira WARNING e a
--   cadência ociosa + o verificador processam a fila. Nenhum serviço é descartado.
--
--   Tarefa                                  Rápida  Ociosa     Acorda por
--   refresh-stale-collection-snapshots-v1   5 s     30 s       gatilho em collection_batch_refresh_pending_v1
--                                                              (INSERT) e em promob_import_batches (INSERT/UPDATE)
--   leoflow-piece-reference-index-v2        10 s    30 s       gatilho em piece_reference_files_v2
--                                                              (state passa a 'queued')
--   compact_consultation_revisions_v2       30 s    */5 min    só o verificador (até 1 min)
--
-- * refresh-stale...: tem serviço se há pendência em collection_batch_refresh_pending_v1
--   OU algum lote com progresso < 100 (ou contexto ativo) sem snapshot do mesmo
--   collection_snapshot_updated_at, as duas fontes de private.drain_collection_batch_refresh_pending_v1
--   e private.refresh_stale_collection_batch_snapshots_v1. Todo UPDATE em
--   promob_import_batches regrava collection_snapshot_updated_at (gatilho
--   trg_collection_batch_revision), por isso o gatilho de acordar fica nessa tabela.
--   Não há gatilho em production_cell_active_contexts: ele roda no caminho da
--   coleta (decisão) e só encurtaria de até 30 s para ~1 s o caso raro de um lote
--   concluído voltar a ter contexto ativo; esse caso fica com a cadência ociosa
--   (30 s) ou o verificador (até 1 min).
-- * compact_...: é só limpeza. private.consultation_revision_value_v2 soma
--   revisão gravada + contagem das pendências (consultation_revision_deltas_v2),
--   então atrasar a compactação não muda nenhum resultado. A fila recebe linhas
--   de gatilhos de várias tabelas, inclusive do caminho da coleta (production_pieces);
--   um gatilho extra ali custaria mais do que a economia, então não há gatilho:
--   o verificador acorda a tarefa em até 1 min e ela roda de imediato.
--
-- NÃO ENTRAM (decisão deliberada; ver o relatório desta mudança):
-- * run-collection-v3-decision, run-collection-v3-projection e
--   run-process-collection-inbox (15 s, 240 execuções/h cada): são a rede de
--   segurança do caminho das bipagens e ficam como estão. Acordá-las exigiria um
--   gatilho na transação da própria bipagem (fila pgmq / coletas_producao); se
--   esse acordar falhasse (linha do cron travada, outra transação acordando a
--   mesma tarefa e desfazendo), a mensagem esperaria a cadência ociosa (30 s) em
--   vez de 15 s, justamente quando o caminho principal também falhou. Acordar
--   também faz a tarefa rodar logo (em geral 0,1 a 0,8 s depois), e o wake_* dela
--   pode abrir um segundo trabalhador HTTP para a mesma mensagem. A economia (~360 execuções/h,
--   ~0,5 MB/h de WAL) não paga esse risco.
--
-- Esta migração instala tudo DESLIGADO (enabled = false): nada muda até
-- 20261203161100_job_cadence_more_jobs_enable_v1.sql. Os gatilhos ficam
-- inertes enquanto a tarefa estiver desligada (chamada barata, nenhuma gravação).
-- Desligar sem reverter:
--   update private.job_cadence_v1 set enabled = false
--    where jobname in ('refresh-stale-collection-snapshots-v1',
--      'leoflow-piece-reference-index-v2', 'compact_consultation_revisions_v2');
--   (até 1 min depois, as três voltam à cadência rápida.)
-- Reversão completa: supabase/rollbacks/20261203161000_job_cadence_more_jobs_v1.sql
-- (rode-a ANTES da reversão de 20261202150000, que apaga a função dos gatilhos).

set local lock_timeout = '3s';

-- Pré-requisito: o despertador original precisa estar instalado.
do $guard$
begin
  if to_regclass('private.job_cadence_v1') is null
     or to_regprocedure('private.job_cadence_wake_trigger_v1()') is null then
    raise exception 'Aplique antes 20261202150000_job_cadence_idle_wake_v1.sql (despertador do pg_cron).';
  end if;
  if to_regclass('private.collection_batch_refresh_pending_v1') is null
     or to_regclass('public.promob_import_batches') is null
     or to_regclass('private.piece_reference_files_v2') is null then
    raise exception 'Faltam as filas (collection_batch_refresh_pending_v1, promob_import_batches ou piece_reference_files_v2). A fila de atualização de lotes existe em produção, mas nenhuma migração do repositório a cria.';
  end if;
end
$guard$;

-- Existe serviço para a tarefa? Precisa ser barato: roda no verificador.
-- Os quatro ramos já existentes seguem idênticos; os três últimos são novos.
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
  elsif p_jobname = 'refresh-stale-collection-snapshots-v1' then
    -- As duas fontes da tarefa: pendências de atualização de lote
    -- (drain_collection_batch_refresh_pending_v1) e lotes com snapshot defasado
    -- (refresh_stale_collection_batch_snapshots_v1, mesmo filtro).
    return exists (select 1 from private.collection_batch_refresh_pending_v1)
        or exists (
          select 1
            from public.promob_import_batches batch
           where (coalesce(batch.progress_percent, 0) < 100
                  or exists (select 1 from public.production_cell_active_contexts context
                              where context.active_pcp_import_batch_id = batch.id))
             and not exists (select 1 from private.collection_shared_batch_stage_snapshots cached
                              where cached.pcp_import_batch_id = batch.id
                                and cached.source_batch_updated_at is not distinct from batch.collection_snapshot_updated_at));
  elsif p_jobname = 'leoflow-piece-reference-index-v2' then
    -- Mesmo filtro de private.process_piece_references_v2 (índice parcial piece_references_queue_v2).
    return exists (select 1 from private.piece_reference_files_v2 where state = 'queued');
  elsif p_jobname = 'compact_consultation_revisions_v2' then
    return exists (select 1 from private.consultation_revision_deltas_v2);
  end if;
  -- Tarefa desconhecida: nunca deixar ociosa.
  return true;
end
$fn$;

revoke all on function private.job_cadence_has_work_v1(text) from public, anon, authenticated;

-- Cadastro (cadência rápida = a vigente no cron). Não cadastra uma tarefa que já
-- esteja na cadência ociosa: a rápida seria perdida.
do $cadence$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;
  execute $q$
    insert into private.job_cadence_v1 (jobname, fast_schedule, idle_schedule)
    select j.jobname, j.schedule, v.idle_schedule
      from (values
        ('refresh-stale-collection-snapshots-v1', '30 seconds'),
        ('leoflow-piece-reference-index-v2', '30 seconds'),
        ('compact_consultation_revisions_v2', '*/5 * * * *')
      ) v(jobname, idle_schedule)
      join cron.job j on j.jobname = v.jobname and j.username = 'postgres'
     where j.schedule is distinct from v.idle_schedule
    on conflict (jobname) do nothing
  $q$;
end
$cadence$;

-- Gatilhos: acordam a tarefa no instante em que entra serviço na fila dela.
-- CREATE OR REPLACE TRIGGER pega SHARE ROW EXCLUSIVE: leituras seguem; só as
-- gravações esperam até o fim desta migração (milissegundos). Espera máxima de
-- 1 s para não formar fila de gravações em promob_import_batches (o trabalhador
-- de projeção tem lock_timeout de 1,5 s). Se estourar, nada é aplicado: rode de novo.
set local lock_timeout = '1s';

create or replace trigger job_cadence_wake_v1
  after insert on private.collection_batch_refresh_pending_v1
  for each row
  execute function private.job_cadence_wake_trigger_v1('refresh-stale-collection-snapshots-v1');

-- Por linha (e não por comando): UPDATE que não altera nenhuma linha não acorda a tarefa.
-- Custo ~0,02 ms por linha. Se outra sessão segurar a linha da tarefa em cron.job
-- (alter_job manual ou migração), CADA linha espera até 500 ms e vira WARNING:
-- um UPDATE de N linhas espera até N x 500 ms. Hoje todos os UPDATEs desta tabela
-- em produção filtram por id (um lote por comando).
create or replace trigger job_cadence_wake_v1
  after insert or update on public.promob_import_batches
  for each row
  execute function private.job_cadence_wake_trigger_v1('refresh-stale-collection-snapshots-v1');

create or replace trigger job_cadence_wake_v1
  after insert or update of state on private.piece_reference_files_v2
  for each row
  when (new.state = 'queued')
  execute function private.job_cadence_wake_trigger_v1('leoflow-piece-reference-index-v2');
