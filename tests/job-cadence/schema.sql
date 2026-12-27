-- Esquema mínimo para testar o despertador do pg_cron num PostgreSQL local
-- descartável (nenhum banco remoto). Reproduz só o que as migrações
-- 20261202150000 e 20261203161000 tocam, com as colunas reais de produção
-- (conferidas em 03/12/2026) e cópias fiéis das funções de serviço reais.

-- Papéis do Supabase citados nos REVOKE das migrações.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end
$$;

create schema if not exists private;
create schema if not exists cron;

-- pg_cron falso: tabela cron.job + schedule/alter_job/unschedule. Valida o
-- formato como o pg_cron 1.6: "N seconds" só de 1 a 59; senão, 5 campos de cron.
create table cron.job (
  jobid bigserial primary key,
  schedule text not null,
  command text not null,
  nodename text not null default 'localhost',
  nodeport integer not null default 5432,
  database text not null default current_database(),
  username text not null default current_user,
  active boolean not null default true,
  jobname text,
  unique (jobname, username)
);

create function cron.check_schedule(p text) returns void language plpgsql as $$
begin
  if p ~ '^[0-9]+ seconds?$' then
    if split_part(p, ' ', 1)::int not between 1 and 59 then
      raise exception 'invalid schedule: % (intervalo de segundos vai de 1 a 59)', p;
    end if;
  elsif p !~ '^\S+( \S+){4}$' then
    raise exception 'invalid schedule: %', p;
  end if;
end $$;

create function cron.schedule(job_name text, schedule text, command text) returns bigint
language plpgsql as $$
declare v bigint;
begin
  perform cron.check_schedule(schedule);
  insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
  on conflict (jobname, username) do update set schedule = excluded.schedule, command = excluded.command
  returning jobid into v;
  return v;
end $$;

create function cron.alter_job(job_id bigint, schedule text default null, command text default null,
                               database text default null, username text default null, active boolean default null)
returns void language plpgsql as $$
begin
  if schedule is not null then perform cron.check_schedule(schedule); end if;
  -- UPDATE incondicional, como o pg_cron: pega o lock da linha da tarefa.
  update cron.job j set
    schedule = coalesce(alter_job.schedule, j.schedule),
    command = coalesce(alter_job.command, j.command),
    active = coalesce(alter_job.active, j.active)
  where j.jobid = job_id;
  if not found then raise exception 'could not find valid entry for job %', job_id; end if;
end $$;

create function cron.unschedule(job_name text) returns boolean language plpgsql as $$
begin
  delete from cron.job where jobname = job_name;
  return found;
end $$;

-- A migração só instala o que depende do pg_cron se a extensão existir.
insert into pg_extension (oid, extname, extowner, extnamespace, extrelocatable, extversion)
values (16999, 'pg_cron', 10, 'cron'::regnamespace, false, '1.6');

-- ===== Filas do despertador original =====
create table private.file_jobs_v1 (
  id bigserial primary key,
  state text not null default 'queued',
  next_attempt_at timestamptz not null default now()
);
create table private.production_realtime_counter_deltas_v1 (id bigserial primary key, payload jsonb);
create table private.external_packaging_imports (
  id bigserial primary key,
  source_kind text not null,
  state text not null
);
create table private.production_refresh_config_v1 (
  id boolean primary key default true check (id),
  enabled boolean not null default false
);
insert into private.production_refresh_config_v1 (id, enabled) values (true, false);

-- ===== Filas desta mudança =====
create table public.promob_import_batches (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'pending',
  progress_percent numeric not null default 0,
  completed_parts integer not null default 0,
  collection_snapshot_updated_at timestamptz
);
-- Como em produção (trg_collection_batch_revision): todo INSERT/UPDATE regrava o carimbo.
create function private.stamp_collection_batch_revision() returns trigger language plpgsql as $$
begin
  NEW.collection_snapshot_updated_at := clock_timestamp();
  RETURN NEW;
end $$;
create trigger trg_collection_batch_revision before insert or update on public.promob_import_batches
  for each row execute function private.stamp_collection_batch_revision();

