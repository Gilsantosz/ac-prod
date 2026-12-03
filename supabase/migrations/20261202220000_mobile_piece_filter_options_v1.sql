-- Opções existentes de lote, pedido e cor para restringir, de forma opcional, a
-- "Consulta pelo celular". Só leitura: roda como o usuário logado (SECURITY
-- INVOKER), exige o mesmo acesso e o mesmo setor selecionado da busca de peças e
-- respeita o RLS das tabelas. Não concede acesso novo.
--   lot   -> lotes gerais mais recentes (até p_limit).
--   order -> pedidos do lote informado em p_lot.
--   color -> cores do lote em p_lot, e do pedido p_order quando informado.
-- Pedido e cor sem lote retornam lista vazia com requires_lot=true.
create or replace function public.list_mobile_piece_filter_options_v1(
  p_kind text,
  p_lot text default null,
  p_order text default null,
  p_limit integer default 60
) returns jsonb
language plpgsql
stable
security invoker
set search_path to 'pg_catalog'
as $function$
declare
  selected uuid;
  lot_text text := btrim(coalesce(p_lot, ''));
  order_text text := btrim(coalesce(p_order, ''));
  options jsonb;
  requires_lot boolean := false;
begin
  if current_user is distinct from 'authenticated' or auth.uid() is null
     or public.can_view_order_consultation() is distinct from true then
    raise exception 'MOBILE_PIECE_OPTIONS_ACCESS_DENIED' using errcode = '42501';
  end if;
  selected := private.ws_requested_sector();
  if selected is null then
    raise exception 'MOBILE_PIECE_OPTIONS_SECTOR_REQUIRED' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('lot', 'order', 'color')
     or p_limit is null or p_limit not between 1 and 100
     or char_length(lot_text) > 80 or char_length(order_text) > 80
     or lot_text ~ '[[:cntrl:]]' or order_text ~ '[[:cntrl:]]' then
    raise exception 'MOBILE_PIECE_OPTIONS_INVALID_INPUT' using errcode = '22023';
  end if;

  if p_kind = 'lot' then
    select coalesce(jsonb_agg(jsonb_build_object('value', o.value, 'context', o.context) order by o.created_at desc, o.value), '[]'::jsonb)
      into options
    from (
      select * from (
        select distinct on (btrim(b.general_lot_code)) btrim(b.general_lot_code) as value,
          b.file_name::text as context,
          coalesce(b.created_at, '1970-01-01 00:00:00+00'::timestamptz) as created_at
        from public.promob_import_batches b
        where lower(btrim(b.status)) in ('imported', 'completed', 'processed')
          and nullif(btrim(b.general_lot_code), '') is not null
        order by btrim(b.general_lot_code), coalesce(b.created_at, '1970-01-01 00:00:00+00'::timestamptz) desc
      ) latest
      order by latest.created_at desc, latest.value
      limit p_limit + 1
    ) o;
  elsif lot_text = '' then
    options := '[]'::jsonb;
    requires_lot := true;
  elsif p_kind = 'order' then
    select coalesce(jsonb_agg(jsonb_build_object('value', o.value, 'context', o.context) order by o.value), '[]'::jsonb)
      into options
    from (
      select btrim(l.order_number) as value, max(nullif(btrim(l.customer_name), ''))::text as context
      from public.production_lots l
      where l.pcp_import_batch_id in (
          select b.id from public.promob_import_batches b
          where lower(btrim(b.general_lot_code)) = lower(lot_text))
        and nullif(btrim(l.order_number), '') is not null
      group by btrim(l.order_number)
      order by btrim(l.order_number)
      limit p_limit + 1
    ) o;
  else
    select coalesce(jsonb_agg(jsonb_build_object('value', o.value, 'context', null) order by o.value), '[]'::jsonb)
      into options
    from (
      select btrim(p.color) as value
      from public.production_pieces p
      where p.pcp_import_batch_id in (
          select b.id from public.promob_import_batches b
          where lower(btrim(b.general_lot_code)) = lower(lot_text))
        and p.is_active is true
        and nullif(btrim(p.color), '') is not null
        and (order_text = '' or lower(btrim(p.order_number)) = lower(order_text)
          or p.lot_id in (
            select l.id from public.production_lots l
            where l.pcp_import_batch_id = p.pcp_import_batch_id
              and lower(btrim(l.order_number)) = lower(order_text)))
      group by btrim(p.color)
      order by btrim(p.color)
      limit p_limit + 1
    ) o;
  end if;

  return jsonb_build_object(
    'sector_id', selected,
    'kind', p_kind,
    'requires_lot', requires_lot,
    'has_more', jsonb_array_length(options) > p_limit,
    'options', coalesce((select jsonb_agg(item order by position) from (
      select item, position from jsonb_array_elements(options) with ordinality as e(item, position)
      order by position limit p_limit) trimmed), '[]'::jsonb)
  );
end;
$function$;

revoke all on function public.list_mobile_piece_filter_options_v1(text, text, text, integer) from public, anon;
grant execute on function public.list_mobile_piece_filter_options_v1(text, text, text, integer) to authenticated;
comment on function public.list_mobile_piece_filter_options_v1(text, text, text, integer)
  is 'Valores existentes de lote, pedido e cor para restringir opcionalmente a consulta móvel de peças. Somente leitura, no setor selecionado.';
