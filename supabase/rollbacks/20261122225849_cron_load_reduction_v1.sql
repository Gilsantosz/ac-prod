-- Reversão de 20261122225849_cron_load_reduction_v1, trazida do PR #421.
-- NÃO usar em produção sem revisar: volta a fila de arquivos a 3 x 1 s e remove
-- drain_file_jobs_v1, que os agendamentos atuais chamam.
--
-- Rollback: volta ao agendamento anterior da fila de arquivos (3 x 1 s, um pedaço por disparo),
-- à retenção de 3 dias do histórico do cron e à checagem do worker v2 pela view de setor.
do $$
declare v_job record;
begin
  for v_job in select jobid from cron.job where jobname like 'leoflow-file-jobs-v1-%' loop
    perform cron.alter_job(job_id := v_job.jobid, schedule := '1 second',
      command := $c$SET statement_timeout='25s'; SELECT private.process_file_job_v1();$c$);
  end loop;
  perform cron.alter_job(job_id := (select jobid from cron.job where jobname = 'leoflow-cron-history-retention-v1'),
    command := $c$SET statement_timeout='300s'; DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days';$c$);
end $$;
drop procedure if exists private.drain_file_jobs_v1(integer);

create or replace function private.wake_collection_inbox_worker(p_source text default 'database'::text, p_limit integer default 60)
returns bigint language plpgsql security definer
set search_path to 'pg_catalog', 'public', 'private', 'vault', 'net', 'pg_temp'
as $function$
declare v_url text; v_secret text; v_request_id bigint;
begin
  if not exists (select 1 from sector_workspace.coletas_producao inbox
     where inbox.pipeline_version = 2
       and ((inbox.status_sincronizacao = 'recebida' and coalesce(inbox.next_attempt_at, '-infinity'::timestamptz) <= clock_timestamp())
         or (inbox.status_sincronizacao = 'processando' and coalesce(inbox.lease_expires_at, '-infinity'::timestamptz) <= clock_timestamp()))) then
    return null;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'acprod_collection_worker_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'acprod_collection_worker_secret' limit 1;
  if v_url is null or v_secret is null then return null; end if;
  select net.http_post(url := v_url,
    body := jsonb_build_object('source', coalesce(nullif(btrim(p_source), ''), 'database'),
      'limit', greatest(1, least(coalesce(p_limit, 60), 100)), 'concurrency', 8, 'max_rounds', 5),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    timeout_milliseconds := 30000) into v_request_id;
  return v_request_id;
end;
$function$;
drop index if exists public.idx_coletas_producao_v2_wakeup;
