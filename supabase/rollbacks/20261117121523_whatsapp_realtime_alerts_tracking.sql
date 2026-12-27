-- Desfaz alertas/acompanhamento em tempo real. Recusa se ainda houver
-- agendamentos desses tipos: exclua-os pela tela antes de reverter.
BEGIN;
DO $check$ BEGIN
 IF EXISTS(SELECT 1 FROM private.whatsapp_report_schedules WHERE config->>'reportType' IN('system_alerts','item_tracking') AND deleted_at IS NULL) THEN RAISE EXCEPTION 'WHATSAPP_REALTIME_SCHEDULES_EXIST'; END IF;
END $check$;
UPDATE private.whatsapp_report_schedules SET config=config||'{"reportType":"production_alerts","frequency":"once"}'::jsonb-'alertTypes'-'alertSeverities'-'tracking'
 WHERE config->>'reportType' IN('system_alerts','item_tracking');
DO $patch$
DECLARE definition text;
BEGIN
 SELECT pg_get_functiondef('public.whatsapp_report_schedules_v1(text,uuid,uuid,jsonb)'::regprocedure) INTO definition;
 definition:=replace(definition,$n$c->>'reportType' NOT IN('daily_production','production_goals','production_alerts','lot_progress','system_alerts','item_tracking') OR c->>'frequency' NOT IN('once','daily','weekly','every_15_minutes')$n$,
  $o$c->>'reportType' NOT IN('daily_production','production_goals','production_alerts','lot_progress') OR c->>'frequency' NOT IN('once','daily','weekly')$o$);
 definition:=replace(definition,$n$ PERFORM private.whatsapp_realtime_config_guard(p_sector,c);
$n$,'');
 definition:=replace(definition,$n$ AND NOT (status='skipped' AND config->>'frequency'='every_15_minutes')$n$,'');
 EXECUTE definition;
 SELECT pg_get_functiondef('private.whatsapp_next_run(jsonb,timestamptz)'::regprocedure) INTO definition;
 definition:=replace(definition,$n$ -- Janelas fixas de 15 minutos alinhadas ao relógio (00, 15, 30, 45).
 IF c->>'frequency'='every_15_minutes' THEN RETURN date_bin(interval '15 minutes',after_time,timestamptz '2000-01-01 00:00:00+00')+interval '15 minutes'; END IF;
$n$,'');
 EXECUTE definition;
 SELECT pg_get_functiondef('public.whatsapp_report_run_v1(text,uuid,uuid,jsonb)'::regprocedure) INTO definition;
 definition:=regexp_replace(definition,E'  ELSIF r.status=''preparing'' AND r.config->>''reportType''=''item_tracking'' AND \\(.*?RETURNING \\* INTO r;\n(  ELSIF r.status=''preparing'' THEN)','\1','s');
 EXECUTE definition;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.whatsapp_report_schedules_v1(text,uuid,uuid,jsonb)'::regprocedure)<>'805a0dadba1d8d5347628dd93a52e99e'
  OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='private.whatsapp_next_run(jsonb,timestamptz)'::regprocedure)<>'c36713a9ce80a3b78459c741ef324f02'
  OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.whatsapp_report_run_v1(text,uuid,uuid,jsonb)'::regprocedure)<>'9d16167444e58e7786a160381d3b9317'
 THEN RAISE EXCEPTION 'WHATSAPP_REALTIME_ROLLBACK_MISMATCH'; END IF;
END $patch$;
DROP FUNCTION public.whatsapp_realtime_source_v1(uuid);
DROP FUNCTION public.whatsapp_tracking_search_v1(uuid,uuid,text);
DROP FUNCTION private.whatsapp_realtime_config_guard(uuid,jsonb);
ALTER TABLE private.whatsapp_report_schedules DROP CONSTRAINT whatsapp_report_schedules_config_check;
ALTER TABLE private.whatsapp_report_schedules ADD CONSTRAINT whatsapp_report_schedules_config_check
 CHECK(config->>'reportType' IN('daily_production','production_goals','production_alerts','lot_progress'));
ALTER TABLE private.whatsapp_report_schedules DROP CONSTRAINT whatsapp_report_schedules_config_check1;
ALTER TABLE private.whatsapp_report_schedules ADD CONSTRAINT whatsapp_report_schedules_config_check1
 CHECK(config->>'frequency' IN('once','daily','weekly'));
NOTIFY pgrst,'reload schema';
COMMIT;
