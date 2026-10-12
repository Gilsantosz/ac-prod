-- Preserve scoped, historical team attribution. Resolve event/manual sessions only
-- when an authorized team exists for the row's leader and cell. This prevents an
-- expensive RLS scan of all collection events for solo/legacy production.
-- The event still takes precedence over manual metadata; quantities remain once.
DO $patch$
DECLARE
 fn oid := to_regprocedure('public.get_gamification_production_v1(date,date)');
 definition text;
 originals text[] := ARRAY[$text$WITH facts AS MATERIALIZED ($text$,$text$LEFT JOIN sector_workspace.production_collection_events e ON e.client_event_id=p.client_event_id$text$,$text$WHERE r.production_entry_id=p.id ORDER BY$text$,$text$LEFT JOIN sector_workspace.collection_work_teams t ON$text$];
 replacements text[] := ARRAY[$text$WITH candidate_teams AS MATERIALIZED (SELECT * FROM sector_workspace.collection_work_teams), facts AS MATERIALIZED ($text$,$text$LEFT JOIN LATERAL (SELECT e.operator_session_id FROM sector_workspace.production_collection_events e WHERE e.client_event_id=p.client_event_id AND EXISTS (SELECT 1 FROM candidate_teams ct WHERE ct.leader_operator_id=p.operator_id AND lower(btrim(ct.cell_name))=lower(btrim(p.cell))) LIMIT 1) e ON true$text$,$text$WHERE r.production_entry_id=p.id AND EXISTS (SELECT 1 FROM candidate_teams ct WHERE ct.leader_operator_id=p.operator_id AND lower(btrim(ct.cell_name))=lower(btrim(p.cell))) ORDER BY$text$,$text$LEFT JOIN candidate_teams t ON$text$];
 i integer;
BEGIN
 IF fn IS NULL THEN RAISE EXCEPTION 'Gamification function missing'; END IF;
 SELECT pg_get_functiondef(fn) INTO definition;
 IF (SELECT prosecdef FROM pg_proc WHERE oid=fn) THEN RAISE EXCEPTION 'Ranking must retain SECURITY INVOKER'; END IF;
 IF strpos(definition,replacements[1])>0 THEN RETURN; END IF;
 FOR i IN 1..array_length(originals,1) LOOP
  IF (length(definition)-length(replace(definition,originals[i],'')))/length(originals[i])<>1 THEN
   RAISE EXCEPTION 'Unexpected ranking definition at replacement %; inspect before applying',i;
  END IF;
  definition:=replace(definition,originals[i],replacements[i]);
 END LOOP;
 EXECUTE definition;
END;
$patch$;
