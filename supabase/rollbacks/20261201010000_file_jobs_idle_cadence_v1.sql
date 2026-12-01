-- Desfaz 20261201010000: volta a fila de arquivos para 1 s (slot 0) e 5 s (slots 1 e 2).
do $cadence$
declare job record; wanted text;
begin
 if not exists(select 1 from pg_extension where extname='pg_cron') then return; end if;
 for job in execute $q$select jobid, jobname, schedule from cron.job where jobname like 'leoflow-file-jobs-v1-%' and active$q$ loop
  wanted := case when job.jobname='leoflow-file-jobs-v1-0' then '1 second' else '5 seconds' end;
  if job.schedule is distinct from wanted then
   execute 'select cron.alter_job(job_id := $1, schedule := $2)' using job.jobid, wanted;
  end if;
 end loop;
end $cadence$;
