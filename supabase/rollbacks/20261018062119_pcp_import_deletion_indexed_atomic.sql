BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $guard$
DECLARE retained record;
BEGIN
 IF md5(pg_get_functiondef('public.delete_promob_import_batch(uuid)'::regprocedure)) NOT IN('b494c624962c10bf192b9c7558c1ac7b','18d9b740c58e066cfb23839439a85b39')
 OR(SELECT pg_get_userbyid(proowner)FROM pg_proc WHERE oid='public.delete_promob_import_batch(uuid)'::regprocedure)IS DISTINCT FROM 'postgres'
 OR(SELECT proacl::text FROM pg_proc WHERE oid='public.delete_promob_import_batch(uuid)'::regprocedure)IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'
 THEN RAISE EXCEPTION 'PCP_DELETE_ROLLBACK_SOURCE_CHANGED';END IF;
 IF to_regprocedure('private.can_cleanup_deleted_pcp_object(text,text,uuid)')IS NOT NULL
 AND(md5(pg_get_functiondef('private.can_cleanup_deleted_pcp_object(text,text,uuid)'::regprocedure)) IS DISTINCT FROM 'baee0af422d163b7985a74c0831b18f1'
 OR(SELECT pg_get_userbyid(proowner)FROM pg_proc WHERE oid='private.can_cleanup_deleted_pcp_object(text,text,uuid)'::regprocedure)IS DISTINCT FROM 'postgres')
 THEN RAISE EXCEPTION 'PCP_DELETE_ROLLBACK_CLEANUP_CHANGED';END IF;
 FOR retained IN SELECT * FROM(VALUES
  ('private.resume_deleted_pcp_cleanup_v1(uuid)','290f141c79f144c92738a9ade0a91ae1'),
  ('public.resume_deleted_pcp_cleanup_v1(uuid)','e0d64875e84578bdf0edce1c8e55084e')
 )expected(signature,body_hash)LOOP
  IF NOT coalesce((SELECT md5(pg_get_functiondef(p.oid))=retained.body_hash AND pg_get_userbyid(p.proowner)='postgres'
    FROM pg_proc p WHERE p.oid=to_regprocedure(retained.signature)),false)
  THEN RAISE EXCEPTION 'PCP_DELETE_ROLLBACK_RESUME_CHANGED';END IF;
 END LOOP;
