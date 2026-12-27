-- Ajuste de 20261126210000_external_packaging_closed_lot_noop (revisão Codex):
-- a prévia dispensava o conflito de carga/pedido encerrado com p.packaging_done,
-- que também aceita só packaging_status='packed'. A aplicação reconhece a linha
-- sem efeito apenas por status embalado/expedido ou etapa de embalagem concluída.
-- Uma peça só com packaging_status='packed' passaria limpa na prévia e pararia
-- na aplicação. A prévia passa a usar exatamente o critério da aplicação.
SET LOCAL lock_timeout='3s';
DO $migration$
DECLARE
  plan_fn regprocedure := 'private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure;
  d text;
  before_meta jsonb;
  old_clause constant text := E'   when d.action=''complete'' and p.packaging_done and coalesce(jsonb_array_length(private.external_packaging_replacement_snapshot(d.root_piece_id,d.piece_id)->''orders''),0)=0 then null\n';
  new_clause constant text := E'   when d.action=''complete'' and (p.before_state->>''status'' in(''packed'',''inspected'',''ready_for_shipping'',''shipped'')\n'
    || E'     or exists(select 1 from unnest(p.completed_steps) s where (select route_code.code from pg_temp.external_packaging_route_codes route_code where route_code.input=coalesce(s,''''))=''packaging''))\n'
    || E'    and coalesce(jsonb_array_length(private.external_packaging_replacement_snapshot(d.root_piece_id,d.piece_id)->''orders''),0)=0 then null\n';
BEGIN
  d := pg_get_functiondef(plan_fn);
  IF position(new_clause in d) > 0 THEN RETURN; END IF;
  IF (length(d) - length(replace(d, old_clause, ''))) / length(old_clause) <> 1 THEN
    RAISE EXCEPTION 'EXTERNAL_PLAN_SOURCE_CHANGED';
  END IF;
  SELECT to_jsonb(p) - 'prosrc' INTO before_meta FROM pg_proc p WHERE p.oid = plan_fn;
  EXECUTE replace(d, old_clause, new_clause);
  IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = plan_fn) IS DISTINCT FROM before_meta THEN
    RAISE EXCEPTION 'EXTERNAL_PLAN_METADATA_CHANGED';
  END IF;
END
$migration$;
