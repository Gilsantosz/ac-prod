-- Indexed candidate lookup retains the selected-sector and authorization boundary.
-- The surrounding processor remains private SECURITY DEFINER with its existing ACL.
DO $patch$
DECLARE
 body text:=pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure);
 old_lookup text:=$old$      FROM sector_workspace.production_pieces direct_piece
      WHERE upper(direct_piece.piece_uid) = upper(receipt.tag_lida)
         OR upper(direct_piece.traceability_code) = upper(receipt.tag_lida)$old$;
 new_lookup text:=$new$      FROM public.production_pieces direct_piece
      WHERE (upper(direct_piece.piece_uid) = upper(receipt.tag_lida)
         OR upper(direct_piece.traceability_code) = upper(receipt.tag_lida))
        AND private.ws_matches('production_pieces', to_jsonb(direct_piece))$new$;
 before_metadata jsonb;
 after_metadata jsonb;
BEGIN
 IF md5(body)='fad00115f5429759390b5eff41cde2df' THEN RETURN; END IF;
 IF md5(body)<>'d80ba3ea840331e96ae84a7954b9bd87' THEN RAISE EXCEPTION 'COLLECTION_IDENTIFIER_LOOKUP_BASELINE_CHANGED'; END IF;
 IF length(body)-length(replace(body,old_lookup,''))<>length(old_lookup) THEN RAISE EXCEPTION 'COLLECTION_IDENTIFIER_LOOKUP_PATTERN_CHANGED'; END IF;
 SELECT jsonb_build_object('oid',oid,'owner',proowner,'acl',proacl,'security_definer',prosecdef,'config',proconfig) INTO before_metadata FROM pg_proc WHERE oid='private.process_collection_batch_v3(text,jsonb)'::regprocedure;
 IF NOT (before_metadata->>'security_definer')::boolean THEN RAISE EXCEPTION 'COLLECTION_PROCESSOR_SECURITY_CHANGED'; END IF;
 EXECUTE replace(body,old_lookup,new_lookup);
 SELECT jsonb_build_object('oid',oid,'owner',proowner,'acl',proacl,'security_definer',prosecdef,'config',proconfig) INTO after_metadata FROM pg_proc WHERE oid='private.process_collection_batch_v3(text,jsonb)'::regprocedure;
 IF after_metadata IS DISTINCT FROM before_metadata THEN RAISE EXCEPTION 'COLLECTION_PROCESSOR_METADATA_CHANGED'; END IF;
END;
$patch$;

-- Avoid hashing the entire scoped pieces view for the one-to-five input events.
DO $patch$
DECLARE
 body text:=pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure);
 old_join text:=$old$  LEFT JOIN sector_workspace.production_pieces piece ON piece.id = resolution.piece_id$old$;
 new_join text:=$new$  -- Keep the scoped view and force a lookup only for this resolved candidate.
  -- OFFSET 0 preserves the correlated access path for one-to-five-event batches.
  LEFT JOIN LATERAL (
    SELECT scoped_piece.* FROM sector_workspace.production_pieces scoped_piece
    WHERE scoped_piece.id = resolution.piece_id OFFSET 0
  ) piece ON true$new$;
 metadata jsonb;
BEGIN
 IF md5(body)='fad00115f5429759390b5eff41cde2df' THEN RETURN; END IF;
 IF md5(body)<>'af9c38390f71f9152d1d83307b5a6eb1' THEN RAISE EXCEPTION 'COLLECTION_BOUNDED_JOIN_BASELINE_CHANGED'; END IF;
 IF length(body)-length(replace(body,old_join,''))<>length(old_join) THEN RAISE EXCEPTION 'COLLECTION_BOUNDED_JOIN_PATTERN_CHANGED'; END IF;
 SELECT jsonb_build_object('oid',oid,'owner',proowner,'acl',proacl,'definer',prosecdef,'config',proconfig) INTO metadata FROM pg_proc WHERE oid='private.process_collection_batch_v3(text,jsonb)'::regprocedure;
 EXECUTE replace(body,old_join,new_join);
 IF metadata IS DISTINCT FROM(SELECT jsonb_build_object('oid',oid,'owner',proowner,'acl',proacl,'definer',prosecdef,'config',proconfig) FROM pg_proc WHERE oid='private.process_collection_batch_v3(text,jsonb)'::regprocedure) THEN RAISE EXCEPTION 'COLLECTION_PROCESSOR_METADATA_CHANGED'; END IF;
END;
$patch$;

