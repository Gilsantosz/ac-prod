-- Desempenho de get_lot_route_metrics_bundle_v1 (média 3,0 s, pior 7,1 s em produção).
-- A visão protegida sector_workspace.replacement_orders (security_barrier) não recebe o
-- filtro "original_piece_id IN (...)": o setor era conferido em todas as reposições do
-- sistema a cada chamada. Agora o índice da tabela base pré-seleciona os ids e a visão
-- confere só esses. O filtro original continua aplicado, e as linhas continuam vindo da
-- visão: mesmo resultado, mesmas regras de setor e RLS (função SECURITY INVOKER).
SET LOCAL lock_timeout='3s';
DO $fix$
DECLARE
  target constant regprocedure := 'public.get_lot_route_metrics_bundle_v1(uuid)'::regprocedure;
  def text := pg_get_functiondef('public.get_lot_route_metrics_bundle_v1(uuid)'::regprocedure);
  old_fragment constant text := $old$authorized_replacement_scope as materialized (
  SELECT replacement.* FROM sector_workspace.replacement_orders replacement
  WHERE replacement.original_piece_id IN (SELECT id FROM authorized_piece_scope)
),$old$;
  new_fragment constant text := $new$replacement_candidates as materialized (
  -- O índice da tabela base só pré-seleciona ids; as linhas vêm da visão protegida.
  SELECT coalesce(array_agg(candidate.id), '{}'::uuid[]) AS ids
  FROM public.replacement_orders candidate
  WHERE candidate.original_piece_id IN (SELECT id FROM authorized_piece_scope)
),
authorized_replacement_scope as materialized (
  SELECT replacement.* FROM sector_workspace.replacement_orders replacement
  WHERE replacement.id = ANY(((SELECT ids FROM replacement_candidates))::uuid[])
    AND replacement.original_piece_id IN (SELECT id FROM authorized_piece_scope)
),$new$;
  before_meta jsonb;
BEGIN
  IF (length(def) - length(replace(def, old_fragment, ''))) / length(old_fragment) <> 1 THEN
    RAISE EXCEPTION 'TRACKING_REPLACEMENT_SCOPE_SOURCE_CHANGED' USING ERRCODE='55000';
  END IF;
  SELECT to_jsonb(p) - 'prosrc' INTO before_meta FROM pg_proc p WHERE p.oid = target;
  EXECUTE replace(def, old_fragment, new_fragment);
  IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = target) IS DISTINCT FROM before_meta THEN
    RAISE EXCEPTION 'TRACKING_REPLACEMENT_SCOPE_METADATA_CHANGED' USING ERRCODE='55000';
  END IF;
END $fix$;
