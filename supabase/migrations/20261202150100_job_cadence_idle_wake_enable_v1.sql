-- Liga o despertador de 20261202150000_job_cadence_idle_wake_v1.sql para as
-- tarefas cadastradas. Aplicada em produção depois de validar o ciclo
-- rápido -> ocioso -> rápido na tarefa production-refresh-v1.
--
-- Só liga o que nunca foi desligado de propósito: uma tarefa com evento
-- 'desligado' continua desligada se esta migração for aplicada de novo.
update private.job_cadence_v1 c
   set enabled = true,
       last_activity_at = clock_timestamp()
 where not c.enabled
   and not exists (
     select 1 from private.job_cadence_events_v1 e
      where e.jobname = c.jobname and e.reason = 'desligado');
