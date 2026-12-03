-- Aplicada em produção em 23/11/2026 (supabase_migrations.schema_migrations,
-- versão 20261123013723, nome collection_projection_batch_debounce_v1), mas o
-- arquivo só existia no PR #421 (branch claude/great-bell-gtyko4), nunca
-- integrado. Trazida ao repositório em 03/12/2026 sem mudar o SQL: o texto
-- abaixo é o do PR #421, e o SQL aplicado em produção é idêntico (diferem só
-- dois comentários "-- already applied"). Não reaplicar em produção.
--
-- Projeção da coleta: o trabalho por bipagem fica restrito ao lote coletado.
--
-- Incidente de 23/11/2026 (00:50-01:10 UTC): com um único coletor bipando o
-- corte (~1 leitura/s), run_collection_worker_cycle_v3 consumia ~4,4 s de CPU
-- por ciclo (5 leituras) e saturou as 2 vCPUs do banco; logins e a coleta
-- passaram a dar timeout até o restart. Medido em produção, por ciclo:
--   switch_cell_active_lot_context ......... ~219 ms
--   recalculate_cell_lot_state ............. ~27 ms   (lote/célula)
--   refresh_collection_lot_state ........... ~97 ms   (lote)
--   refresh_pcp_batch_progress ............. ~413 ms  (LOTE PCP INTEIRO)
--   refresh_shared_collection_batch_snapshot ~240 ms  (LOTE PCP INTEIRO)
-- O lote PCP inteiro (2.000 peças / 40 lotes no caso) era recalculado a cada
-- ciclo, embora a bipagem só altere um lote. Além disso, o filtro
-- coalesce(piece.pcp_import_batch_id, lot.pcp_import_batch_id)=$1 de
-- collection_stage_members_for_scope não usa índice: cada chamada lia as
-- 77 mil peças da tabela para devolver as 2.000 do lote PCP.
--
-- 1. Recalcular o lote PCP inteiro no máximo a cada 3 s por lote PCP. Em uma
--    rajada de bipagens, a projeção que encontra o lote PCP recém-recalculado
--    (ou sendo recalculado por outro projetor) apenas o marca como pendente; o
--    cron refresh-stale-collection-snapshots-v1 (agora a cada 5 s) drena as
--    pendências. Os efeitos por peça, por lote e por célula e os broadcasts
--    continuam imediatos. Nada é perdido: a marca só é removida pelo
--    recálculo, que roda depois do commit de quem marcou.
-- 2. collection_stage_members_for_scope filtra o lote PCP por índice
--    (pcp_import_batch_id e lot_id), com o mesmo resultado do filtro antigo.

-- 1 ---------------------------------------------------------------------------
create table if not exists private.collection_batch_refresh_state_v1 (
  batch_id uuid primary key,
  last_refreshed_at timestamptz
);
create table if not exists private.collection_batch_refresh_pending_v1 (
  batch_id uuid primary key,
  requested_at timestamptz not null default clock_timestamp()
);
revoke all on private.collection_batch_refresh_state_v1, private.collection_batch_refresh_pending_v1
  from public, anon, authenticated;

-- Decide uma vez por transação e por lote PCP se o recálculo completo roda
-- agora. Nunca espera: se outro projetor está recalculando (linha travada), a
-- transação atual apenas registra a pendência.
create or replace function private.collection_batch_refresh_due_v1(p_batch_id uuid)
returns boolean
language plpgsql
security definer
set search_path to 'pg_catalog'
as $function$
declare
  v_key text;
  v_decided text;
  v_last timestamptz;
begin
  if p_batch_id is null then
    return false;
  end if;
  v_key := 'acprod.batch_refresh_b' || replace(p_batch_id::text, '-', '');
  v_decided := current_setting(v_key, true);
  if v_decided = 'due' then
    return true;
  elsif v_decided = 'deferred' then
    return false;
  end if;

  insert into private.collection_batch_refresh_state_v1 (batch_id)
  values (p_batch_id) on conflict (batch_id) do nothing;

  select state.last_refreshed_at into v_last
  from private.collection_batch_refresh_state_v1 state
  where state.batch_id = p_batch_id
  for update skip locked;

  if found and (v_last is null or v_last < clock_timestamp() - interval '3 seconds') then
    update private.collection_batch_refresh_state_v1
    set last_refreshed_at = clock_timestamp()
    where batch_id = p_batch_id;
    delete from private.collection_batch_refresh_pending_v1 where batch_id = p_batch_id;
    perform set_config(v_key, 'due', true);
    return true;
  end if;

  insert into private.collection_batch_refresh_pending_v1 (batch_id)
  values (p_batch_id) on conflict (batch_id) do nothing;
  perform set_config(v_key, 'deferred', true);
  return false;
end;
$function$;
revoke all on function private.collection_batch_refresh_due_v1(uuid) from public, anon, authenticated, service_role;

