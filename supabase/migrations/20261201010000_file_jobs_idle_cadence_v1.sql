-- Fila de arquivos: menos execuções vazias.
--
-- Medição (pg_cron, 24 h até 30/11/2026): as três tarefas da fila de arquivos
-- rodaram 117 mil vezes (slot 0 a cada 1 s, slots 1 e 2 a cada 5 s) para apenas
-- 14 trabalhos reais. Cada execução abre um processo novo no banco, com cache
-- frio, e custa ~25 ms mesmo sem trabalho: ~52 min de banco por dia só para
-- conferir uma fila vazia, disputando com as telas dos usuários.
--
-- Quando há trabalho, CALL private.drain_file_jobs_v1(40) continua drenando a
-- fila por até 40 s na mesma execução, então a cadência só afeta o tempo até o
-- primeiro trabalho começar (até 2 s). Os slots 1 e 2 seguem existindo para
-- processar lotes em paralelo (20261113140000), agora conferindo a cada 15 s.
--
-- Só o intervalo muda (cron.alter_job); os comandos atuais, inclusive o
-- CALL private.drain_file_jobs_v1 criado direto em produção, ficam iguais.
do $cadence$
declare job record; wanted text;
begin
 if not exists(select 1 from pg_extension where extname='pg_cron') then return; end if;
 for job in execute $q$select jobid, jobname, schedule from cron.job where jobname like 'leoflow-file-jobs-v1-%' and active$q$ loop
  wanted := case when job.jobname='leoflow-file-jobs-v1-0' then '2 seconds' else '15 seconds' end;
  if job.schedule is distinct from wanted then
   execute 'select cron.alter_job(job_id := $1, schedule := $2)' using job.jobid, wanted;
  end if;
 end loop;
end $cadence$;
