DO $patch$
DECLARE definition text;
BEGIN
 SELECT pg_get_functiondef('public.report_message_recipient_cells_v1(uuid,uuid,uuid,uuid)'::regprocedure) INTO definition;
 IF definition NOT LIKE '%unnest(cells)%' THEN RAISE EXCEPTION 'REPORT_PREVIEW_SOURCE_DRIFT'; END IF;
 definition:=replace(definition,E'\n cells:=ARRAY(SELECT c FROM unnest(cells) c WHERE private.telegram_cells_allowed(p_actor,ARRAY[c]) ORDER BY c);','');
 EXECUTE definition;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.report_message_recipient_cells_v1(uuid,uuid,uuid,uuid)'::regprocedure)<>'0e175fe09ea8feb08764b9bb9dc929c2' THEN RAISE EXCEPTION 'REPORT_PREVIEW_ROLLBACK_TARGET'; END IF;
END $patch$;
NOTIFY pgrst,'reload schema';
