DO $rollback$
DECLARE definition text:=pg_get_functiondef('public.get_general_lot_consultation_v1(uuid)'::regprocedure);
BEGIN
 IF md5(definition)='cbdceb621c98e25dda016934338d54e2' THEN RETURN; END IF;
 IF md5(definition)<>'42f9a471bc731b4dbf0fe7c9919702cc' THEN RAISE EXCEPTION 'CONSULTATION_DOCUMENTED_MISSING_PROJECTION_DRIFT'; END IF;
 definition:=replace(definition,'b.production_archived,b.production_closed_at,b.documented_missing_parts FROM','b.production_archived,b.production_closed_at FROM');
 IF md5(definition)<>'cbdceb621c98e25dda016934338d54e2' THEN RAISE EXCEPTION 'CONSULTATION_DOCUMENTED_MISSING_PROJECTION_INCOMPLETE'; END IF;
 EXECUTE definition;
END $rollback$;
