BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $event_teams_rollback$
DECLARE definition text; metadata jsonb;
 before_body constant text:=$before$ -- Leituras e equipes são buscadas uma vez cada; antes, cada leitura relia todas as equipes e suas permissões.
 WITH event AS MATERIALIZED (
  SELECT e.client_event_id,e.operator_session_id FROM sector_workspace.production_collection_events e
  WHERE auth.uid() IS NOT NULL AND e.client_event_id=ANY(p_event_ids[1:100]) AND cardinality(p_event_ids)<=100
 ), team AS MATERIALIZED (
  SELECT t.id,t.operator_session_id,t.members,t.member_ids FROM sector_workspace.collection_work_teams t
  WHERE t.operator_session_id=ANY(ARRAY(SELECT DISTINCT event.operator_session_id FROM event WHERE event.operator_session_id IS NOT NULL))
 )
 SELECT coalesce(jsonb_object_agg(event.client_event_id,jsonb_build_object('id',team.id,'members',team.members,'member_count',cardinality(team.member_ids))),'{}'::jsonb)
 FROM event JOIN team ON team.operator_session_id=event.operator_session_id;
$before$;
 after_body constant text:=$after$ SELECT coalesce(jsonb_object_agg(e.client_event_id,jsonb_build_object('id',t.id,'members',t.members,'member_count',cardinality(t.member_ids))),'{}'::jsonb)
 FROM sector_workspace.production_collection_events e JOIN sector_workspace.collection_work_teams t ON t.operator_session_id=e.operator_session_id
 WHERE auth.uid() IS NOT NULL AND e.client_event_id=ANY(p_event_ids[1:100]) AND cardinality(p_event_ids)<=100;
$after$;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'COLLECTION_EVENT_TEAMS_LOOKUP_ROLLBACK_AUTHORITY'; END IF;
 SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT definition,metadata FROM pg_proc p WHERE p.oid='public.get_collection_event_teams_v1(text[])'::regprocedure;
 IF md5(definition)='1a67a3a324ec1989afedf6380a2c00aa' THEN RETURN; END IF;
 IF md5(definition) IS DISTINCT FROM 'b8ca0df6562fceec02258e7d2e513d06' THEN RAISE EXCEPTION 'COLLECTION_EVENT_TEAMS_LOOKUP_ROLLBACK_DRIFT'; END IF;
 EXECUTE replace(definition,before_body,after_body);
 IF md5(pg_get_functiondef('public.get_collection_event_teams_v1(text[])'::regprocedure)) IS DISTINCT FROM '1a67a3a324ec1989afedf6380a2c00aa'
 OR (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid='public.get_collection_event_teams_v1(text[])'::regprocedure) IS DISTINCT FROM metadata THEN RAISE EXCEPTION 'COLLECTION_EVENT_TEAMS_LOOKUP_ROLLBACK_POSTFLIGHT'; END IF;
END $event_teams_rollback$;
COMMIT;
