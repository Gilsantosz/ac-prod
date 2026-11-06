-- Importação PCP (lote): reduz o custo fixo de cada bloco de 50 linhas.
-- Medido em produção (transação revertida, bloco real de 50 linhas):
--  * a cada bloco, todos os lotes do arquivo eram regravados (35 lotes = ~1,3 s),
--    mesmo os que não mudaram;
--  * cada pedido já completo era regravado só para atualizar updated_at (~42 ms);
--  * a busca do lote do cliente e a contagem de linhas passavam por todas as linhas
--    da view protegida por setor (~25 ms por lote; 0,3-0,7 s por contagem).
-- Agora: candidatos pela tabela base (a view protegida continua decidindo o que o
-- usuário enxerga), lotes sem mudança não são regravados e pedidos completos são
-- reaproveitados com trava compartilhada. Resultado conferido idêntico (peças, lotes,
-- pedidos, etiquetas, capas e totais do lote) em 3 blocos reais.
SET LOCAL lock_timeout='3s';
DO $migration$
DECLARE
  fn regprocedure := 'public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure;
  d text := pg_get_functiondef(fn);
  before_meta jsonb;
  f_lot constant text := E'    FROM sector_workspace.production_lots l\n    WHERE upper(l.lot_code) = upper(v_row_lot_code)\n    FOR UPDATE;\n';
  f_rows constant text := E'  SELECT count(*) INTO v_total_batch_rows\n  FROM sector_workspace.pcp_import_rows\n  WHERE batch_id = p_batch_id;\n';
  f_lots_update constant text := E'  ) x\n  WHERE l.id = x.lot_id;\n';
  f_order constant text := E'    IF v_order_id IS NULL THEN\n    INSERT INTO public.production_orders (\n';
  frag text;
BEGIN
  IF position('Pedido já completo: a atualização do upsert' in d) > 0 THEN RETURN; END IF;
  FOREACH frag IN ARRAY ARRAY[f_lot, f_rows, f_lots_update, f_order] LOOP
    IF (length(d) - length(replace(d, frag, ''))) / length(frag) <> 1 THEN
      RAISE EXCEPTION 'PCP_COMMIT_SOURCE_CHANGED: %', left(frag, 60);
    END IF;
  END LOOP;
  SELECT to_jsonb(p) - 'prosrc' INTO before_meta FROM pg_proc p WHERE p.oid = fn;

  d := replace(d, f_lot,
       E'    FROM sector_workspace.production_lots l\n    WHERE upper(l.lot_code) = upper(v_row_lot_code)\n'
    || E'      -- Candidatos pela tabela base (só ids); a view protegida decide a visibilidade.\n'
    || E'      AND l.id = ANY(ARRAY(SELECT candidate.id FROM public.production_lots candidate WHERE upper(candidate.lot_code) = upper(v_row_lot_code)))\n'
    || E'    FOR UPDATE;\n');
  d := replace(d, f_rows,
       E'  SELECT count(*) INTO v_total_batch_rows\n  FROM sector_workspace.pcp_import_rows\n  WHERE batch_id = p_batch_id\n'
    || E'    AND id = ANY(ARRAY(SELECT candidate.id FROM public.pcp_import_rows candidate WHERE candidate.batch_id = p_batch_id));\n');
  d := replace(d, f_lots_update,
       E'  ) x\n  WHERE l.id = x.lot_id\n'
    || E'    -- Lotes sem mudança neste bloco não são regravados (os valores já estão corretos).\n'
    || E'    AND (l.planned_quantity IS DISTINCT FROM x.piece_count\n'
    || E'      OR l.pending_quantity IS DISTINCT FROM x.piece_count\n'
    || E'      OR l.progress_percent IS DISTINCT FROM 0);\n');
  d := replace(d, f_order,
       E'    IF v_order_id IS NULL THEN\n'
    || E'    -- Pedido já completo: a atualização do upsert só regravaria updated_at.\n'
    || E'    SELECT existing.id INTO v_order_id FROM public.production_orders existing\n'
    || E'    WHERE existing.order_code = v_row_order_code AND existing.customer_name <> ''''\n'
    || E'      AND existing.customer_legal_name IS NOT NULL AND existing.promob_project_name IS NOT NULL\n'
    || E'    FOR SHARE;\n'
    || E'    IF v_order_id IS NOT NULL THEN\n'
    || E'      v_order_cache := v_order_cache || jsonb_build_object(v_parent_key,v_order_id);\n'
    || E'    END IF;\n'
    || E'    END IF;\n'
    || f_order);
  EXECUTE d;
  IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = fn) IS DISTINCT FROM before_meta THEN
    RAISE EXCEPTION 'PCP_COMMIT_METADATA_CHANGED';
  END IF;
END
$migration$;
