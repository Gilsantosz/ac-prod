-- Desfaz 20261211003000_replacement_single_piece_accounting_v1: as três funções voltam ao texto exato
-- anterior (hash conferido antes e depois). Não desfaz o reparo de dados; para
-- isso existe supabase/maintenance/rollback_replacement_closed_originals_repair_v1.sql.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

DO $rollback$
DECLARE
  spec record;
  definition text;
  before_meta jsonb;
  n integer;
BEGIN
  FOR spec IN
    SELECT * FROM (VALUES
      -- Aplicação do CSV de faltantes: ao concluir a reposição pelo relatório oficial, encerra também a peça original.
      ('private.external_packaging_apply(uuid)'::regprocedure, '960b1d34fa9fd6a096370a77ef04913f', '16197c45ce1f3834ba391d01a41ced1f',
       ARRAY[
        $old$    updated_at=now() where id=p.id;
   -- The official report closes the whole replacement chain, as the replacement
   -- station does: every superseded original leaves the active accounting and the
   -- physical piece stays represented once, by the piece that replaced it.
   if replacement_snapshot is not null then
    update public.production_pieces set status='replaced',replacement_status='replaced',current_stage='completed',updated_at=now()
     where id in(select value::uuid from jsonb_array_elements_text(replacement_snapshot->'piece_ids'))
      and id<>p.id and pcp_import_batch_id=i.batch_id and status not in('cancelled','replaced');
   end if;
   update private.external_packaging_decisions set processed=true,result='externally_completed',$old$
       ],
       ARRAY[
        $new$    updated_at=now() where id=p.id;
   update private.external_packaging_decisions set processed=true,result='externally_completed',$new$
       ]),
      -- Integridade do pedido: a original com reposição viva não é contada de novo.
      ('public.calcular_integridade_do_lote_impl(uuid)'::regprocedure, 'f0baca92cbd7f683d192f7776b605cef', '92eff17f3f480aeed13d2aa8306221d1',
       ARRAY[
        $old$    WHERE piece.lot_id=p_lot_id AND piece.status<>'cancelled' AND piece.status<>'replaced'
      AND NOT (piece.id=ANY(v_superseded))
$old$,
        $old$FROM sector_workspace.production_pieces WHERE lot_id = p_lot_id AND status <> 'cancelled' AND status <> 'replaced' AND NOT (id = ANY(v_superseded))$old$,
        $old$  WHERE piece.lot_id = p_lot_id
    AND piece.status <> 'cancelled'
    AND piece.status <> 'replaced'
    AND NOT (piece.id = ANY(v_superseded));
$old$,
        $old$  -- Uma peça física conta uma única vez: a original que já tem peça de reposição
  -- viva é representada pela reposição, que mantém o vínculo com a original.
  SELECT COALESCE(array_agg(DISTINCT successor.original_piece_id), '{}'::uuid[]) INTO v_superseded
  FROM sector_workspace.production_pieces successor
  WHERE successor.lot_id = p_lot_id
    AND successor.is_replacement IS TRUE
    AND successor.original_piece_id IS NOT NULL
    AND successor.original_piece_id <> successor.id
    AND successor.status <> 'cancelled';

  -- Contagens de peças canônicas
$old$,
        $old$  v_can_close boolean := false;
  v_superseded uuid[] := '{}'::uuid[];
BEGIN
$old$
       ],
       ARRAY[
        $new$    WHERE piece.lot_id=p_lot_id AND piece.status<>'cancelled' AND piece.status<>'replaced'
$new$,
        $new$FROM sector_workspace.production_pieces WHERE lot_id = p_lot_id AND status <> 'cancelled' AND status <> 'replaced'$new$,
        $new$  WHERE piece.lot_id = p_lot_id
    AND piece.status <> 'cancelled'
    AND piece.status <> 'replaced';
$new$,
        $new$  -- Contagens de peças canônicas
$new$,
        $new$  v_can_close boolean := false;
BEGIN
$new$
       ]),
      -- Cargas do lote geral na Consulta: a mesma regra.
      ('public.get_consultation_lot_loads_v1(uuid[])'::regprocedure, 'b039cca9c93afad6a9112b30431d7d1a', 'fe8b4037d5ca6fdc8896add70610e31e',
       ARRAY[
        $old$      AND st.folded NOT IN ('cancelled', 'canceled', 'cancelado', 'cancelada', 'replaced', 'substituido', 'substituida')
      AND NOT EXISTS (SELECT 1 FROM superseded s WHERE s.piece_id = p.id)
    GROUP BY 1, 2, 3, 4, 5
$old$,
        $old$  ), superseded AS MATERIALIZED (
    -- Uma peça física conta uma única vez: a original que já tem peça de
    -- reposição viva sai da contagem; quem a representa é a reposição, que
    -- mantém o vínculo com a rastreabilidade original (original_piece_id).
    SELECT DISTINCT rp.original_piece_id AS piece_id
    FROM public.production_pieces rp
    WHERE rp.lot_id IN (SELECT member_lots.lot_id FROM member_lots)
      AND rp.is_replacement IS TRUE
      AND rp.is_active IS TRUE
      AND rp.original_piece_id IS NOT NULL
      AND rp.original_piece_id <> rp.id
      AND private.consultation_fold_v2(btrim(rp.status)) NOT IN ('cancelled', 'canceled', 'cancelado', 'cancelada')
  ), pieces AS MATERIALIZED (
$old$
       ],
       ARRAY[
        $new$      AND st.folded NOT IN ('cancelled', 'canceled', 'cancelado', 'cancelada', 'replaced', 'substituido', 'substituida')
    GROUP BY 1, 2, 3, 4, 5
$new$,
        $new$  ), pieces AS MATERIALIZED (
$new$
       ])
    ) AS s(fn, before_hash, after_hash, olds, news)
  LOOP
    definition := pg_get_functiondef(spec.fn);
    -- Reexecução: a função já está na versão de destino.
    CONTINUE WHEN md5(definition) = spec.after_hash;
    IF md5(definition) <> spec.before_hash THEN
      RAISE EXCEPTION 'REPLACEMENT_SINGLE_PIECE_SOURCE_DRIFT: %', spec.fn;
    END IF;
    SELECT to_jsonb(p) - 'prosrc' INTO before_meta FROM pg_proc p WHERE p.oid = spec.fn;
    FOR n IN 1..cardinality(spec.olds) LOOP
      definition := replace(definition, spec.olds[n], spec.news[n]);
    END LOOP;
    EXECUTE definition;
    IF md5(pg_get_functiondef(spec.fn)) <> spec.after_hash THEN
      RAISE EXCEPTION 'REPLACEMENT_SINGLE_PIECE_RESULT_DRIFT: %', spec.fn;
    END IF;
    IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = spec.fn) IS DISTINCT FROM before_meta THEN
      RAISE EXCEPTION 'REPLACEMENT_SINGLE_PIECE_METADATA_CHANGED: %', spec.fn;
    END IF;
  END LOOP;
END
$rollback$;

COMMIT;
