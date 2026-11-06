-- Volta a leitura direta das reposições pela visão protegida.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $undo$
DECLARE def text := pg_get_functiondef('public.get_lot_route_metrics_bundle_v1(uuid)'::regprocedure);
BEGIN
  IF position($new$replacement_candidates as materialized (
  -- O índice da tabela base só pré-seleciona ids; as linhas vêm da visão protegida.
  SELECT coalesce(array_agg(candidate.id), '{}'::uuid[]) AS ids
  FROM public.replacement_orders candidate
  WHERE candidate.original_piece_id IN (SELECT id FROM authorized_piece_scope)
),
authorized_replacement_scope as materialized (
  SELECT replacement.* FROM sector_workspace.replacement_orders replacement
  WHERE replacement.id = ANY(((SELECT ids FROM replacement_candidates))::uuid[])
    AND replacement.original_piece_id IN (SELECT id FROM authorized_piece_scope)
),$new$ in def) = 0 THEN RAISE EXCEPTION 'Trecho otimizado não encontrado.'; END IF;
  EXECUTE replace(def, $new$replacement_candidates as materialized (
  -- O índice da tabela base só pré-seleciona ids; as linhas vêm da visão protegida.
  SELECT coalesce(array_agg(candidate.id), '{}'::uuid[]) AS ids
  FROM public.replacement_orders candidate
  WHERE candidate.original_piece_id IN (SELECT id FROM authorized_piece_scope)
),
authorized_replacement_scope as materialized (
  SELECT replacement.* FROM sector_workspace.replacement_orders replacement
  WHERE replacement.id = ANY(((SELECT ids FROM replacement_candidates))::uuid[])
    AND replacement.original_piece_id IN (SELECT id FROM authorized_piece_scope)
),$new$, $old$authorized_replacement_scope as materialized (
  SELECT replacement.* FROM sector_workspace.replacement_orders replacement
  WHERE replacement.original_piece_id IN (SELECT id FROM authorized_piece_scope)
),$old$);
END $undo$;
COMMIT;
