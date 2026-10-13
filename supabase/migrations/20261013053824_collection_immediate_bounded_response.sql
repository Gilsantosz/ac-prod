-- Resolve the acknowledged piece through the same scoped view with a bounded lookup.
-- Publish the audited function fingerprint only after preserving both functions' metadata.
DO $patch$
DECLARE
 rpc_oid regprocedure:='public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)'::regprocedure;
 audit_oid regprocedure:='private.audit_collection_immediate_release_v1()'::regprocedure;
 body text:=pg_get_functiondef(rpc_oid); audit_body text:=pg_get_functiondef(audit_oid);
 old_join text:=$old$  LEFT JOIN sector_workspace.production_pieces p ON p.id=private.try_collection_uuid_v3(r.resultado->>'piece_id')$old$;
 new_join text:=$new$  LEFT JOIN LATERAL (SELECT scoped_piece.* FROM sector_workspace.production_pieces scoped_piece WHERE scoped_piece.id=private.try_collection_uuid_v3(r.resultado->>'piece_id') OFFSET 0) p ON true$new$;
 metadata jsonb; new_rpc_hash text; new_audit_hash text;
BEGIN
 IF md5(body)='64bbde38baf6ad8922fef7e1b2a5bef3' AND md5(audit_body)='aadfd38e4346c870ac9176c1fe17f077'
    AND EXISTS(SELECT 1 FROM private.collection_immediate_release_snapshot_v1 WHERE singleton IS TRUE AND expected_audit_function_hash='aadfd38e4346c870ac9176c1fe17f077') THEN
   IF NOT coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) THEN RAISE EXCEPTION 'COLLECTION_ENRICHMENT_AUDIT_FAILED'; END IF;
   RETURN;
 END IF;
 IF md5(body)<>'551f8cfd0f055a93c821323a889143aa' OR md5(audit_body)<>'848b098af192e15b54d5d22fc2673b19' THEN RAISE EXCEPTION 'COLLECTION_ENRICHMENT_BASELINE_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM private.collection_immediate_release_snapshot_v1 WHERE singleton IS TRUE AND expected_audit_function_hash='848b098af192e15b54d5d22fc2673b19') THEN RAISE EXCEPTION 'COLLECTION_ENRICHMENT_GATE_IDENTITY_CHANGED'; END IF;
 IF length(body)-length(replace(body,old_join,''))<>length(old_join) THEN RAISE EXCEPTION 'COLLECTION_ENRICHMENT_PATTERN_CHANGED'; END IF;
 SELECT jsonb_agg(jsonb_build_object('oid',oid,'owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) ORDER BY oid) INTO metadata FROM pg_proc WHERE oid IN(rpc_oid,audit_oid);
 EXECUTE replace(body,old_join,new_join);
 new_rpc_hash:=md5(pg_get_functiondef(rpc_oid));
 EXECUTE replace(audit_body,'551f8cfd0f055a93c821323a889143aa',new_rpc_hash);
 new_audit_hash:=md5(pg_get_functiondef(audit_oid));
 IF metadata IS DISTINCT FROM(SELECT jsonb_agg(jsonb_build_object('oid',oid,'owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) ORDER BY oid) FROM pg_proc WHERE oid IN(rpc_oid,audit_oid)) THEN RAISE EXCEPTION 'COLLECTION_ENRICHMENT_METADATA_CHANGED'; END IF;
 UPDATE private.collection_immediate_release_snapshot_v1 SET expected_audit_function_hash=new_audit_hash WHERE singleton IS TRUE AND expected_audit_function_hash='848b098af192e15b54d5d22fc2673b19';
 IF NOT FOUND THEN RAISE EXCEPTION 'COLLECTION_ENRICHMENT_GATE_IDENTITY_CHANGED'; END IF;
 IF NOT coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) THEN RAISE EXCEPTION 'COLLECTION_ENRICHMENT_AUDIT_FAILED'; END IF;
END;
$patch$;

