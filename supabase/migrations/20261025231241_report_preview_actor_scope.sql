-- A recipient may have broader access than the supervisor preparing a preview.
-- Return only their shared cells; never widen either party's permissions.
DO $patch$
DECLARE definition text;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.report_message_recipient_cells_v1(uuid,uuid,uuid,uuid)'::regprocedure)<>'0e175fe09ea8feb08764b9bb9dc929c2' THEN RAISE EXCEPTION 'REPORT_PREVIEW_SOURCE_DRIFT'; END IF;
 SELECT pg_get_functiondef('public.report_message_recipient_cells_v1(uuid,uuid,uuid,uuid)'::regprocedure) INTO definition;
 definition:=replace(definition,E'\n IF cardinality(cells)=0',E'\n cells:=ARRAY(SELECT c FROM unnest(cells) c WHERE private.telegram_cells_allowed(p_actor,ARRAY[c]) ORDER BY c);\n IF cardinality(cells)=0');
 EXECUTE definition;
 IF (SELECT prosrc NOT LIKE '%unnest(cells)%' FROM pg_proc WHERE oid='public.report_message_recipient_cells_v1(uuid,uuid,uuid,uuid)'::regprocedure) THEN RAISE EXCEPTION 'REPORT_PREVIEW_PATCH_TARGET'; END IF;
END $patch$;
NOTIFY pgrst,'reload schema';
