-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260801133837 / nome stage_aware_replacement_flow. Registro histórico: NÃO reaplicar.

begin;

-- Uma unidade original continua valendo exatamente uma unidade para metas e KPIs.
-- Enquanto a reposição avança, a peça substituta passa a ser a fonte efetiva das
-- etapas concluídas, sem esperar o encerramento completo da ordem.
create or replace view public.production_piece_accounting
with (security_invoker = true)
as
with recursive replacement_chain as (
  select
    piece.id as root_piece_id,
    piece.id as leaf_piece_id,
    null::text as incoming_order_status,
    array[piece.id]::uuid[] as visited_piece_ids,
    0::integer as replacement_depth
  from public.production_pieces piece
  where coalesce(piece.is_replacement, false) is false

  union all

  select
    chain.root_piece_id,
    next_order.replacement_piece_id,
    next_order.status,
    chain.visited_piece_ids || next_order.replacement_piece_id,
    chain.replacement_depth + 1
  from replacement_chain chain
  join lateral (
    select replacement.replacement_piece_id, replacement.status
    from public.replacement_orders replacement
    where replacement.original_piece_id = chain.leaf_piece_id
      and replacement.status <> 'cancelled'
      and replacement.replacement_piece_id is not null
    order by coalesce(replacement.updated_at, replacement.created_at) desc,
             replacement.id desc
    limit 1
  ) next_order on true
  where chain.replacement_depth < 16
    and not (next_order.replacement_piece_id = any(chain.visited_piece_ids))
),
latest_leaf as (
  select distinct on (chain.root_piece_id)
    chain.root_piece_id,
    chain.leaf_piece_id,
    chain.incoming_order_status,
    chain.replacement_depth
  from replacement_chain chain
  order by chain.root_piece_id, chain.replacement_depth desc
),
resolved as (
  select
    leaf.*,
    pending_order.id as pending_order_id,
    pending_order.status as pending_order_status
  from latest_leaf leaf
  left join lateral (
    select replacement.id, replacement.status
    from public.replacement_orders replacement
    where replacement.original_piece_id = leaf.leaf_piece_id
      and replacement.status in ('requested', 'under_review', 'approved', 'released', 'in_production')
      and replacement.replacement_piece_id is null
    order by replacement.created_at desc, replacement.id desc
    limit 1
  ) pending_order on true
)
select
  resolved.root_piece_id,
  resolved.leaf_piece_id,
  case when resolved.pending_order_id is null then resolved.leaf_piece_id else null::uuid end
    as effective_piece_id,
  resolved.pending_order_id as open_replacement_id,
  coalesce(resolved.pending_order_status, resolved.incoming_order_status) as open_replacement_status,
  (
    resolved.pending_order_id is not null
    or coalesce(resolved.incoming_order_status, 'completed') <> 'completed'
  ) as replacement_pending,
  resolved.replacement_depth
from resolved;

comment on view public.production_piece_accounting is
  'Uma linha por peça original; usa imediatamente a trilha da substituta durante uma reposição sem duplicar a unidade produtiva.';

revoke all on public.production_piece_accounting from public, anon;
grant select on public.production_piece_accounting to authenticated, service_role;

-- Corrige a etapa de reprovação pela célula que realmente registrou o evento.
create or replace function public.canonicalize_rejection_context()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_stage text;
  v_reading record;
