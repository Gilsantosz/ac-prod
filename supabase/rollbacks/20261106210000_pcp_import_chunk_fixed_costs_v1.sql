-- Desfaz 20261106210000 (volta exatamente ao texto anterior de commit_pcp_import).
DO $rollback$
DECLARE
  fn regprocedure := 'public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure;
  d text := pg_get_functiondef(fn);
BEGIN
  IF position('Pedido já completo: a atualização do upsert' in d) = 0 THEN RETURN; END IF;
  d := replace(d,
       E'      -- Candidatos pela tabela base (só ids); a view protegida decide a visibilidade.\n'
    || E'      AND l.id = ANY(ARRAY(SELECT candidate.id FROM public.production_lots candidate WHERE upper(candidate.lot_code) = upper(v_row_lot_code)))\n', '');
  d := replace(d,
       E'  WHERE batch_id = p_batch_id\n'
    || E'    AND id = ANY(ARRAY(SELECT candidate.id FROM public.pcp_import_rows candidate WHERE candidate.batch_id = p_batch_id));\n',
       E'  WHERE batch_id = p_batch_id;\n');
  d := replace(d,
       E'  WHERE l.id = x.lot_id\n'
    || E'    -- Lotes sem mudança neste bloco não são regravados (os valores já estão corretos).\n'
    || E'    AND (l.planned_quantity IS DISTINCT FROM x.piece_count\n'
    || E'      OR l.pending_quantity IS DISTINCT FROM x.piece_count\n'
    || E'      OR l.progress_percent IS DISTINCT FROM 0);\n',
       E'  WHERE l.id = x.lot_id;\n');
  d := replace(d,
       E'    IF v_order_id IS NULL THEN\n'
    || E'    -- Pedido já completo: a atualização do upsert só regravaria updated_at.\n'
    || E'    SELECT existing.id INTO v_order_id FROM public.production_orders existing\n'
    || E'    WHERE existing.order_code = v_row_order_code AND existing.customer_name <> ''''\n'
    || E'      AND existing.customer_legal_name IS NOT NULL AND existing.promob_project_name IS NOT NULL\n'
    || E'    FOR SHARE;\n'
    || E'    IF v_order_id IS NOT NULL THEN\n'
    || E'      v_order_cache := v_order_cache || jsonb_build_object(v_parent_key,v_order_id);\n'
    || E'    END IF;\n'
    || E'    END IF;\n', '');
  IF position('candidate' in d) > 0 OR position('existing.order_code' in d) > 0 THEN
    RAISE EXCEPTION 'PCP_COMMIT_ROLLBACK_INCOMPLETE';
  END IF;
  EXECUTE d;
END
$rollback$;
