-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260801062512 / nome reconcile_replacement_trail_from_readings. Registro histórico: NÃO reaplicar.

begin;

create or replace function public.reconcile_replacement_piece_trail(p_piece_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_piece public.production_pieces%rowtype;
  v_route text[] := '{}'::text[];
  v_completed text[] := '{}'::text[];
  v_next_step text;
  v_is_complete boolean := false;
begin
  if p_piece_id is null then
    return;
  end if;

  select * into v_piece
  from public.production_pieces
  where id = p_piece_id
  for update;

  if v_piece.id is null or coalesce(v_piece.is_replacement, false) is false then
    return;
  end if;

  select coalesce(array_agg(route.step_code order by route.first_position), '{}'::text[])
  into v_route
  from (
    select normalized.step_code, min(normalized.position) as first_position
    from (
      select
        public.normalize_replacement_step_code(source.raw_step) as step_code,
        source.position
      from unnest(coalesce(v_piece.route_steps, '{}'::text[]))
        with ordinality as source(raw_step, position)
    ) normalized
    where normalized.step_code is not null
    group by normalized.step_code
  ) route;

  if cardinality(v_route) = 0 then
    return;
  end if;

  select coalesce(array_agg(route.step_code order by route.position), '{}'::text[])
  into v_completed
  from unnest(v_route) with ordinality as route(step_code, position)
  where exists (
    select 1
    from public.production_stage_readings reading
    where reading.piece_id = v_piece.id
      and reading.status = 'approved'
      and public.normalize_replacement_step_code(reading.step_name) = route.step_code
  );

  select route.step_code
  into v_next_step
  from unnest(v_route) with ordinality as route(step_code, position)
  where not (route.step_code = any(v_completed))
  order by route.position
  limit 1;

  v_is_complete := v_next_step is null;

  update public.production_pieces
  set completed_steps = v_completed,
      current_stage = coalesce(v_next_step, 'Concluída'),
      status = case when v_is_complete then 'completed' else 'in_progress' end,
      production_status = case when v_is_complete then 'completed' else 'approved' end,
      replacement_status = case when v_is_complete then 'replaced' else 'in_production' end,
      updated_at = now()
  where id = v_piece.id;

  update public.replacement_orders
  set status = case when v_is_complete then 'completed' else 'in_production' end,
      completed_at = case
        when v_is_complete then coalesce(completed_at, now())
        else null
      end,
      updated_at = now()
  where replacement_piece_id = v_piece.id
    and status <> 'cancelled';

  update public.production_pieces original
  set replacement_status = case when v_is_complete then 'replaced' else 'in_production' end,
      status = case when v_is_complete then 'replaced' else original.status end,
      updated_at = now()
  where original.id = v_piece.original_piece_id;
end;
$$;

revoke execute on function public.reconcile_replacement_piece_trail(uuid) from public, anon, authenticated;

create or replace function public.sync_replacement_trail_from_reading()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' and old.piece_id is distinct from new.piece_id then
    perform public.reconcile_replacement_piece_trail(old.piece_id);
  end if;

  perform public.reconcile_replacement_piece_trail(
    case when tg_op = 'DELETE' then old.piece_id else new.piece_id end
  );
  return null;
end;
$$;

revoke execute on function public.sync_replacement_trail_from_reading() from public, anon, authenticated;

drop trigger if exists trg_sync_replacement_trail_from_reading
  on public.production_stage_readings;

create constraint trigger trg_sync_replacement_trail_from_reading
after insert or update or delete on public.production_stage_readings
deferrable initially deferred
for each row
execute function public.sync_replacement_trail_from_reading();

do $$
declare
  v_piece record;
begin
  for v_piece in
    select id
    from public.production_pieces
    where is_replacement is true
  loop
    perform public.reconcile_replacement_piece_trail(v_piece.id);
  end loop;
end;
$$;

comment on function public.reconcile_replacement_piece_trail(uuid) is
  'Reconstrói completed_steps e etapa atual da reposição usando leituras aprovadas do ledger oficial.';

comment on function public.sync_replacement_trail_from_reading() is
  'Mantém a trilha da peça substituta sincronizada após qualquer alteração no ledger de leituras.';

commit;
