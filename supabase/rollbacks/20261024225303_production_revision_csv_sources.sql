BEGIN;
CREATE OR REPLACE FUNCTION public.get_production_refresh_revision_v1() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid; version_row private.production_refresh_revisions_v1; active boolean;
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE) THEN RAISE EXCEPTION 'ACTIVE_AUTHENTICATED_PROFILE_REQUIRED' USING errcode='42501'; END IF;
 selected:=private.ws_requested_sector();
 IF selected IS NULL OR NOT coalesce(private.sector_can_read(selected),false) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
 SELECT enabled AND (sector_ids IS NULL OR selected=ANY(sector_ids)) INTO active FROM private.production_refresh_config_v1 WHERE id;
 SELECT * INTO version_row FROM private.production_refresh_revisions_v1 WHERE sector_id=selected;
 RETURN jsonb_build_object('version',1,'sector_id',selected,'enabled',coalesce(active,false),'revision',coalesce(version_row.revision,0)::text,'tables',coalesce(version_row.table_revisions,'{}'));
END $fn$;
DROP TRIGGER production_revision_low_rate ON public.promob_import_batches;
DROP TRIGGER production_revision_low_rate ON public.production_daily_goals;
DROP TRIGGER production_revision_low_rate ON private.external_packaging_imports;
DROP FUNCTION private.bump_production_revision_low_rate_v1();
DROP TABLE private.production_revision_config_v1;
COMMIT;
