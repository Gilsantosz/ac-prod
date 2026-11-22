-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260801060144 / nome repair_replacement_collection_trail. Registro histórico: NÃO reaplicar.

begin;

create or replace function public.guard_replacement_piece_link()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.status in ('approved', 'released', 'in_production')
     and new.replacement_piece_id is null then
    raise exception 'A reposição precisa possuir peça substituta antes de entrar em produção.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_replacement_piece_link on public.replacement_orders;
create trigger trg_guard_replacement_piece_link
before insert or update on public.replacement_orders
for each row execute function public.guard_replacement_piece_link();

create or replace function public.release_piece_replacement(
  p_order_id uuid,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.replacement_orders%rowtype;
begin
  select * into v_order
  from public.replacement_orders
  where id = p_order_id
  for update;

  if v_order.id is null then
    raise exception 'Ordem de reposição não encontrada.';
  end if;
  if v_order.replacement_piece_id is null then
    raise exception 'Aprovação incompleta: a peça substituta ainda não foi criada.';
  end if;
  if v_order.status not in ('approved', 'released', 'in_production') then
    raise exception 'Status atual inválido para liberação: %', v_order.status;
  end if;
  if v_order.status = 'in_production' then
    return jsonb_build_object(
      'success', true,
      'idempotent', true,
      'status', v_order.status,
      'replacement_piece_id', v_order.replacement_piece_id
    );
  end if;

  update public.replacement_orders
  set status = 'in_production',
      released_at = coalesce(released_at, now()),
      updated_at = now()
  where id = p_order_id;

  update public.production_pieces
  set status = case when status = 'completed' then status else 'in_progress' end,
      replacement_status = case when replacement_status = 'replaced' then replacement_status else 'in_production' end,
      updated_at = now()
  where id = v_order.replacement_piece_id;

  return jsonb_build_object(
    'success', true,
    'status', 'in_production',
    'replacement_piece_id', v_order.replacement_piece_id
  );
end;
$$;

revoke execute on function public.release_piece_replacement(uuid, jsonb) from public, anon;
grant execute on function public.release_piece_replacement(uuid, jsonb) to authenticated;

do $$
declare
  v_order record;
begin
  for v_order in
    select id
    from public.replacement_orders
    where status in ('approved', 'released', 'in_production')
      and replacement_piece_id is null
    for update
  loop
    update public.replacement_orders
    set status = 'requested',
        released_at = null,
        updated_at = now()
    where id = v_order.id;

    perform public.approve_piece_replacement(
      v_order.id,
      jsonb_build_object('selected_cells', '[]'::jsonb)
    );
  end loop;
end;
$$;

comment on function public.guard_replacement_piece_link() is
  'Impede ordens de reposição ativas sem peça substituta rastreável.';
comment on function public.release_piece_replacement(uuid, jsonb) is
  'Libera somente reposições aprovadas que já possuem peça substituta vinculada.';

commit;