create table public.production_cell_active_contexts (
  id uuid primary key default gen_random_uuid(),
  cell_name text not null default 'cel',
  step_code text not null default 'x',
  active_pcp_import_batch_id uuid
);

create table private.collection_batch_refresh_pending_v1 (
  batch_id uuid primary key,
  requested_at timestamptz not null default clock_timestamp()
);
create table private.collection_batch_refresh_state_v1 (
  batch_id uuid primary key,
  last_refreshed_at timestamptz
);
create table private.collection_shared_batch_stage_snapshots (
  pcp_import_batch_id uuid not null,
  step_code text not null,
  expected_count bigint not null default 0,
  approved_count bigint not null default 0,
  pending_count bigint not null default 0,
  rejected_count bigint not null default 0,
  rework_count bigint not null default 0,
  replacement_count bigint not null default 0,
  state_version bigint not null default 1,
  source_batch_updated_at timestamptz,
  snapshot_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (pcp_import_batch_id, step_code)
);

create table private.piece_reference_files_v2 (
  id uuid primary key default gen_random_uuid(),
  sector_id uuid not null default gen_random_uuid(),
  batch_id uuid not null default gen_random_uuid(),
  relative_path text not null default 'a',
  state text not null default 'receiving'
    check (state in ('receiving','needs_analysis','queued','processing','ready','review_required','ambiguous','unsupported','conflict','failed')),
  accepted_at timestamptz,
  completed_at timestamptz,
  attempts integer not null default 0,
  error text
);
create index piece_references_queue_v2 on private.piece_reference_files_v2 (accepted_at, id) where state = 'queued';

create table private.consultation_revision_deltas_v2 (
  id bigint generated always as identity primary key,
  kind text not null,
  target_id uuid not null,
  txid xid8 not null default pg_current_xact_id(),
  created_at timestamptz not null default clock_timestamp()
);
create unique index consultation_revision_deltas_v2_key on private.consultation_revision_deltas_v2 (kind, target_id, txid);
create table private.consultation_resource_revisions_v2 (
  kind text not null,
  target_id uuid not null,
  revision bigint not null default 1,
  transaction_id bigint not null default txid_current(),
  primary key (kind, target_id)
);

-- ===== Funções de serviço reais (cópia de produção, 03/12/2026) =====
create function private.compact_consultation_revisions_v2(p_limit integer default 20000)
returns integer language plpgsql security definer set search_path to 'pg_catalog' as $fn$
DECLARE moved integer:=0;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('compact_consultation_revisions_v2',0)) THEN RETURN 0; END IF;
 PERFORM set_config('lock_timeout','2s',true);
 WITH taken AS (
   DELETE FROM private.consultation_revision_deltas_v2 d
   WHERE d.id IN (SELECT x.id FROM private.consultation_revision_deltas_v2 x ORDER BY x.id LIMIT greatest(1,p_limit))
   RETURNING d.kind,d.target_id
 ), grouped AS (
   SELECT kind,target_id,count(*) n FROM taken GROUP BY kind,target_id
 ), applied AS (
   INSERT INTO private.consultation_resource_revisions_v2 AS r(kind,target_id,revision,transaction_id)
   SELECT kind,target_id,n,txid_current() FROM grouped ORDER BY kind,target_id
   ON CONFLICT (kind,target_id) DO UPDATE
   SET revision=r.revision+excluded.revision,transaction_id=txid_current()
   RETURNING 1
 )
 SELECT coalesce(sum(n),0) INTO moved FROM grouped;
 RETURN moved;
END $fn$;

