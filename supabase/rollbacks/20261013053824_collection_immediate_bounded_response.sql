DO $undo$
DECLARE rpc_oid regprocedure:='public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)'::regprocedure; audit_oid regprocedure:='private.audit_collection_immediate_release_v1()'::regprocedure; body text:=pg_get_functiondef(rpc_oid); audit_body text:=pg_get_functiondef(audit_oid);
BEGIN
 IF md5(body)<>'64bbde38baf6ad8922fef7e1b2a5bef3' OR md5(audit_body)<>'aadfd38e4346c870ac9176c1fe17f077' THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_ROLLBACK_BASELINE_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM private.collection_immediate_release_snapshot_v1 WHERE singleton IS TRUE AND expected_audit_function_hash='aadfd38e4346c870ac9176c1fe17f077') THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_ROLLBACK_GATE_CHANGED'; END IF;
 EXECUTE replace(body,$new$  LEFT JOIN LATERAL (SELECT scoped_piece.* FROM sector_workspace.production_pieces scoped_piece WHERE scoped_piece.id=private.try_collection_uuid_v3(r.resultado->>'piece_id') OFFSET 0) p ON true$new$,$old$  LEFT JOIN sector_workspace.production_pieces p ON p.id=private.try_collection_uuid_v3(r.resultado->>'piece_id')$old$);
 EXECUTE replace(audit_body,'64bbde38baf6ad8922fef7e1b2a5bef3','551f8cfd0f055a93c821323a889143aa');
 IF md5(pg_get_functiondef(rpc_oid))<>'551f8cfd0f055a93c821323a889143aa' OR md5(pg_get_functiondef(audit_oid))<>'848b098af192e15b54d5d22fc2673b19' THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_ROLLBACK_DEFINITION_CHANGED'; END IF;
 UPDATE private.collection_immediate_release_snapshot_v1 SET expected_audit_function_hash='848b098af192e15b54d5d22fc2673b19' WHERE singleton IS TRUE AND expected_audit_function_hash='aadfd38e4346c870ac9176c1fe17f077';
 IF NOT coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) THEN RAISE EXCEPTION 'COLLECTION_RESPONSE_ROLLBACK_AUDIT_FAILED'; END IF;
END;
$undo$;