begin
  if tg_table_name = 'production_stage_readings' then
    if new.status in ('rejected', 'pending_review') then
      v_stage := public.resolve_production_stage_for_cell(null, new.cell_name);
      if v_stage is not null then
        new.step_name := v_stage;
        new.operation_name := v_stage;
      end if;
    end if;
    return new;
  end if;

  if tg_table_name = 'quality_nonconformities' then
    v_stage := public.resolve_production_stage_for_cell(new.cell_id, new.cell_name);
    if v_stage is not null then
      new.stage_name := v_stage;
    end if;
    return new;
  end if;

  v_stage := public.resolve_production_stage_for_cell(new.origin_cell_id, new.origin_cell_name);

  if v_stage is null and new.original_piece_id is not null then
    select reading.step_name, reading.cell_name
      into v_reading
    from public.production_stage_readings reading
    where reading.piece_id = new.original_piece_id
      and reading.status in ('rejected', 'pending_review')
    order by reading.created_at desc, reading.id desc
    limit 1;

    v_stage := public.resolve_production_stage_for_cell(null, v_reading.cell_name);
    v_stage := coalesce(v_stage, public.normalize_replacement_step_code(v_reading.step_name));
    new.origin_cell_name := coalesce(nullif(new.origin_cell_name, ''), v_reading.cell_name);
  end if;

  if new.origin_cell_id is null and nullif(new.origin_cell_name, '') is not null then
    select cell.id into new.origin_cell_id
    from public.cells cell
    where public.normalize_production_name(cell.name)
      = public.normalize_production_name(new.origin_cell_name)
    order by coalesce(cell.active, true) desc, cell.created_at
    limit 1;
  end if;

  if v_stage is not null then
    new.rejection_stage := v_stage;
  end if;
  return new;
end;
$$;

revoke execute on function public.canonicalize_rejection_context() from public, anon, authenticated;

drop trigger if exists trg_canonicalize_rejected_reading_context on public.production_stage_readings;
create trigger trg_canonicalize_rejected_reading_context
before insert or update of status, cell_name, step_name on public.production_stage_readings
for each row execute function public.canonicalize_rejection_context();

drop trigger if exists trg_canonicalize_quality_rejection_context on public.quality_nonconformities;
create trigger trg_canonicalize_quality_rejection_context
before insert or update of cell_id, cell_name, stage_name on public.quality_nonconformities
for each row execute function public.canonicalize_rejection_context();

drop trigger if exists trg_canonicalize_replacement_rejection_context on public.replacement_orders;
create trigger trg_canonicalize_replacement_rejection_context
before insert or update of original_piece_id, origin_cell_id, origin_cell_name, rejection_stage
on public.replacement_orders
for each row execute function public.canonicalize_rejection_context();

-- Repara ordens existentes cuja etapa divergiu da célula de origem.
update public.replacement_orders replacement
set rejection_stage = public.resolve_production_stage_for_cell(replacement.origin_cell_id, replacement.origin_cell_name),
    updated_at = now()
where public.resolve_production_stage_for_cell(replacement.origin_cell_id, replacement.origin_cell_name) is not null
  and public.normalize_replacement_step_code(replacement.rejection_stage)
      is distinct from public.resolve_production_stage_for_cell(replacement.origin_cell_id, replacement.origin_cell_name);

update public.quality_nonconformities nc
set stage_name = public.resolve_production_stage_for_cell(nc.cell_id, nc.cell_name),
    updated_at = now()
where public.resolve_production_stage_for_cell(nc.cell_id, nc.cell_name) is not null
  and public.normalize_replacement_step_code(nc.stage_name)
      is distinct from public.resolve_production_stage_for_cell(nc.cell_id, nc.cell_name);

