-- Durable decision remains independent of dashboard notifications.
CREATE TABLE IF NOT EXISTS private.production_refresh_config_v1(
 id boolean PRIMARY KEY DEFAULT true CHECK(id),enabled boolean NOT NULL DEFAULT false,
 enabled_at timestamptz,sector_ids uuid[],last_emitted_at timestamptz,
 min_refresh_interval_ms integer NOT NULL DEFAULT 5000 CHECK(min_refresh_interval_ms BETWEEN 1000 AND 30000));
INSERT INTO private.production_refresh_config_v1(id) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS private.production_refresh_dirty_v1(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,sector_id uuid,relation_name text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),delivered_at timestamptz);
ALTER TABLE private.production_refresh_config_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.production_refresh_dirty_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.production_refresh_config_v1,private.production_refresh_dirty_v1 FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.collection_projection_outbox ADD COLUMN IF NOT EXISTS ui_notified_at timestamptz;
CREATE INDEX IF NOT EXISTS collection_projection_ui_pending_v1 ON public.collection_projection_outbox(projected_at,id)
 WHERE projected_at IS NOT NULL AND ui_notified_at IS NULL AND dead_lettered_at IS NULL;
CREATE INDEX IF NOT EXISTS production_refresh_dirty_pending_v1 ON private.production_refresh_dirty_v1(id) WHERE delivered_at IS NULL;
CREATE OR REPLACE FUNCTION private.enqueue_production_refresh_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE row_data jsonb;assigned uuid;active boolean;
BEGIN
 IF current_setting('acprod.collection_v3_decision',true)='on'
  OR current_setting('acprod.collection_v3_projection_cache',true)='on'
  OR to_regclass('pg_temp.collection_v3_projection_input') IS NOT NULL THEN RETURN NULL; END IF;
 SELECT enabled INTO active FROM private.production_refresh_config_v1 WHERE id;
 IF active IS DISTINCT FROM true THEN RETURN NULL; END IF;
 row_data:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 SELECT sector_id INTO assigned FROM private.ws_ownership WHERE relation_name=TG_TABLE_NAME::text AND resource_id=row_data->>'id';
 assigned:=coalesce(assigned,private.ws_infer_sector(TG_TABLE_NAME,row_data));
 INSERT INTO private.production_refresh_dirty_v1(sector_id,relation_name) VALUES(assigned,TG_TABLE_NAME);
 RETURN NULL;
END; $fn$;
REVOKE ALL ON FUNCTION private.enqueue_production_refresh_v1() FROM PUBLIC,anon,authenticated,service_role;
DO $triggers$
DECLARE relation text;
BEGIN
 FOREACH relation IN ARRAY ARRAY['cells','production_machines','production_entries','production_daily_goals','production_stage_policies','production_realtime_counters','production_collection_events','production_stage_readings','production_orders','production_lots','production_pieces','production_lot_items','lot_step_events','occurrences','packing_volumes','packing_volume_items','production_cell_lot_states','production_cell_active_contexts','shipments','shipment_items','replacement_orders','quality_nonconformities','promob_import_batches','alert_logs'] LOOP
  IF to_regclass(format('public.%I',relation)) IS NULL THEN CONTINUE; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass(format('public.%I',relation)) AND tgname='zz_production_refresh_v1') THEN
   EXECUTE format('CREATE TRIGGER zz_production_refresh_v1 AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.enqueue_production_refresh_v1()',relation);
  END IF;
 END LOOP;
END; $triggers$;
CREATE OR REPLACE FUNCTION public.get_production_refresh_transport_v1() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid;cfg private.production_refresh_config_v1%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR coalesce(auth.role(),'')<>'authenticated'
  OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE)
  THEN RAISE EXCEPTION 'ACTIVE_AUTHENTICATED_PROFILE_REQUIRED' USING ERRCODE='42501'; END IF;
 selected:=private.ws_requested_sector();
 SELECT * INTO cfg FROM private.production_refresh_config_v1 WHERE id;
 IF cfg.enabled AND selected IS NOT NULL AND (cfg.sector_ids IS NULL OR selected=ANY(cfg.sector_ids)) THEN
  RETURN jsonb_build_object('transport','sector_broadcast_v1','topic','production:sector:'||selected,
   'publish_interval_ms',2000,'min_refresh_interval_ms',cfg.min_refresh_interval_ms);
 END IF;
 RETURN jsonb_build_object('transport','postgres_changes');
END; $fn$;
REVOKE ALL ON FUNCTION public.get_production_refresh_transport_v1() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.get_production_refresh_transport_v1() TO authenticated;
CREATE OR REPLACE FUNCTION private.emit_production_refresh_v1() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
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
END; $fn$;
REVOKE ALL ON FUNCTION private.emit_production_refresh_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.emit_production_refresh_v1() TO service_role;
DO $policy$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='realtime.messages'::regclass AND polname='production_sector_refresh_select_v1') THEN
  CREATE POLICY production_sector_refresh_select_v1 ON realtime.messages FOR SELECT TO authenticated USING(
   extension='broadcast' AND (SELECT realtime.topic()) LIKE 'production:sector:%'
   AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=(SELECT auth.uid()) AND p.active IS TRUE)
   AND EXISTS(SELECT 1 FROM public.sectors s WHERE s.active IS TRUE AND 'production:sector:'||s.id::text=(SELECT realtime.topic()) AND private.sector_can_read(s.id)));
 END IF;
END; $policy$;
SELECT cron.schedule('production-refresh-v1','2 seconds','SELECT private.emit_production_refresh_v1();');
NOTIFY pgrst,'reload schema';
