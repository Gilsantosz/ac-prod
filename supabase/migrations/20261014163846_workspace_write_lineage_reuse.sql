-- Reuse the same immutable row lineage inside one trigger invocation.
-- Authorization, OLD-row checks, parent checks and ownership writes retain their order.
CREATE TABLE IF NOT EXISTS private.ws_write_lineage_rollback_v1(
 signature text PRIMARY KEY,original_definition text NOT NULL,optimized_definition text NOT NULL,
 original_metadata jsonb NOT NULL
);
ALTER TABLE private.ws_write_lineage_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.ws_write_lineage_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;
DO $upgrade$
DECLARE identity regprocedure:='private.ws_guard_write()'::regprocedure;
 body text:=pg_get_functiondef(identity);saved record;metadata jsonb;
 needle text:='private.ws_candidate_sectors(TG_TABLE_NAME,body)';
BEGIN
 SELECT * INTO saved FROM private.ws_write_lineage_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN RETURN;END IF;
 IF FOUND OR md5(body)<>'e2047827352ff7216d3ab0dd10c4af61' THEN RAISE EXCEPTION 'WORKSPACE_WRITE_LINEAGE_BASELINE_CHANGED';END IF;
 IF (SELECT btrim(regexp_replace(prosrc,'\s+',' ','g')) FROM pg_proc WHERE oid='private.ws_infer_sector(text,jsonb)'::regprocedure) <> 'SELECT CASE WHEN cardinality(choices)=1 THEN choices[1] END FROM (SELECT private.ws_candidate_sectors(p_relation,p_row) choices) v;' THEN RAISE EXCEPTION 'WORKSPACE_WRITE_LINEAGE_INFERENCE_CHANGED';END IF;
 IF (length(body)-length(replace(body,needle,'')))/length(needle)<>4
 OR strpos(body,'inferred:=private.ws_infer_sector(TG_TABLE_NAME,body);')=0
 OR strpos(body,'parent_sector uuid;')=0 THEN RAISE EXCEPTION 'WORKSPACE_WRITE_LINEAGE_SHAPE_CHANGED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) INTO metadata FROM pg_proc WHERE oid=identity;
 body:=replace(body,'parent_sector uuid;','parent_sector uuid; candidate_sectors uuid[];');
 body:=replace(body,needle,'candidate_sectors');
 body:=replace(body,'inferred:=private.ws_infer_sector(TG_TABLE_NAME,body);',
   'candidate_sectors:=private.ws_candidate_sectors(TG_TABLE_NAME,body);' || chr(10) ||
   ' inferred:=CASE WHEN cardinality(candidate_sectors)=1 THEN candidate_sectors[1] END;');
 INSERT INTO private.ws_write_lineage_rollback_v1 VALUES(identity::text,pg_get_functiondef(identity),body,metadata);
 EXECUTE body;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef) FROM pg_proc WHERE oid=identity)<>metadata THEN RAISE EXCEPTION 'WORKSPACE_WRITE_LINEAGE_METADATA_CHANGED';END IF;
END;$upgrade$;