create or replace function public.get_lot_route_stage_progress(p_batch_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $function$
with
stage_catalog(stage_code, stage_label, stage_order) as (
  values
    ('cut'::text, 'Corte'::text, 1),
    ('edge'::text, 'Borda'::text, 2),
    ('drill'::text, 'Furação'::text, 3),
    ('cnc'::text, 'Usinagem CNC'::text, 4),
    ('joinery'::text, 'Marcenaria'::text, 5),
    ('separation'::text, 'Separação'::text, 6),
    ('packaging'::text, 'Embalagem'::text, 7)
),
pieces as materialized (
  select
    root.id,
    root.lot_id,
    root.pcp_import_batch_id,
    root.requires_cut,
    root.requires_edge,
    root.requires_cnc,
    root.requires_joinery,
    root.requires_separation,
    root.requires_packaging,
    root.manual_joinery,
    accounting.replacement_pending,
    public.canonicalize_production_route(root.route_steps) as route_steps,
    public.canonicalize_production_route(effective.completed_steps) as completed_steps
  from public.production_piece_accounting accounting
  join public.production_pieces root on root.id = accounting.root_piece_id
  left join public.production_pieces effective on effective.id = accounting.effective_piece_id
  where root.pcp_import_batch_id = p_batch_id
    and lower(coalesce(root.status, '')) not in ('cancelled', 'canceled')
),
piece_stage as (
  select
    piece.lot_id,
    piece.id as piece_id,
    stage.stage_code,
    stage.stage_label,
    stage.stage_order,
    case stage.stage_code
      when 'cut' then coalesce(piece.requires_cut, false) or stage.stage_code = any(piece.route_steps)
      when 'edge' then coalesce(piece.requires_edge, false) or stage.stage_code = any(piece.route_steps)
      when 'drill' then stage.stage_code = any(piece.route_steps)
      when 'cnc' then coalesce(piece.requires_cnc, false) or stage.stage_code = any(piece.route_steps)
      when 'joinery' then coalesce(piece.requires_joinery, false) or coalesce(piece.manual_joinery, false) or stage.stage_code = any(piece.route_steps)
      when 'separation' then coalesce(piece.requires_separation, false) or stage.stage_code = any(piece.route_steps)
      when 'packaging' then coalesce(piece.requires_packaging, false) or stage.stage_code = any(piece.route_steps)
      else false
    end as is_required,
    stage.stage_code = any(piece.completed_steps) as is_completed,
    piece.replacement_pending
  from pieces piece
  cross join stage_catalog stage
),
lot_stage as (
  select
    progress.lot_id, progress.stage_code, progress.stage_label, progress.stage_order,
    count(*) filter (where progress.is_required)::integer as required_pieces,
    count(*) filter (where progress.is_required and progress.is_completed)::integer as traceable_completed_pieces,
    count(*) filter (
      where progress.is_required and progress.replacement_pending and not progress.is_completed
    )::integer as replacement_pending_pieces
  from piece_stage progress
  group by progress.lot_id, progress.stage_code, progress.stage_label, progress.stage_order
),
batch_stage as (
  select
    progress.stage_code, progress.stage_label, progress.stage_order,
    count(*) filter (where progress.is_required)::integer as required_pieces,
    count(*) filter (where progress.is_required and progress.is_completed)::integer as traceable_completed_pieces,
    count(*) filter (
      where progress.is_required and progress.replacement_pending and not progress.is_completed
    )::integer as replacement_pending_pieces
  from piece_stage progress
  group by progress.stage_code, progress.stage_label, progress.stage_order
),
manual_stage as (
  select record.stage_code,
         coalesce(sum(record.quantity), 0)::integer as recorded_manual_quantity,
         count(*)::integer as manual_entry_count
  from public.manual_production_records record
  where record.pcp_import_batch_id = p_batch_id
    and record.traceability_type = 'aggregate_untraceable'
    and coalesce(record.status, 'approved') = 'approved'
  group by record.stage_code
),
lot_remaining as (
  select stage.*, lot.created_at as lot_created_at,
         greatest(stage.required_pieces - stage.replacement_pending_pieces - stage.traceable_completed_pieces, 0)::integer as traceable_remaining,
         coalesce(manual.recorded_manual_quantity, 0)::integer as batch_manual_quantity
  from lot_stage stage
  left join public.production_lots lot on lot.id = stage.lot_id
  left join manual_stage manual on manual.stage_code = stage.stage_code
),
lot_allocated as (
  select remaining.*,
         greatest(least(
           remaining.traceable_remaining,
           remaining.batch_manual_quantity - coalesce(sum(remaining.traceable_remaining) over (
             partition by remaining.stage_code
             order by remaining.lot_created_at nulls last, remaining.lot_id
             rows between unbounded preceding and 1 preceding
           ), 0)
         ), 0)::integer as manual_quantity
  from lot_remaining remaining
),
lot_effective as (
  select allocated.*,
         least(allocated.required_pieces - allocated.replacement_pending_pieces,
               allocated.traceable_completed_pieces + allocated.manual_quantity)::integer as effective_completed_pieces
  from lot_allocated allocated
),
batch_effective as (
  select batch.*,
         coalesce(manual.recorded_manual_quantity, 0)::integer as recorded_manual_quantity,
         least(greatest(batch.required_pieces - batch.replacement_pending_pieces - batch.traceable_completed_pieces, 0),
               coalesce(manual.recorded_manual_quantity, 0))::integer as manual_quantity,
         coalesce(manual.manual_entry_count, 0)::integer as manual_entry_count
  from batch_stage batch
  left join manual_stage manual on manual.stage_code = batch.stage_code
)
select jsonb_build_object(
  'batch_id', p_batch_id,
  'batch_completed', not exists (
    select 1 from batch_effective stage
    where stage.required_pieces > 0
      and (stage.replacement_pending_pieces > 0
        or stage.traceable_completed_pieces + stage.manual_quantity < stage.required_pieces)
  ),
  'batch_stages', coalesce((
    select jsonb_agg(jsonb_build_object(
      'stage_code', batch.stage_code,
      'stage_label', batch.stage_label,
      'stage_order', batch.stage_order,
      'required_pieces', batch.required_pieces,
      'traceable_completed_pieces', batch.traceable_completed_pieces,
      'replacement_pending_pieces', batch.replacement_pending_pieces,
      'manual_quantity', batch.manual_quantity,
      'recorded_manual_quantity', batch.recorded_manual_quantity,
      'completed_pieces', least(batch.required_pieces - batch.replacement_pending_pieces,
                                batch.traceable_completed_pieces + batch.manual_quantity),
      'effective_completed_pieces', least(batch.required_pieces - batch.replacement_pending_pieces,
                                          batch.traceable_completed_pieces + batch.manual_quantity),
      'remaining_pieces', greatest(batch.required_pieces - batch.traceable_completed_pieces - batch.manual_quantity, 0),
      'progress_percent', case when batch.required_pieces > 0 then round((
        100.0 * least(batch.required_pieces - batch.replacement_pending_pieces,
                      batch.traceable_completed_pieces + batch.manual_quantity) / batch.required_pieces
      )::numeric, 2) else 100.0::numeric end,
      'traceable_collection_required', coalesce(policy.traceable_collection_required, true),
      'manual_quantity_allowed', coalesce(policy.manual_quantity_allowed, false),
      'manual_entry_count', batch.manual_entry_count
    ) order by batch.stage_order)
    from batch_effective batch
    left join public.production_stage_policies policy on policy.stage_code = batch.stage_code
  ), '[]'::jsonb),
  'lot_stages', coalesce((
    select jsonb_object_agg(lot.lot_id::text, lot.stages)
    from (
      select stage.lot_id,
             jsonb_agg(jsonb_build_object(
               'stage_code', stage.stage_code,
               'stage_label', stage.stage_label,
               'stage_order', stage.stage_order,
               'required_pieces', stage.required_pieces,
               'traceable_completed_pieces', stage.traceable_completed_pieces,
               'replacement_pending_pieces', stage.replacement_pending_pieces,
               'manual_quantity', stage.manual_quantity,
               'completed_pieces', stage.effective_completed_pieces,
               'effective_completed_pieces', stage.effective_completed_pieces,
               'remaining_pieces', greatest(stage.required_pieces - stage.effective_completed_pieces, 0),
               'progress_percent', case when stage.required_pieces > 0
                 then round((100.0 * stage.effective_completed_pieces / stage.required_pieces)::numeric, 2)
                 else 100.0::numeric end,
               'traceable_collection_required', coalesce(policy.traceable_collection_required, true),
               'manual_quantity_allowed', coalesce(policy.manual_quantity_allowed, false)
             ) order by stage.stage_order) as stages
      from lot_effective stage
      left join public.production_stage_policies policy on policy.stage_code = stage.stage_code
      group by stage.lot_id
    ) lot
  ), '{}'::jsonb)
);
$function$;

revoke all on function public.get_lot_route_stage_progress(uuid) from public, anon;
grant execute on function public.get_lot_route_stage_progress(uuid) to authenticated, service_role;

create or replace function public.get_lot_route_completion_metrics(p_batch_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $function$
with pieces as materialized (
  select root.id, root.lot_id, root.pcp_import_batch_id,
         accounting.replacement_pending,
         public.canonicalize_production_route(
           coalesce(root.route_steps, '{}'::text[])
           || case when coalesce(root.requires_cut, false) then array['cut']::text[] else '{}'::text[] end
           || case when coalesce(root.requires_edge, false) then array['edge']::text[] else '{}'::text[] end
           || case when coalesce(root.requires_cnc, false) then array['cnc']::text[] else '{}'::text[] end
           || case when coalesce(root.requires_joinery, false) or coalesce(root.manual_joinery, false) then array['joinery']::text[] else '{}'::text[] end
           || case when coalesce(root.requires_separation, false) then array['separation']::text[] else '{}'::text[] end
           || case when coalesce(root.requires_packaging, false) then array['packaging']::text[] else '{}'::text[] end
         ) as required_steps,
         public.canonicalize_production_route(effective.completed_steps) as completed_steps
  from public.production_piece_accounting accounting
  join public.production_pieces root on root.id = accounting.root_piece_id
  left join public.production_pieces effective on effective.id = accounting.effective_piece_id
  where root.pcp_import_batch_id = p_batch_id
    and lower(coalesce(root.status, '')) not in ('cancelled', 'canceled')
),
piece_metrics as (
  select piece.id, piece.lot_id, piece.pcp_import_batch_id, piece.replacement_pending,
         count(*) filter (where route.stage_code is not null and coalesce(policy.traceable_collection_required, true))::integer as required_operations,
         count(*) filter (where route.stage_code is not null and coalesce(policy.traceable_collection_required, true)
                           and route.stage_code = any(piece.completed_steps))::integer as completed_operations
  from pieces piece
  left join lateral unnest(piece.required_steps) route(stage_code) on true
  left join public.production_stage_policies policy on policy.stage_code = route.stage_code
  group by piece.id, piece.lot_id, piece.pcp_import_batch_id, piece.replacement_pending
),
lot_metrics as (
  select metric.lot_id, count(*)::integer as total_pieces,
         count(*) filter (where metric.required_operations > 0 and metric.required_operations = metric.completed_operations)::integer as ready_for_separation_pieces,
         count(*) filter (where metric.replacement_pending)::integer as replacement_pending_pieces,
         coalesce(sum(metric.required_operations), 0)::integer as total_operations,
         coalesce(sum(metric.completed_operations), 0)::integer as completed_operations
  from piece_metrics metric group by metric.lot_id
),
batch_metrics as (
  select count(*)::integer as total_pieces,
         count(*) filter (where metric.required_operations > 0 and metric.required_operations = metric.completed_operations)::integer as ready_for_separation_pieces,
         count(*) filter (where metric.replacement_pending)::integer as replacement_pending_pieces,
         coalesce(sum(metric.required_operations), 0)::integer as total_operations,
         coalesce(sum(metric.completed_operations), 0)::integer as completed_operations
  from piece_metrics metric
)
select jsonb_build_object(
  'batch_id', p_batch_id,
  'batch_summary', (select jsonb_build_object(
    'total_pieces', batch.total_pieces,
    'ready_for_separation_pieces', batch.ready_for_separation_pieces,
    'replacement_pending_pieces', batch.replacement_pending_pieces,
    'total_operations', batch.total_operations,
    'completed_operations', batch.completed_operations,
    'progress_percent', case when batch.total_operations > 0 then round((100.0 * batch.completed_operations / batch.total_operations)::numeric, 2) else 0.0::numeric end,
    'ready_for_separation', batch.total_pieces > 0 and batch.replacement_pending_pieces = 0 and batch.ready_for_separation_pieces = batch.total_pieces
  ) from batch_metrics batch),
  'lot_summaries', coalesce((select jsonb_object_agg(lot.lot_id::text, jsonb_build_object(
    'total_pieces', lot.total_pieces,
    'ready_for_separation_pieces', lot.ready_for_separation_pieces,
    'replacement_pending_pieces', lot.replacement_pending_pieces,
    'total_operations', lot.total_operations,
    'completed_operations', lot.completed_operations,
    'progress_percent', case when lot.total_operations > 0 then round((100.0 * lot.completed_operations / lot.total_operations)::numeric, 2) else 0.0::numeric end,
    'ready_for_separation', lot.total_pieces > 0 and lot.replacement_pending_pieces = 0 and lot.ready_for_separation_pieces = lot.total_pieces
  )) from lot_metrics lot), '{}'::jsonb)
);
$function$;

revoke all on function public.get_lot_route_completion_metrics(uuid) from public, anon;
grant execute on function public.get_lot_route_completion_metrics(uuid) to authenticated, service_role;

create or replace function public.reconcile_general_lot_completion(p_batch_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_progress jsonb;
  v_batch_completed boolean;
  v_total_operations integer := 0;
  v_completed_operations integer := 0;
  v_completed_parts integer := 0;
begin
  if p_batch_id is null then return; end if;

  v_progress := public.get_lot_route_stage_progress(p_batch_id);
  v_batch_completed := coalesce((v_progress->>'batch_completed')::boolean, false);

  with lot_progress as (
    select lot.id,
           not exists (
             select 1 from jsonb_array_elements(coalesce(v_progress->'lot_stages'->(lot.id::text), '[]'::jsonb)) stage(value)
             where coalesce((stage.value->>'required_pieces')::integer, 0) > 0
               and coalesce((stage.value->>'remaining_pieces')::integer, 0) > 0
           ) as is_complete
    from public.production_lots lot
    where lot.pcp_import_batch_id = p_batch_id
  )
  update public.production_lots lot
  set status = 'closed', current_status = 'completed', current_stage = 'completed',
      current_step = 'completed', progress_percent = 100,
      produced_quantity = coalesce(nullif(lot.planned_quantity, 0), lot.produced_quantity),
      approved_quantity = coalesce(nullif(lot.planned_quantity, 0), lot.approved_quantity),
      pending_quantity = 0, actual_end = coalesce(lot.actual_end, now()),
      closed_at = coalesce(lot.closed_at, now()), updated_at = now()
  from lot_progress progress
  where lot.id = progress.id and progress.is_complete
    and lot.status not in ('closed', 'shipped', 'cancelled');

  select coalesce(sum((stage.value->>'required_pieces')::integer), 0),
         coalesce(sum((stage.value->>'effective_completed_pieces')::integer), 0)
    into v_total_operations, v_completed_operations
  from jsonb_array_elements(coalesce(v_progress->'batch_stages', '[]'::jsonb)) stage(value);

  select coalesce(sum(case when lot.status in ('closed', 'shipped')
    then coalesce(nullif(lot.planned_quantity, 0), 0) else 0 end), 0)::integer
  into v_completed_parts
  from public.production_lots lot where lot.pcp_import_batch_id = p_batch_id;

  update public.promob_import_batches batch
  set completed_operations = v_completed_operations,
      total_operations = greatest(coalesce(batch.total_operations, 0), v_total_operations),
      progress_percent = case when v_total_operations > 0 then round((100.0 * v_completed_operations / v_total_operations)::numeric, 2) else batch.progress_percent end,
      completed_parts = case when v_batch_completed then coalesce(batch.total_parts, v_completed_parts) else greatest(coalesce(batch.completed_parts, 0), least(v_completed_parts, coalesce(batch.total_parts, v_completed_parts))) end,
      pending_parts = case when v_batch_completed then 0 else greatest(coalesce(batch.total_parts, 0) - greatest(coalesce(batch.completed_parts, 0), v_completed_parts), 0) end
  where batch.id = p_batch_id;
end;
$$;

revoke execute on function public.reconcile_general_lot_completion(uuid) from public, anon, authenticated;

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
  if p_piece_id is null then return; end if;

  select * into v_piece from public.production_pieces where id = p_piece_id for update;
  if v_piece.id is null or coalesce(v_piece.is_replacement, false) is false then return; end if;

  select coalesce(array_agg(route.step_code order by route.first_position), '{}'::text[])
    into v_route
  from (
    select normalized.step_code, min(normalized.position) as first_position
    from (
      select public.normalize_replacement_step_code(source.raw_step) as step_code, source.position
      from unnest(coalesce(v_piece.route_steps, '{}'::text[])) with ordinality as source(raw_step, position)
    ) normalized
    where normalized.step_code is not null
    group by normalized.step_code
  ) route;

  if cardinality(v_route) = 0 then return; end if;

  select coalesce(array_agg(route.step_code order by route.position), '{}'::text[])
    into v_completed
  from unnest(v_route) with ordinality as route(step_code, position)
  where exists (
    select 1 from public.production_stage_readings reading
    where reading.piece_id = v_piece.id and reading.status = 'approved'
      and public.normalize_replacement_step_code(reading.step_name) = route.step_code
  );

  select route.step_code into v_next_step
  from unnest(v_route) with ordinality as route(step_code, position)
  where not (route.step_code = any(v_completed))
  order by route.position limit 1;

  v_is_complete := v_next_step is null;

  update public.production_pieces
  set completed_steps = v_completed, current_stage = coalesce(v_next_step, 'Concluída'),
      status = case when v_is_complete then 'completed' else 'in_progress' end,
      production_status = case when v_is_complete then 'completed' else 'approved' end,
      replacement_status = case when v_is_complete then 'replaced' else 'in_production' end,
      updated_at = now()
  where id = v_piece.id;

  update public.replacement_orders
  set status = case when v_is_complete then 'completed' else 'in_production' end,
      completed_at = case when v_is_complete then coalesce(completed_at, now()) else null end,
      updated_at = now()
  where replacement_piece_id = v_piece.id and status <> 'cancelled';

  update public.production_pieces original
  set replacement_status = case when v_is_complete then 'replaced' else 'in_production' end,
      status = case when v_is_complete then 'replaced' else original.status end,
      updated_at = now()
  where original.id = v_piece.original_piece_id;

  perform public.reconcile_general_lot_completion(v_piece.pcp_import_batch_id);
end;
$$;

revoke execute on function public.reconcile_replacement_piece_trail(uuid) from public, anon, authenticated;

-- Recalcula as trilhas antigas e os lotes afetados usando o ledger físico.
do $$
declare v_piece record;
begin
  for v_piece in select id from public.production_pieces where is_replacement is true loop
    perform public.reconcile_replacement_piece_trail(v_piece.id);
  end loop;
end;
$$;

comment on function public.reconcile_replacement_piece_trail(uuid) is
  'Reconstrói a trilha da substituta por leituras aprovadas e fecha o lote somente após todas as etapas obrigatórias.';

commit;