create function private.drain_collection_batch_refresh_pending_v1(p_limit integer default 4)
returns integer language plpgsql security definer set search_path to 'pg_catalog' as $fn$
declare
  v_target uuid;
  v_refreshed integer := 0;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('lock_timeout', '1s', true);
  for v_target in
    select pending.batch_id
    from private.collection_batch_refresh_pending_v1 pending
    order by pending.requested_at
    limit greatest(1, least(coalesce(p_limit, 4), 20))
    for update skip locked
  loop
    begin
      delete from private.collection_batch_refresh_pending_v1 where batch_id = v_target;
      if exists (select 1 from public.promob_import_batches batch where batch.id = v_target) then
        perform public.refresh_pcp_batch_progress(v_target);
        perform private.refresh_shared_collection_batch_snapshot(v_target);
      end if;
      insert into private.collection_batch_refresh_state_v1 as state (batch_id, last_refreshed_at)
      values (v_target, clock_timestamp())
      on conflict (batch_id) do update set last_refreshed_at = excluded.last_refreshed_at;
      v_refreshed := v_refreshed + 1;
    exception when others then
      raise log 'collection batch refresh pending kept for %: %', v_target, sqlstate;
    end;
  end loop;
  return v_refreshed;
end;
$fn$;

create function private.refresh_stale_collection_batch_snapshots_v1(p_limit integer default 4)
returns integer language plpgsql security definer set search_path to 'pg_catalog' as $fn$
DECLARE target uuid; refreshed integer:=0;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('refresh_stale_collection_batch_snapshots_v1',0)) THEN RETURN 0; END IF;
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 PERFORM set_config('lock_timeout','1s',true);
 FOR target IN
  SELECT batch.id FROM public.promob_import_batches batch
  WHERE (coalesce(batch.progress_percent,0)<100
     OR EXISTS(SELECT 1 FROM public.production_cell_active_contexts context
       WHERE context.active_pcp_import_batch_id=batch.id))
   AND NOT EXISTS(SELECT 1 FROM private.collection_shared_batch_stage_snapshots cached
       WHERE cached.pcp_import_batch_id=batch.id
         AND cached.source_batch_updated_at IS NOT DISTINCT FROM batch.collection_snapshot_updated_at)
  ORDER BY EXISTS(SELECT 1 FROM public.production_cell_active_contexts context
       WHERE context.active_pcp_import_batch_id=batch.id) DESC, batch.collection_snapshot_updated_at DESC NULLS LAST
  LIMIT greatest(1,least(coalesce(p_limit,4),20))
 LOOP
  BEGIN
   PERFORM private.refresh_shared_collection_batch_snapshot(target);
   refreshed:=refreshed+1;
  EXCEPTION WHEN OTHERS THEN
   RAISE LOG 'collection batch snapshot refresh skipped for %: %',target,SQLSTATE;
  END;
 END LOOP;
 RETURN refreshed;
END
$fn$;

-- ===== Dublês das partes pesadas (o efeito que importa ao serviço é o mesmo) =====
-- refresh_shared_collection_batch_snapshot: grava os passos do lote com o
-- carimbo do lote (source_batch_updated_at), como a função real.
create function private.refresh_shared_collection_batch_snapshot(p_batch_id uuid) returns void
language plpgsql as $fn$
declare revision timestamptz;
begin
  select collection_snapshot_updated_at into strict revision from public.promob_import_batches where id = p_batch_id;
  insert into private.collection_shared_batch_stage_snapshots as cached (pcp_import_batch_id, step_code, source_batch_updated_at, snapshot_at)
  select p_batch_id, s, revision, clock_timestamp() from unnest(array['corte', 'borda', 'montagem']) s
  on conflict (pcp_import_batch_id, step_code) do update
    set source_batch_updated_at = excluded.source_batch_updated_at, snapshot_at = excluded.snapshot_at, updated_at = clock_timestamp();
end $fn$;

-- refresh_pcp_batch_progress: a real recalcula o progresso e grava o lote (carimbo novo).
create function public.refresh_pcp_batch_progress(p_batch_id uuid) returns void
language plpgsql as $fn$
begin
  update public.promob_import_batches set completed_parts = completed_parts where id = p_batch_id;
end $fn$;

-- process_piece_references_v2: a real percorre os 'queued' (limite 12) e os conclui.
create function private.process_piece_references_v2() returns integer language plpgsql as $fn$
declare n integer;
begin
  update private.piece_reference_files_v2 set state = 'ready', completed_at = clock_timestamp() where state = 'queued';
  get diagnostics n = row_count;
  return n;
end $fn$;
