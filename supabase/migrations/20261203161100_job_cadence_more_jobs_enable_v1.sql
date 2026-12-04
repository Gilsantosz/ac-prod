-- Liga o despertador de 20261203161000_job_cadence_more_jobs_v1.sql para as três
-- tarefas novas. Aplique só depois do piloto (ver a ordem no cabeçalho da
-- migração anterior): ligar uma tarefa por vez, com
--   update private.job_cadence_v1 set enabled = true, last_activity_at = clock_timestamp()
--    where jobname = '<tarefa>';
-- e acompanhar private.job_cadence_events_v1.
--
-- Só liga o que nunca foi desligado de propósito (uma tarefa com evento
-- 'desligado' continua desligada se esta migração for aplicada de novo) e só as
-- três tarefas desta mudança, sem mexer nas do despertador original.
set local lock_timeout = '3s';

update private.job_cadence_v1 c
   set enabled = true,
       last_activity_at = clock_timestamp()
 where not c.enabled
   and c.jobname in (
     'refresh-stale-collection-snapshots-v1',
     'leoflow-piece-reference-index-v2',
     'compact_consultation_revisions_v2')
   and not exists (
     select 1 from private.job_cadence_events_v1 e
      where e.jobname = c.jobname and e.reason = 'desligado');
