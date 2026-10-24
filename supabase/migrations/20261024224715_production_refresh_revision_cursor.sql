BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE TABLE private.production_refresh_revisions_v1(sector_id uuid PRIMARY KEY REFERENCES public.sectors(id),revision bigint NOT NULL DEFAULT 0,table_revisions jsonb NOT NULL DEFAULT '{}');
ALTER TABLE private.production_refresh_revisions_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.production_refresh_revisions_v1 FROM PUBLIC,anon,authenticated,service_role;
DO $guard$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.emit_production_refresh_v1()'::regprocedure) IS DISTINCT FROM '0938b6cce120581078933fd088503beb' THEN RAISE EXCEPTION 'PRODUCTION_REVISION_SOURCE_DRIFT'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION private.emit_production_refresh_v1()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE cfg private.production_refresh_config_v1%ROWTYPE;batch record;emitted integer:=0;stamp timestamptz:=clock_timestamp();
BEGIN
 SELECT * INTO cfg FROM private.production_refresh_config_v1 WHERE id;
 IF cfg.enabled IS DISTINCT FROM true OR NOT pg_try_advisory_xact_lock(hashtextextended('production-refresh-v1',0))
 THEN RETURN jsonb_build_object('emitted',0,'enabled',coalesce(cfg.enabled,false)); END IF;
 FOR batch IN
  WITH claimed AS MATERIALIZED(
   SELECT o.id,w.sector_id,o.projected_at FROM public.collection_projection_outbox o
   JOIN public.coletas_producao r ON r.client_event_id=o.client_event_id
   JOIN private.ws_ownership w ON w.relation_name='coletas_producao' AND w.resource_id=r.id::text
   WHERE o.projected_at IS NOT NULL AND o.ui_notified_at IS NULL AND o.dead_lettered_at IS NULL
    AND o.created_at>=cfg.enabled_at AND (cfg.sector_ids IS NULL OR w.sector_id=ANY(cfg.sector_ids))
   ORDER BY o.projected_at,o.id FOR UPDATE OF o SKIP LOCKED LIMIT 500)
  SELECT sector_id,array_agg(id) ids,min(projected_at) oldest_projected_at FROM claimed GROUP BY sector_id
 LOOP
  PERFORM realtime.send(jsonb_build_object('version',1,'tables',ARRAY['production_entries','production_realtime_counters','production_collection_events','production_stage_readings','production_orders','production_lots','production_pieces','production_cell_lot_states','production_cell_active_contexts','promob_import_batches'],
   'emitted_at',stamp,'oldest_projected_at',batch.oldest_projected_at),
   'production.refresh','production:sector:'||batch.sector_id,true);
  UPDATE public.collection_projection_outbox SET ui_notified_at=stamp WHERE id=ANY(batch.ids);
  INSERT INTO private.production_refresh_revisions_v1(sector_id,revision,table_revisions) VALUES(batch.sector_id,1,(SELECT jsonb_object_agg(t,to_jsonb(stamp)) FROM unnest(ARRAY['production_entries','production_realtime_counters','production_collection_events','production_stage_readings','production_orders','production_lots','production_pieces','production_cell_lot_states','production_cell_active_contexts','promob_import_batches']) t)) ON CONFLICT(sector_id) DO UPDATE SET revision=production_refresh_revisions_v1.revision+1,table_revisions=production_refresh_revisions_v1.table_revisions||excluded.table_revisions;
  emitted:=emitted+1;
 END LOOP;
 FOR batch IN
  WITH claimed AS MATERIALIZED(SELECT * FROM private.production_refresh_dirty_v1 WHERE delivered_at IS NULL ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 500)
  SELECT s.id sector_id,array_agg(d.id) ids,array_agg(DISTINCT d.relation_name) tables FROM claimed d
   JOIN public.sectors s ON s.active IS TRUE AND (d.sector_id IS NULL OR d.sector_id=s.id)
   WHERE cfg.sector_ids IS NULL OR s.id=ANY(cfg.sector_ids) GROUP BY s.id
 LOOP
  PERFORM realtime.send(jsonb_build_object('version',1,'tables',batch.tables,'emitted_at',stamp),
   'production.refresh','production:sector:'||batch.sector_id,true);
  UPDATE private.production_refresh_dirty_v1 SET delivered_at=stamp WHERE id=ANY(batch.ids);
  INSERT INTO private.production_refresh_revisions_v1(sector_id,revision,table_revisions) VALUES(batch.sector_id,1,(SELECT jsonb_object_agg(t,to_jsonb(stamp)) FROM unnest(batch.tables) t)) ON CONFLICT(sector_id) DO UPDATE SET revision=production_refresh_revisions_v1.revision+1,table_revisions=production_refresh_revisions_v1.table_revisions||excluded.table_revisions;
  emitted:=emitted+1;
 END LOOP;
 IF emitted>0 THEN UPDATE private.production_refresh_config_v1 SET last_emitted_at=stamp WHERE id; END IF;
 RETURN jsonb_build_object('emitted',emitted,'at',stamp);
END; $function$
;
CREATE FUNCTION public.get_production_refresh_revision_v1() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid; version_row private.production_refresh_revisions_v1; active boolean;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE) THEN RAISE EXCEPTION 'ACTIVE_AUTHENTICATED_PROFILE_REQUIRED' USING errcode='42501'; END IF;
 selected:=private.ws_requested_sector();
 IF selected IS NULL OR NOT coalesce(private.sector_can_read(selected),false) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
 SELECT enabled AND (sector_ids IS NULL OR selected=ANY(sector_ids)) INTO active FROM private.production_refresh_config_v1 WHERE id;
 SELECT * INTO version_row FROM private.production_refresh_revisions_v1 WHERE sector_id=selected;
 RETURN jsonb_build_object('version',1,'sector_id',selected,'enabled',coalesce(active,false),'revision',coalesce(version_row.revision,0)::text,'tables',coalesce(version_row.table_revisions,'{}'));
END $fn$;
REVOKE ALL ON FUNCTION public.get_production_refresh_revision_v1() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.get_production_refresh_revision_v1() TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
