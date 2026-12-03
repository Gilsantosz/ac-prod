-- Consulta mais rápida: escopo de leitura calculado sem conferência linha a linha.
--
-- Medição (03/12/2026, sessão real de cada usuário ativo, setor LSM):
-- * public.current_profile_readable_order_ids() levava ~680 ms por requisição
--   para supervisores e gerentes de qualidade (e ~90 ms para o administrador).
--   Quase tudo vinha do filtro final em sector_workspace.production_orders, que
--   chama private.ws_matches_in_sector uma vez por pedido (~1 ms cada, 1.103
--   pedidos). A política production_pieces_scoped_read chama essa função em
--   toda leitura de peças de quem não é administrador (Consulta, resumo,
--   peças, cargas), então o custo se repetia em cada tela.
-- * production_lots_scoped_read calculava a lista de lotes legíveis também
--   para o administrador, embora as políticas irmãs de peças e itens do lote
--   já pulem esse cálculo para quem tem acesso global às células.
-- * get_active_mes_alert_count_v1 era uma função SQL com SET (não pode ser
--   expandida pelo planejador), então a consulta com as quatro políticas de
--   alert_logs era replanejada a cada chamada.
--
-- Equivalência:
-- * Para p_relation = 'production_orders', ws_matches_in_sector só usa a linha
--   para achar o dono (ws_ownership, chave única (relation_name, resource_id))
--   e, sem dono, para ws_infer_sector. Com dono, o resultado depende apenas do
--   contexto da requisição e do setor dono. Por isso a conferência é feita uma
--   vez por setor dono (com um pedido real desse setor) e linha a linha só para
--   pedidos sem dono, como antes.
-- * Para o administrador, current_profile_readable_lot_ids() devolve
--   sector_workspace.production_lots, o mesmo conjunto que a política
--   restritiva workspace_selected_read já exige; o atalho não muda o resultado.
-- * Conferido em produção antes da aplicação, numa transação desfeita: mesmos
--   pedidos e lotes para os 8 usuários ativos nos 2 setores; acessos negados
--   continuam negados.
--
-- Reversão: supabase/rollbacks/20261203050000_readable_scope_fast_paths_v1.sql

set local lock_timeout = '3s';

-- Pedidos de p_ids que passam no filtro de sector_workspace.production_orders.
create or replace function private.ws_orders_in_requested_sector_v1(p_ids uuid[])
returns setof uuid
language plpgsql
stable
security definer
set search_path to 'pg_catalog'
as $fn$
begin
  return query
  with candidates as materialized (
    select o.id, w.sector_id
      from public.production_orders o
      left join private.ws_ownership w
        on w.relation_name = 'production_orders' and w.resource_id = o.id::text
     where o.id = any (p_ids)
  ),
  owner_sample as materialized (
    select distinct on (c.sector_id) c.sector_id, c.id
      from candidates c
     where c.sector_id is not null
     order by c.sector_id, c.id
  ),
  sector_ok as materialized (
    select s.sector_id
      from owner_sample s
      join public.production_orders o on o.id = s.id
     where private.ws_matches_in_sector((select private.ws_requested_sector()), 'production_orders', to_jsonb(o.*))
  )
  select c.id from candidates c where c.sector_id in (select sector_ok.sector_id from sector_ok)
  union all
  select c.id
    from candidates c
    join public.production_orders o on o.id = c.id
   where c.sector_id is null
     and private.ws_matches_in_sector((select private.ws_requested_sector()), 'production_orders', to_jsonb(o.*));
end
$fn$;
revoke all on function private.ws_orders_in_requested_sector_v1(uuid[]) from public, anon, authenticated;

create or replace function public.current_profile_readable_order_ids()
returns setof uuid
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public'
set plan_cache_mode to 'force_generic_plan'
as $function$
DECLARE allowed_cells text[]; allowed_lots uuid[];
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RETURN; END IF;
  IF public.current_profile_has_global_cell_access() THEN
    -- Mesmo conjunto de sector_workspace.production_orders.
    RETURN QUERY SELECT private.ws_orders_in_requested_sector_v1(ARRAY(SELECT id FROM public.production_orders));
    RETURN;
  END IF;
  allowed_cells := ARRAY(SELECT private.current_profile_authorized_cells());
  allowed_lots := ARRAY(SELECT public.current_profile_readable_lot_ids());
  RETURN QUERY
    WITH allowed AS MATERIALIZED (SELECT unnest(allowed_cells) AS name),
    authorized_lots AS MATERIALIZED (SELECT unnest(allowed_lots) AS id),
    accessible AS (
      SELECT entry.production_order_id AS id FROM sector_workspace.production_entries entry
      JOIN allowed ON allowed.name=entry.cell WHERE entry.cell=ANY(allowed_cells)
      UNION
      SELECT coalesce(lot.production_order_id,lot.order_id) FROM sector_workspace.production_lots lot
      JOIN authorized_lots ON authorized_lots.id=lot.id WHERE lot.id=ANY(allowed_lots)
    )
    SELECT private.ws_orders_in_requested_sector_v1(ARRAY(SELECT accessible.id FROM accessible));
END;
$function$;

-- Mesmo atalho das políticas irmãs production_pieces_scoped_read e
-- production_lot_items_scoped_read.
alter policy production_lots_scoped_read on public.production_lots
  using (((select public.current_profile_has_global_cell_access() as current_profile_has_global_cell_access)
          or (id in (select public.current_profile_readable_lot_ids() as current_profile_readable_lot_ids))));

-- PL/pgSQL guarda o plano por conexão; a consulta e as políticas são as mesmas.
create or replace function public.get_active_mes_alert_count_v1()
returns bigint
language plpgsql
stable
set search_path to 'public', 'pg_temp'
as $function$
BEGIN
  RETURN (SELECT count(*) FROM sector_workspace.alert_logs a
          WHERE (a.resolved IS FALSE OR a.resolved IS NULL));
END;
$function$;
