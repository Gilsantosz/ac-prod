-- Já aplicada em produção em 23/11/2026 (schema_migrations, versão 20261122225849).
-- Trazida do PR #421 em 26/12/2026 só para o repositório refletir o banco.
-- Conferida em 26/12/2026: as funções em produção correspondem a este SQL.
-- NÃO reaplicar: devolveria a fila de arquivos às cadências de 1 s e 5 s, que
-- 20261201010000 e o despertador (20261202150000) reduziram depois.
--
-- Redução da carga de fundo (pg_cron) sem perder latência.
--
-- 1. Worker legado da coleta v2: a checagem "há trabalho?" passava pela view
--    sector_workspace.coletas_producao, que avalia ws_matches_in_sector(to_jsonb(r.*))
--    em cada linha (seq scan, ~200 ms a cada 15 s, ~1.100 s de CPU por dia) mesmo
--    sem nenhum registro v2 desde 05/09/2026. O cron roda como dono do banco, sem
--    setor selecionado, e a view devolvia todas as linhas v2: ler a tabela direto
--    com predicado indexável é equivalente.
-- 2. Fila de arquivos (PCP/CSV): cada disparo processava um único pedaço e
--    esperava o próximo segundo. Três jobs a cada 1 s geravam ~259 mil conexões
--    por dia para ~8 arquivos por dia. Agora um procedimento drena a fila com
--    COMMIT entre pedaços (o import termina mais rápido) e sai na hora quando
--    está ociosa. O worker principal segue a cada 1 s; os dois paralelos a cada 5 s.
-- 3. Histórico do pg_cron: 3 dias -> 1 dia (~1,2 mi linhas, 400 MB).

-- 1 ---------------------------------------------------------------------------
create index if not exists idx_coletas_producao_v2_wakeup
  on public.coletas_producao (status_sincronizacao, next_attempt_at, lease_expires_at)
  where pipeline_version = 2 and status_sincronizacao in ('recebida', 'processando');

create or replace function private.wake_collection_inbox_worker(p_source text default 'database'::text, p_limit integer default 60)
returns bigint
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'private', 'vault', 'net', 'pg_temp'
as $function$
declare
  v_url text;
  v_secret text;
  v_request_id bigint;
begin
  if not exists (
    select 1
      from public.coletas_producao inbox
     where inbox.pipeline_version = 2
       and inbox.status_sincronizacao in ('recebida', 'processando')
       and (
         (inbox.status_sincronizacao = 'recebida'
           and (inbox.next_attempt_at is null or inbox.next_attempt_at <= clock_timestamp()))
         or (inbox.status_sincronizacao = 'processando'
           and (inbox.lease_expires_at is null or inbox.lease_expires_at <= clock_timestamp()))
       )
  ) then
    return null;
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'acprod_collection_worker_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'acprod_collection_worker_secret' limit 1;
  if v_url is null or v_secret is null then
    return null;
  end if;

  select net.http_post(
    url := v_url,
    body := jsonb_build_object(
      'source', coalesce(nullif(btrim(p_source), ''), 'database'),
      'limit', greatest(1, least(coalesce(p_limit, 60), 100)),
      'concurrency', 8,
      'max_rounds', 5
    ),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    timeout_milliseconds := 30000
  ) into v_request_id;
  return v_request_id;
end;
$function$;

-- 2 ---------------------------------------------------------------------------
-- Procedimento (não função) para poder confirmar cada pedaço. Sem cláusula SET:
-- procedimentos com SET não aceitam COMMIT. process_file_job_v1 mantém seus
-- próprios limites (lock_timeout 500 ms, statement_timeout 25 s) e trata erros
-- do trabalho internamente; o bloco abaixo só protege o laço.
create or replace procedure private.drain_file_jobs_v1(p_max_seconds integer default 40)
language plpgsql
as $procedure$
declare
  v_deadline timestamptz := clock_timestamp() + make_interval(secs => greatest(1, least(coalesce(p_max_seconds, 40), 50)));
  v_result jsonb;
  v_state text;
  v_rounds integer := 0;
begin
  loop
    begin
      v_result := private.process_file_job_v1();
      v_state := coalesce(v_result->>'state', 'idle');
    exception when others then
      v_state := 'error';
    end;
    commit;
    v_rounds := v_rounds + 1;
    exit when v_state in ('idle', 'busy', 'disabled', 'error')
           or clock_timestamp() >= v_deadline
           or v_rounds >= 5000;
  end loop;
end;
$procedure$;

revoke all on procedure private.drain_file_jobs_v1(integer) from public, anon, authenticated;

do $$
declare
  v_job record;
begin
  for v_job in select jobid, jobname from cron.job where jobname like 'leoflow-file-jobs-v1-%' loop
    perform cron.alter_job(
      job_id   := v_job.jobid,
      schedule := case when v_job.jobname = 'leoflow-file-jobs-v1-0' then '1 second' else '5 seconds' end,
      command  := 'CALL private.drain_file_jobs_v1(40)'
    );
  end loop;
end $$;

-- 3 ---------------------------------------------------------------------------
do $$
declare
  v_jobid bigint;
begin
  select jobid into v_jobid from cron.job where jobname = 'leoflow-cron-history-retention-v1';
  if v_jobid is not null then
    perform cron.alter_job(
      job_id  := v_jobid,
      command := $cmd$SET statement_timeout='300s'; DELETE FROM cron.job_run_details WHERE end_time < now() - interval '1 day';$cmd$
    );
  end if;
end $$;