END $guard$;
DROP POLICY IF EXISTS pcp_deleted_receipt_read ON storage.objects;
DROP POLICY IF EXISTS pcp_deleted_receipt_cleanup ON storage.objects;
REVOKE ALL ON FUNCTION private.can_cleanup_deleted_pcp_object(text,text,uuid)FROM authenticated,anon,service_role,PUBLIC;
REVOKE ALL ON FUNCTION public.resume_deleted_pcp_cleanup_v1(uuid)FROM authenticated,anon,service_role,PUBLIC;
REVOKE ALL ON FUNCTION private.resume_deleted_pcp_cleanup_v1(uuid)FROM authenticated,anon,service_role,PUBLIC;
CREATE OR REPLACE FUNCTION public.delete_promob_import_batch(p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_batch public.promob_import_batches%ROWTYPE;
  v_lot_ids uuid[] := ARRAY[]::uuid[];
  v_piece_ids uuid[] := ARRAY[]::uuid[];
  v_order_ids uuid[] := ARRAY[]::uuid[];
  v_has_production boolean := false;
  v_deleted_pieces integer := 0;
  v_deleted_lots integer := 0;
  v_deleted_orders integer := 0;
  v_preserved_readings integer := 0;
  v_preserved_events integer := 0;
BEGIN
  IF p_batch_id IS NULL THEN
    RAISE EXCEPTION 'ID da importação não pode ser nulo.';
  END IF;

  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM sector_workspace.profiles profile
    WHERE profile.id = auth.uid()
      AND profile.active IS TRUE
      AND profile.role IN ('admin', 'manager')
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Somente administradores ou gestores podem excluir/cancelar lotes PCP.';
  END IF;

  SELECT *
  INTO v_batch
  FROM sector_workspace.promob_import_batches
  WHERE id = p_batch_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Importação PCP não encontrada: %', p_batch_id;
  END IF;

  SELECT COALESCE(array_agg(DISTINCT lot.id), ARRAY[]::uuid[])
  INTO v_lot_ids
  FROM sector_workspace.production_lots lot
  WHERE lot.pcp_import_batch_id = p_batch_id
     OR (v_batch.generated_op_id IS NOT NULL AND (
          lot.order_id = v_batch.generated_op_id
          OR lot.production_order_id = v_batch.generated_op_id
        ));

  SELECT COALESCE(array_agg(DISTINCT piece.id), ARRAY[]::uuid[])
  INTO v_piece_ids
  FROM sector_workspace.production_pieces piece
  WHERE piece.pcp_import_batch_id = p_batch_id
     OR piece.lot_id = ANY(v_lot_ids)
     OR (v_batch.generated_op_id IS NOT NULL AND piece.production_order_id = v_batch.generated_op_id);

  SELECT COALESCE(array_agg(DISTINCT order_id), ARRAY[]::uuid[])
  INTO v_order_ids
  FROM (
    SELECT v_batch.generated_op_id AS order_id
    WHERE v_batch.generated_op_id IS NOT NULL
    UNION
    SELECT lot.order_id
    FROM sector_workspace.production_lots lot
    WHERE lot.id = ANY(v_lot_ids) AND lot.order_id IS NOT NULL
    UNION
    SELECT lot.production_order_id
    FROM sector_workspace.production_lots lot
    WHERE lot.id = ANY(v_lot_ids) AND lot.production_order_id IS NOT NULL
    UNION
    SELECT piece.production_order_id
    FROM sector_workspace.production_pieces piece
    WHERE piece.id = ANY(v_piece_ids) AND piece.production_order_id IS NOT NULL
  ) linked_orders;

  -- Eventos do tipo "note" criados durante a importação não representam início produtivo.
  v_has_production :=
    EXISTS (
      SELECT 1 FROM sector_workspace.production_stage_readings reading
      WHERE reading.piece_id = ANY(v_piece_ids)
         OR reading.lot_id = ANY(v_lot_ids)
         OR reading.production_order_id = ANY(v_order_ids)
    )
    OR EXISTS (
      SELECT 1 FROM sector_workspace.production_collection_events event
      WHERE event.pcp_import_batch_id = p_batch_id
         OR event.piece_id = ANY(v_piece_ids)
         OR event.lot_id = ANY(v_lot_ids)
         OR event.production_order_id = ANY(v_order_ids)
    )
    OR EXISTS (
      SELECT 1 FROM sector_workspace.production_entries entry
      WHERE entry.pcp_import_batch_id = p_batch_id
         OR entry.lot_id = ANY(v_lot_ids)
         OR entry.production_order_id = ANY(v_order_ids)
         OR entry.order_id = ANY(v_order_ids)
    )
    OR EXISTS (
      SELECT 1 FROM sector_workspace.production_events event
      WHERE event.event_type <> 'note'
        AND (
          event.piece_id = ANY(v_piece_ids)
          OR event.lot_id = ANY(v_lot_ids)
          OR event.production_order_id = ANY(v_order_ids)
        )
    );

  IF v_has_production THEN
    SELECT count(*) INTO v_preserved_readings
    FROM sector_workspace.production_stage_readings reading
    WHERE reading.piece_id = ANY(v_piece_ids)
       OR reading.lot_id = ANY(v_lot_ids)
       OR reading.production_order_id = ANY(v_order_ids);

    SELECT count(*) INTO v_preserved_events
    FROM sector_workspace.production_collection_events event
    WHERE event.pcp_import_batch_id = p_batch_id
       OR event.piece_id = ANY(v_piece_ids)
       OR event.lot_id = ANY(v_lot_ids)
       OR event.production_order_id = ANY(v_order_ids);

    UPDATE public.promob_import_batches
    SET status = 'cancelled',
        notes = concat_ws(
          E'\n',
          NULLIF(notes, ''),
          '[CANCELAMENTO] Produção já iniciada; histórico de coletas preservado em ' || now()::text
        )
    WHERE id = p_batch_id;

    UPDATE public.production_lots
    SET status = 'cancelled',
        current_status = 'cancelled',
        updated_at = now()
    WHERE id = ANY(v_lot_ids);

    UPDATE public.production_orders
    SET status = 'cancelled',
        updated_at = now()
    WHERE id = ANY(v_order_ids);

    -- Peças já lidas permanecem com seu estado histórico; peças nunca lidas são canceladas.
    UPDATE public.production_pieces piece
    SET status = CASE
          WHEN EXISTS (
            SELECT 1 FROM sector_workspace.production_stage_readings reading WHERE reading.piece_id = piece.id
          ) OR EXISTS (
            SELECT 1 FROM sector_workspace.production_collection_events event WHERE event.piece_id = piece.id
          ) THEN piece.status
          ELSE 'cancelled'
        END,
        is_active = false,
        updated_at = now()
    WHERE piece.id = ANY(v_piece_ids);

    UPDATE public.production_lot_items
    SET status = 'cancelled',
        updated_at = now()
    WHERE lot_id = ANY(v_lot_ids)
      AND status NOT IN ('completed', 'cancelled');

    UPDATE public.production_tags
    SET active = false,
        updated_at = now()
    WHERE lot_id = ANY(v_lot_ids)
       OR piece_id = ANY(v_piece_ids);

    -- Contadores são projeções derivadas e não constituem histórico de rastreabilidade.
    DELETE FROM public.production_realtime_counters
    WHERE lot_id = ANY(v_lot_ids);

    RETURN jsonb_build_object(
      'success', true,
      'mode', 'cancelled_preserving_history',
      'had_production', true,
      'batch_id', p_batch_id,
      'cancelled_lots', cardinality(v_lot_ids),
      'preserved_pieces', cardinality(v_piece_ids),
      'preserved_readings', v_preserved_readings,
      'preserved_collection_events', v_preserved_events
    );
  END IF;

  -- Nenhuma coleta ocorreu: exclusão completa e atômica.
  DELETE FROM public.quality_nonconformities
  WHERE piece_id = ANY(v_piece_ids)
     OR lot_id = ANY(v_lot_ids)
     OR production_order_id = ANY(v_order_ids);

  DELETE FROM public.occurrences
  WHERE piece_id = ANY(v_piece_ids)
     OR lot_id = ANY(v_lot_ids)
     OR production_order_id = ANY(v_order_ids)
     OR order_id = ANY(v_order_ids);

  DELETE FROM public.production_collection_events
  WHERE pcp_import_batch_id = p_batch_id
     OR piece_id = ANY(v_piece_ids)
     OR lot_id = ANY(v_lot_ids)
     OR production_order_id = ANY(v_order_ids);

  DELETE FROM public.production_entries
  WHERE pcp_import_batch_id = p_batch_id
     OR lot_id = ANY(v_lot_ids)
     OR production_order_id = ANY(v_order_ids)
     OR order_id = ANY(v_order_ids);

  DELETE FROM public.production_events
  WHERE piece_id = ANY(v_piece_ids)
     OR lot_id = ANY(v_lot_ids)
     OR production_order_id = ANY(v_order_ids);

  DELETE FROM public.production_stage_readings
  WHERE piece_id = ANY(v_piece_ids)
     OR lot_id = ANY(v_lot_ids)
     OR production_order_id = ANY(v_order_ids);

  DELETE FROM public.production_search_index
  WHERE entity_id = ANY(v_piece_ids)
     OR entity_id = ANY(v_lot_ids)
     OR entity_id = ANY(v_order_ids);

  DELETE FROM public.backup_files
  WHERE import_batch_id = p_batch_id
     OR lot_id = ANY(v_lot_ids)
     OR order_id = ANY(v_order_ids);

  DELETE FROM public.production_pieces
  WHERE id = ANY(v_piece_ids);
  GET DIAGNOSTICS v_deleted_pieces = ROW_COUNT;

  DELETE FROM public.production_lots
  WHERE id = ANY(v_lot_ids);
  GET DIAGNOSTICS v_deleted_lots = ROW_COUNT;

  DELETE FROM public.production_orders
  WHERE id = ANY(v_order_ids);
  GET DIAGNOSTICS v_deleted_orders = ROW_COUNT;

  DELETE FROM public.promob_import_batches
  WHERE id = p_batch_id;

  RETURN jsonb_build_object(
    'success', true,
    'mode', 'hard_deleted',
    'had_production', false,
    'batch_id', p_batch_id,
    'deleted_pieces', v_deleted_pieces,
    'deleted_lots', v_deleted_lots,
    'deleted_orders', v_deleted_orders
  );
END;
$function$

;
-- Keep all receipts, object identities and nonunique FK indexes for recovery.
NOTIFY pgrst,'reload schema';
COMMIT;
