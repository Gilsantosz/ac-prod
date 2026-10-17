-- TG_TABLE_NAME is type name and carries the C collation, even after ::text.
-- Propagating it into text lookup parameters prevents the existing composite
-- ownership index from using its relation key. Use the key's declared collation.
-- All identity, parent-lineage, sector, active-profile and OLD-row checks remain.
SET LOCAL lock_timeout='2s';
DO $migration$
DECLARE identity regprocedure:='private.ws_guard_write()'::regprocedure;
 source text:=pg_get_functiondef(identity); metadata jsonb;
BEGIN
 IF md5(source)='d6aa69421e6923596647bf7c29e407cf' THEN RETURN; END IF;
 IF md5(source)<>'3f91ca77e046ea05569049783a390cd2' THEN
  RAISE EXCEPTION 'WORKSPACE_WRITE_LOOKUP_SOURCE_CHANGED';
 END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile)
 INTO metadata FROM pg_proc WHERE oid=identity;
 source:=replace(source,'TG_TABLE_NAME::text','(TG_TABLE_NAME::text COLLATE pg_catalog."default")');
 source:=replace(source,'private.ws_matches(TG_TABLE_NAME,','private.ws_matches((TG_TABLE_NAME::text COLLATE pg_catalog."default"),');
 source:=replace(source,'private.ws_candidate_sectors(TG_TABLE_NAME,','private.ws_candidate_sectors((TG_TABLE_NAME::text COLLATE pg_catalog."default"),');
 EXECUTE source;
 IF md5(pg_get_functiondef(identity))<>'d6aa69421e6923596647bf7c29e407cf' OR
  (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity) IS DISTINCT FROM metadata THEN
  RAISE EXCEPTION 'WORKSPACE_WRITE_LOOKUP_POSTFLIGHT_FAILED';
 END IF;
END;$migration$;