-- Recalcula os lotes PCP pendentes. Chamado pelo cron antes da varredura de
-- snapshots defasados; cada lote PCP roda em sua própria subtransação.
create or replace function private.drain_collection_batch_refresh_pending_v1(p_limit integer default 4)
returns integer
language plpgsql
security definer
set search_path to 'pg_catalog'
as $function$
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
$function$;
revoke all on function private.drain_collection_batch_refresh_pending_v1(integer) from public, anon, authenticated, service_role;

do $projection$
declare
  v_identity regprocedure := 'private.process_collection_projection_batch_v3(text,jsonb)'::regprocedure;
  v_source text := pg_get_functiondef(v_identity);
  v_target text;
  v_old_pcp constant text := 'PERFORM public.refresh_pcp_batch_progress(v_item.pcp_import_batch_id);';
  v_new_pcp constant text := 'IF private.collection_batch_refresh_due_v1(v_item.pcp_import_batch_id) THEN PERFORM public.refresh_pcp_batch_progress(v_item.pcp_import_batch_id); END IF;';
  v_old_snapshot constant text := 'PERFORM private.refresh_shared_collection_batch_snapshot(v_item.pcp_import_batch_id);';
  v_new_snapshot constant text := 'IF private.collection_batch_refresh_due_v1(v_item.pcp_import_batch_id) THEN PERFORM private.refresh_shared_collection_batch_snapshot(v_item.pcp_import_batch_id); END IF;';
begin
  if position(v_new_pcp in v_source) > 0 then
    return; -- already applied
  end if;
  if (length(v_source) - length(replace(v_source, v_old_pcp, ''))) / length(v_old_pcp) <> 1
     or (length(v_source) - length(replace(v_source, v_old_snapshot, ''))) / length(v_old_snapshot) <> 1 then
    raise exception 'COLLECTION_PROJECTION_DEBOUNCE_SOURCE_DRIFT';
  end if;
  v_target := replace(replace(v_source, v_old_pcp, v_new_pcp), v_old_snapshot, v_new_snapshot);
  execute v_target;
  if position(v_new_pcp in pg_get_functiondef(v_identity)) = 0
     or position(v_new_snapshot in pg_get_functiondef(v_identity)) = 0 then
    raise exception 'COLLECTION_PROJECTION_DEBOUNCE_NOT_APPLIED';
  end if;
end
$projection$;

do $cron$
declare
  v_jobid bigint;
begin
  select jobid into v_jobid from cron.job where jobname = 'refresh-stale-collection-snapshots-v1';
  if v_jobid is null then
    raise exception 'COLLECTION_STALE_SNAPSHOT_CRON_MISSING';
  end if;
  perform cron.alter_job(
    job_id := v_jobid,
    schedule := '5 seconds',
    command := $cmd$SET statement_timeout='15s'; SELECT private.drain_collection_batch_refresh_pending_v1(4); SELECT private.refresh_stale_collection_batch_snapshots_v1(4);$cmd$
  );
end
$cron$;

-- 2 ---------------------------------------------------------------------------
do $members$
declare
  v_identity regprocedure := 'public.collection_stage_members_for_scope(uuid,uuid,text)'::regprocedure;
  v_source text := pg_get_functiondef(v_identity);
  v_old constant text := '    AND ($1 IS NULL OR coalesce(piece.pcp_import_batch_id,lot.pcp_import_batch_id)=$1)';
  v_new constant text := '    AND ($1 IS NULL OR (
      (piece.pcp_import_batch_id=$1 OR (piece.pcp_import_batch_id IS NULL AND piece.lot_id=ANY(ARRAY(
        SELECT batch_lot.id FROM sector_workspace.production_lots batch_lot WHERE batch_lot.pcp_import_batch_id=$1))))
      AND lot.id=ANY(ARRAY(
        SELECT batch_lot.id FROM sector_workspace.production_lots batch_lot WHERE batch_lot.pcp_import_batch_id=$1
        UNION SELECT batch_piece.lot_id FROM sector_workspace.production_pieces batch_piece WHERE batch_piece.pcp_import_batch_id=$1))
      AND coalesce(piece.pcp_import_batch_id,lot.pcp_import_batch_id)=$1))';
begin
  if position('batch_lot.pcp_import_batch_id=$1' in v_source) > 0 then
    return; -- already applied
  end if;
  if (length(v_source) - length(replace(v_source, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'COLLECTION_STAGE_MEMBERS_SOURCE_DRIFT';
  end if;
  execute replace(v_source, v_old, v_new);
  if position('batch_lot.pcp_import_batch_id=$1' in pg_get_functiondef(v_identity)) = 0 then
    raise exception 'COLLECTION_STAGE_MEMBERS_NOT_APPLIED';
  end if;
end
$members$;
