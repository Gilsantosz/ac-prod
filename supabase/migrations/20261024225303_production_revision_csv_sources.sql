BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE TABLE private.production_revision_config_v1(id boolean PRIMARY KEY DEFAULT true CHECK(id),enabled boolean NOT NULL DEFAULT true);
INSERT INTO private.production_revision_config_v1 VALUES(true,true);
ALTER TABLE private.production_revision_config_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.production_revision_config_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION private.bump_production_revision_low_rate_v1()RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE row_body jsonb;selected uuid;relation text;stamp timestamptz:=clock_timestamp();
BEGIN
 IF NOT coalesce((SELECT enabled FROM private.production_revision_config_v1 WHERE id),false) THEN RETURN NULL; END IF;
 IF TG_OP='UPDATE' AND TG_TABLE_NAME='promob_import_batches' AND (to_jsonb(NEW)-ARRAY['collection_snapshot_updated_at','retention_until','backup_status','backup_verified_at']) IS NOT DISTINCT FROM (to_jsonb(OLD)-ARRAY['collection_snapshot_updated_at','retention_until','backup_status','backup_verified_at']) THEN RETURN NULL; END IF;
 IF TG_TABLE_SCHEMA='private' AND TG_TABLE_NAME='external_packaging_imports' THEN
  IF TG_OP='UPDATE' AND ROW(NEW.sector_id,NEW.batch_id,NEW.state,NEW.completed_at,NEW.confirmed_at,NEW.summary,NEW.is_active,NEW.source_kind,NEW.admin_declaration) IS NOT DISTINCT FROM ROW(OLD.sector_id,OLD.batch_id,OLD.state,OLD.completed_at,OLD.confirmed_at,OLD.summary,OLD.is_active,OLD.source_kind,OLD.admin_declaration) THEN RETURN NULL; END IF;
  selected:=CASE WHEN TG_OP='DELETE' THEN OLD.sector_id ELSE NEW.sector_id END;relation:='promob_import_batches';
 ELSE
  row_body:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  IF TG_OP='UPDATE' AND to_jsonb(NEW) IS NOT DISTINCT FROM to_jsonb(OLD) THEN RETURN NULL; END IF;
  SELECT sector_id INTO selected FROM private.ws_ownership WHERE relation_name=TG_TABLE_NAME::text AND resource_id=row_body->>'id';
  selected:=coalesce(selected,private.ws_infer_sector(TG_TABLE_NAME,row_body));relation:=TG_TABLE_NAME;
 END IF;
 IF selected IS NOT NULL THEN
  INSERT INTO private.production_refresh_revisions_v1(sector_id,revision,table_revisions)VALUES(selected,1,jsonb_build_object(relation,stamp))
  ON CONFLICT(sector_id) DO UPDATE SET revision=production_refresh_revisions_v1.revision+1,table_revisions=production_refresh_revisions_v1.table_revisions||excluded.table_revisions;
 END IF;
 RETURN NULL;
EXCEPTION WHEN OTHERS THEN
 -- Notifications are optional. Existing reads/recovery remain authoritative.
 RAISE LOG 'production revision notification unavailable: %',SQLSTATE;RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION private.bump_production_revision_low_rate_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER production_revision_low_rate AFTER INSERT OR UPDATE OR DELETE ON public.promob_import_batches FOR EACH ROW EXECUTE FUNCTION private.bump_production_revision_low_rate_v1();
CREATE TRIGGER production_revision_low_rate AFTER INSERT OR UPDATE OR DELETE ON public.production_daily_goals FOR EACH ROW EXECUTE FUNCTION private.bump_production_revision_low_rate_v1();
CREATE TRIGGER production_revision_low_rate AFTER INSERT OR UPDATE OR DELETE ON private.external_packaging_imports FOR EACH ROW EXECUTE FUNCTION private.bump_production_revision_low_rate_v1();
DO $guard$ BEGIN IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.get_production_refresh_revision_v1()'::regprocedure) IS DISTINCT FROM 'd7fcc78458868d8e824725a44eb41dfc' THEN RAISE EXCEPTION 'PRODUCTION_REVISION_CSV_SOURCE_DRIFT'; END IF; END $guard$;
CREATE OR REPLACE FUNCTION public.get_production_refresh_revision_v1() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid; version_row private.production_refresh_revisions_v1; active boolean;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE) THEN RAISE EXCEPTION 'ACTIVE_AUTHENTICATED_PROFILE_REQUIRED' USING errcode='42501'; END IF;
 selected:=private.ws_requested_sector();
 IF selected IS NULL OR NOT coalesce(private.sector_can_read(selected),false) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
 SELECT enabled INTO active FROM private.production_revision_config_v1 WHERE id;
 SELECT * INTO version_row FROM private.production_refresh_revisions_v1 WHERE sector_id=selected;
 RETURN jsonb_build_object('version',1,'sector_id',selected,'enabled',coalesce(active,false),'revision',coalesce(version_row.revision,0)::text,'tables',coalesce(version_row.table_revisions,'{}'));
END $fn$;
NOTIFY pgrst,'reload schema';
COMMIT;
