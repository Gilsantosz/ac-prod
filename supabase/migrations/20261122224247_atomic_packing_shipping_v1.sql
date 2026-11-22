-- Embalagem e expedição em uma única transação.
--
-- Antes, o navegador gravava volume, capa, lotes, eventos e peças em chamadas
-- separadas e ignorava os erros dos passos intermediários. Uma falha no meio
-- deixava remessa "enviada" com lotes não atualizados.
--
-- As funções são SECURITY INVOKER: RLS, has_permission() e o guard de setor
-- (ws_sector_write_guard) continuam valendo exatamente como nas gravações
-- diretas. Qualquer erro desfaz tudo.

create or replace function private.assert_lot_status_ok_v1(p_result jsonb, p_lot_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if coalesce((p_result->>'success')::boolean, false) is not true then
    raise exception 'LOT_STATUS_UPDATE_FAILED:% %', p_lot_id, coalesce(p_result->>'error', '')
      using errcode = 'P0001';
  end if;
end;
$$;

-- Fecha um volume e, quando a capa/lote inteiro está embalado, marca como 'packed'.
create or replace function public.close_packing_volume_v1(p_volume_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_volume public.packing_volumes%rowtype;
  v_lot_ids uuid[];
  v_all_closed boolean;
  v_all_packed boolean;
  v_lot uuid;
  v_marked_packed boolean := false;
begin
  if p_volume_id is null then
    raise exception 'VOLUME_REQUIRED' using errcode = '22023';
  end if;

  select * into v_volume from public.packing_volumes where id = p_volume_id for update;
  if not found then
    raise exception 'VOLUME_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.packing_volume_items where volume_id = p_volume_id) then
    raise exception 'VOLUME_EMPTY' using errcode = '22023',
      hint = 'Não é possível fechar um volume vazio. Bipe as peças primeiro.';
  end if;

  update public.packing_volumes
     set status = 'closed', closed_at = now(), closed_by = auth.uid()
   where id = p_volume_id
  returning * into v_volume;
  if not found then
    raise exception 'VOLUME_UPDATE_DENIED' using errcode = '42501';
  end if;

  if v_volume.customer_cover_id is not null then
    select coalesce(array_agg(id), '{}') into v_lot_ids
      from public.production_lots where customer_cover_id = v_volume.customer_cover_id;

    select not exists (select 1 from public.packing_volumes
                        where customer_cover_id = v_volume.customer_cover_id and status <> 'closed')
      into v_all_closed;

    select not exists (
      select 1 from public.production_pieces p
       where p.lot_id = any (v_lot_ids)
         and p.requires_packaging is distinct from false
         and not exists (
           select 1 from public.packing_volume_items i
             join public.packing_volumes v on v.id = i.volume_id
            where i.piece_id = p.id and v.customer_cover_id = v_volume.customer_cover_id))
      into v_all_packed;

    if v_all_closed and v_all_packed then
      update public.customer_covers set status = 'packed', closed_at = now(), closed_by = auth.uid()
       where id = v_volume.customer_cover_id;
      foreach v_lot in array v_lot_ids loop
        perform private.assert_lot_status_ok_v1(
          public.update_production_lot_status_safely(v_lot, 'packed'), v_lot);
      end loop;
      v_marked_packed := true;
    end if;
  elsif v_volume.lot_id is not null then
    select not exists (select 1 from public.packing_volumes
                        where lot_id = v_volume.lot_id and status <> 'closed')
      into v_all_closed;
    if v_all_closed then
      perform private.assert_lot_status_ok_v1(
        public.update_production_lot_status_safely(v_volume.lot_id, 'packed'), v_volume.lot_id);
      v_marked_packed := true;
    end if;
  end if;

  return jsonb_build_object('success', true, 'volume', to_jsonb(v_volume), 'packed', v_marked_packed);
end;
$$;

-- Reabre um volume fechado (somente admin/manager) e devolve capa/lotes para embalagem.
create or replace function public.reopen_packing_volume_v1(p_volume_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_volume public.packing_volumes%rowtype;
  v_lot uuid;
begin
  if public.get_my_role() is distinct from 'admin' and public.get_my_role() is distinct from 'manager' then
    raise exception 'VOLUME_REOPEN_PERMISSION_REQUIRED' using errcode = '42501',
      hint = 'Apenas administradores ou gerentes podem reabrir volumes fechados.';
  end if;

  update public.packing_volumes
     set status = 'open', closed_at = null, closed_by = null
   where id = p_volume_id
  returning * into v_volume;
  if not found then
    raise exception 'VOLUME_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_volume.customer_cover_id is not null then
    update public.customer_covers set status = 'packing', closed_at = null, closed_by = null
     where id = v_volume.customer_cover_id;
    for v_lot in select id from public.production_lots where customer_cover_id = v_volume.customer_cover_id loop
      perform private.assert_lot_status_ok_v1(
        public.update_production_lot_status_safely(v_lot, 'waiting_packaging'), v_lot);
    end loop;
  elsif v_volume.lot_id is not null then
    perform private.assert_lot_status_ok_v1(
      public.update_production_lot_status_safely(v_volume.lot_id, 'waiting_packaging'), v_volume.lot_id);
  end if;

  return jsonb_build_object('success', true, 'volume', to_jsonb(v_volume));
end;
$$;

-- Libera uma capa (ou lote) da embalagem para a expedição.
create or replace function public.release_packaging_to_shipping_v1(p_cover_id uuid default null, p_lot_id uuid default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_lot uuid;
  v_count integer := 0;
begin
  if (p_cover_id is null) = (p_lot_id is null) then
    raise exception 'COVER_OR_LOT_REQUIRED' using errcode = '22023';
  end if;
  if p_cover_id is not null then
    update public.customer_covers set status = 'packed', closed_at = now(), closed_by = auth.uid()
     where id = p_cover_id;
    if not found then
      raise exception 'COVER_NOT_FOUND' using errcode = 'P0002';
    end if;
    for v_lot in select id from public.production_lots where customer_cover_id = p_cover_id loop
      perform private.assert_lot_status_ok_v1(public.update_production_lot_status_safely(v_lot, 'packed'), v_lot);
      v_count := v_count + 1;
    end loop;
  else
    perform private.assert_lot_status_ok_v1(public.update_production_lot_status_safely(p_lot_id, 'packed'), p_lot_id);
    v_count := 1;
  end if;
  return jsonb_build_object('success', true, 'lots', v_count);
end;
$$;

-- Libera a remessa: valida o checklist sob lock (sem corrida entre validar e liberar)
-- e atualiza remessa, capa, lotes e eventos de uma vez.
create or replace function public.release_shipment_v1(p_shipment_id uuid, p_notes text default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_shipment public.shipments%rowtype;
  v_total integer;
  v_pending integer;
  v_lot uuid;
begin
  select * into v_shipment from public.shipments where id = p_shipment_id for update;
  if not found then
    raise exception 'SHIPMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_shipment.status = 'shipped' then
    return jsonb_build_object('success', true, 'shipment', to_jsonb(v_shipment), 'already_shipped', true);
  end if;

  select count(*), count(*) filter (where status = 'pending')
    into v_total, v_pending
    from public.shipment_items where shipment_id = p_shipment_id;
  if v_total = 0 then
    raise exception 'SHIPMENT_CHECKLIST_EMPTY' using errcode = '22023';
  end if;
  if v_pending > 0 then
    raise exception 'SHIPMENT_PENDING_ITEMS:%', v_pending using errcode = '22023',
      hint = 'Existem itens pendentes de bipagem e sem exceção liberada.';
  end if;

  update public.shipments
     set status = 'shipped', shipped_at = now(), shipped_by = auth.uid(), notes = nullif(btrim(p_notes), '')
   where id = p_shipment_id
  returning * into v_shipment;

  if v_shipment.customer_cover_id is not null then
    update public.customer_covers set status = 'shipped', shipped_at = now(), shipped_by = auth.uid()
     where id = v_shipment.customer_cover_id;
    for v_lot in select id from public.production_lots where customer_cover_id = v_shipment.customer_cover_id loop
      perform private.assert_lot_status_ok_v1(public.update_production_lot_status_safely(v_lot, 'shipped'), v_lot);
      insert into public.lot_step_events (lot_id, step_code, event_type, notes, quantity, user_id)
      values (v_lot, 'shipping', 'finish',
              'Expedição oficial da capa liberada 100% conferida: ' || v_shipment.shipment_code, 0, auth.uid());
    end loop;
  elsif v_shipment.lot_id is not null then
    perform private.assert_lot_status_ok_v1(
      public.update_production_lot_status_safely(v_shipment.lot_id, 'shipped'), v_shipment.lot_id);
    insert into public.lot_step_events (lot_id, step_code, event_type, notes, quantity, user_id)
    values (v_shipment.lot_id, 'shipping', 'finish',
            'Expedição oficial liberada 100% conferida: ' || v_shipment.shipment_code, 0, auth.uid());
  end if;

  return jsonb_build_object('success', true, 'shipment', to_jsonb(v_shipment));
end;
$$;

revoke all on function private.assert_lot_status_ok_v1(jsonb, uuid) from public, anon, authenticated;
revoke all on function public.close_packing_volume_v1(uuid) from public, anon;
revoke all on function public.reopen_packing_volume_v1(uuid) from public, anon;
revoke all on function public.release_packaging_to_shipping_v1(uuid, uuid) from public, anon;
revoke all on function public.release_shipment_v1(uuid, text) from public, anon;
grant execute on function public.close_packing_volume_v1(uuid) to authenticated;
grant execute on function public.reopen_packing_volume_v1(uuid) to authenticated;
grant execute on function public.release_packaging_to_shipping_v1(uuid, uuid) to authenticated;
grant execute on function public.release_shipment_v1(uuid, text) to authenticated;
-- O helper privado é chamado por funções INVOKER: o papel do cliente precisa de USAGE no schema.
grant execute on function private.assert_lot_status_ok_v1(jsonb, uuid) to authenticated;
