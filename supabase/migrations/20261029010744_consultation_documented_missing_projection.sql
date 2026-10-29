-- Preserve the authorized bundle and all physical PCP rows. Only its two
-- shared header projections (record/batches) gain the derived missing count.
DO $migration$
DECLARE definition text:=pg_get_functiondef('public.get_general_lot_consultation_v1(uuid)'::regprocedure);
BEGIN
 IF md5(definition)='42f9a471bc731b4dbf0fe7c9919702cc' THEN RETURN; END IF;
 IF md5(definition)<>'cbdceb621c98e25dda016934338d54e2' THEN RAISE EXCEPTION 'CONSULTATION_DOCUMENTED_MISSING_PROJECTION_DRIFT'; END IF;
 definition:=replace(definition,'b.production_archived,b.production_closed_at FROM','b.production_archived,b.production_closed_at,b.documented_missing_parts FROM');
 IF md5(definition)<>'42f9a471bc731b4dbf0fe7c9919702cc' THEN RAISE EXCEPTION 'CONSULTATION_DOCUMENTED_MISSING_PROJECTION_INCOMPLETE'; END IF;
 EXECUTE definition;
END $migration$;
