BEGIN;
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
  emitted:=emitted+1;
 END LOOP;
 IF emitted>0 THEN UPDATE private.production_refresh_config_v1 SET last_emitted_at=stamp WHERE id; END IF;
 RETURN jsonb_build_object('emitted',emitted,'at',stamp);
END; $function$
;
DROP FUNCTION public.get_production_refresh_revision_v1();
DROP TABLE private.production_refresh_revisions_v1;
COMMIT;
