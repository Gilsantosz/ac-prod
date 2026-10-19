-- Legacy search cache rows predate workspace ownership metadata. Infer their
-- sector only from an existing, explicitly owned production entity. This keeps
-- cover unlinking/search refresh and the final cache deletion in the same scope.
DO $migration$
DECLARE
  definition text;
  anchor constant text := E'BEGIN\nprimary_id:=';
  replacement constant text := E'BEGIN\nIF p_relation=\'production_search_index\' THEN\n  SELECT ownership.sector_id INTO candidate\n  FROM private.ws_ownership ownership\n  WHERE ownership.resource_id=p_row->>\'entity_id\' AND (\n    p_row->>\'entity_type\'=\'production_order\' AND ownership.relation_name=\'production_orders\'\n      AND EXISTS(SELECT 1 FROM public.production_orders root WHERE root.id::text=ownership.resource_id)\n    OR p_row->>\'entity_type\'=\'production_lot\' AND ownership.relation_name=\'production_lots\'\n      AND EXISTS(SELECT 1 FROM public.production_lots root WHERE root.id::text=ownership.resource_id)\n    OR p_row->>\'entity_type\'=\'production_piece\' AND ownership.relation_name=\'production_pieces\'\n      AND EXISTS(SELECT 1 FROM public.production_pieces root WHERE root.id::text=ownership.resource_id)\n  );\n  RETURN array_remove(ARRAY[candidate],NULL);\nEND IF;\nprimary_id:=';
BEGIN
  definition:=pg_get_functiondef('private.ws_candidate_sectors(text,jsonb)'::regprocedure);
  IF md5(definition)<>'053700c980ce36b0e1cc6036df331acc' THEN
    RAISE EXCEPTION 'SCOPED_PCP_RESET_SEARCH_LINEAGE_BASELINE_CHANGED';
  END IF;
  IF (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 THEN
    RAISE EXCEPTION 'SCOPED_PCP_RESET_SEARCH_LINEAGE_ANCHOR_CHANGED';
  END IF;
  EXECUTE replace(definition,anchor,replacement);
END
$migration$;
