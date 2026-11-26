-- CSV de faltantes: carga (production_lot) ou pedido encerrado automaticamente
-- depois de toda a embalagem travava o arquivo inteiro com "Lote bloqueado,
-- encerrado, cancelado ou expedido", mesmo quando a peça já estava embalada e
-- o arquivo não mudaria nada nela (complemento sem reposição = no-op
-- 'already_completed' na aplicação). Caso real: lote geral 16037, cargas
-- 147488 e 147474 encerradas pelo gatilho ao concluir a embalagem → 174 conflitos.
--
-- A dispensa vale só para essa linha sem efeito. Continuam bloqueando em carga
-- ou pedido encerrado: peça listada como faltante, conclusão de peça ainda
-- aberta e conclusão de reposição. As demais checagens da peça (bloqueio,
-- retrabalho, não conformidade, roteiro) não mudam.
SET LOCAL lock_timeout='3s';
DO $migration$
DECLARE
  plan_fn regprocedure := 'private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure;
  apply_fn regprocedure := 'private.external_packaging_apply(uuid)'::regprocedure;
  d text;
  before_meta jsonb;
  -- Prévia: antes da checagem da carga, a linha de complemento já embalada e
  -- sem reposição encerra o CASE sem conflito.
  plan_old constant text := E'   when exists(select 1 from public.production_lots l where l.id=(p.before_state->>''lot_id'')::uuid and l.status in(''cancelled'',''shipped'',''closed'',''blocked_for_shipping'',''blocked'')';
  plan_new constant text := E'   when d.action=''complete'' and p.packaging_done and coalesce(jsonb_array_length(private.external_packaging_replacement_snapshot(d.root_piece_id,d.piece_id)->''orders''),0)=0 then null\n'
    || E'   when exists(select 1 from public.production_lots l where l.id=(p.before_state->>''lot_id'')::uuid and l.status in(''cancelled'',''shipped'',''closed'',''blocked_for_shipping'',''blocked'')';
  -- Aplicação: a mesma linha sem efeito não é barrada pela carga/pedido encerrado.
  apply_lot_old constant text := E'   or exists(select 1 from public.production_lots l where l.id=p.lot_id and l.status in(''cancelled'',''closed'',''shipped'',''blocked'',''blocked_for_shipping''))\n';
  apply_order_old constant text := E'   or exists(select 1 from public.production_orders o where o.id=coalesce(p.production_order_id,(select coalesce(l.production_order_id,l.order_id) from public.production_lots l where l.id=p.lot_id)) and o.status in(''cancelled'',''closed'',''shipped'',''blocked''))\n';
  noop constant text := E'not (d.action=''complete'' and coalesce(jsonb_array_length(replacement_snapshot->''orders''),0)=0 and (p.status in(''packed'',''inspected'',''ready_for_shipping'',''shipped'') or exists(select 1 from unnest(p.completed_steps) s where public.normalize_route_step_code(s)=''packaging'')))';
  apply_lot_new text := E'   or (' || noop || E' and exists(select 1 from public.production_lots l where l.id=p.lot_id and l.status in(''cancelled'',''closed'',''shipped'',''blocked'',''blocked_for_shipping'')))\n';
  apply_order_new text := E'   or (' || noop || E' and exists(select 1 from public.production_orders o where o.id=coalesce(p.production_order_id,(select coalesce(l.production_order_id,l.order_id) from public.production_lots l where l.id=p.lot_id)) and o.status in(''cancelled'',''closed'',''shipped'',''blocked'')))\n';
BEGIN
  -- Prévia
  d := pg_get_functiondef(plan_fn);
  IF position('then null' || E'\n' || plan_old in d) = 0 THEN
    IF (length(d) - length(replace(d, plan_old, ''))) / length(plan_old) <> 1 THEN
      RAISE EXCEPTION 'EXTERNAL_PLAN_SOURCE_CHANGED';
    END IF;
    SELECT to_jsonb(p) - 'prosrc' INTO before_meta FROM pg_proc p WHERE p.oid = plan_fn;
    EXECUTE replace(d, plan_old, plan_new);
    IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = plan_fn) IS DISTINCT FROM before_meta THEN
      RAISE EXCEPTION 'EXTERNAL_PLAN_METADATA_CHANGED';
    END IF;
  END IF;

  -- Aplicação
  d := pg_get_functiondef(apply_fn);
  IF position(noop in d) = 0 THEN
    IF (length(d) - length(replace(d, apply_lot_old, ''))) / length(apply_lot_old) <> 1
       OR (length(d) - length(replace(d, apply_order_old, ''))) / length(apply_order_old) <> 1 THEN
      RAISE EXCEPTION 'EXTERNAL_APPLY_SOURCE_CHANGED';
    END IF;
    SELECT to_jsonb(p) - 'prosrc' INTO before_meta FROM pg_proc p WHERE p.oid = apply_fn;
    d := replace(d, apply_lot_old, apply_lot_new);
    d := replace(d, apply_order_old, apply_order_new);
    EXECUTE d;
    IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = apply_fn) IS DISTINCT FROM before_meta THEN
      RAISE EXCEPTION 'EXTERNAL_APPLY_METADATA_CHANGED';
    END IF;
  END IF;
END
$migration$;
