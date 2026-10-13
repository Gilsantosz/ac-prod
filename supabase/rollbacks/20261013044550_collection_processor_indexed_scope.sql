DO $rollback$
DECLARE body text:=pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure);
BEGIN
 IF md5(body)<>'fad00115f5429759390b5eff41cde2df' THEN RAISE EXCEPTION 'COLLECTION_PROCESSOR_ROLLBACK_BASELINE_CHANGED'; END IF;
 body:=replace(body,$new_identifier$      FROM public.production_pieces direct_piece
      WHERE (upper(direct_piece.piece_uid) = upper(receipt.tag_lida)
         OR upper(direct_piece.traceability_code) = upper(receipt.tag_lida))
        AND private.ws_matches('production_pieces', to_jsonb(direct_piece))$new_identifier$,$old_identifier$      FROM sector_workspace.production_pieces direct_piece
      WHERE upper(direct_piece.piece_uid) = upper(receipt.tag_lida)
         OR upper(direct_piece.traceability_code) = upper(receipt.tag_lida)$old_identifier$);
 body:=replace(body,$new_join$  -- Keep the scoped view and force a lookup only for this resolved candidate.
  -- OFFSET 0 preserves the correlated access path for one-to-five-event batches.
  LEFT JOIN LATERAL (
    SELECT scoped_piece.* FROM sector_workspace.production_pieces scoped_piece
    WHERE scoped_piece.id = resolution.piece_id OFFSET 0
  ) piece ON true$new_join$,$old_join$  LEFT JOIN sector_workspace.production_pieces piece ON piece.id = resolution.piece_id$old_join$);
 IF md5(body)<>'d80ba3ea840331e96ae84a7954b9bd87' THEN RAISE EXCEPTION 'COLLECTION_PROCESSOR_ROLLBACK_DEFINITION_CHANGED'; END IF;
 EXECUTE body;
END;
$rollback$;

