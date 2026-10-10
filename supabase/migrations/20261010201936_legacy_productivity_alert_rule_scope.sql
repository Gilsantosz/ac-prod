BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '10s';

-- Recover the unique original seed rule that predates the LSM workspace.
-- Resolve natural keys; never embed a generated resource/sector UUID.
DO $repair$
DECLARE target uuid; rule_id uuid; matches integer;
BEGIN
  SELECT count(*) INTO matches FROM public.sectors WHERE name = 'LSM' AND active IS TRUE;
  IF matches = 0 THEN RETURN; END IF;
  IF matches <> 1 THEN RAISE EXCEPTION 'ALERT_LEGACY_SECTOR_AMBIGUOUS'; END IF;
  SELECT id INTO target FROM public.sectors WHERE name = 'LSM' AND active IS TRUE;
  SELECT count(*) INTO matches FROM public.automation_rules a JOIN public.sectors s ON s.id = target
  WHERE a.name = 'Aviso de Queda de Produtividade' AND a.trigger_type = 'efficiency_drop'
    AND a.condition = 'drop' AND a.action_type = 'alert' AND a.threshold = 10
    AND a.active IS TRUE AND a.created_at < s.created_at;
  IF matches = 0 THEN RETURN; END IF;
  IF matches <> 1 THEN RAISE EXCEPTION 'ALERT_LEGACY_RULE_AMBIGUOUS'; END IF;
  SELECT a.id INTO rule_id FROM public.automation_rules a JOIN public.sectors s ON s.id = target
  WHERE a.name = 'Aviso de Queda de Produtividade' AND a.trigger_type = 'efficiency_drop'
    AND a.condition = 'drop' AND a.action_type = 'alert' AND a.threshold = 10
    AND a.active IS TRUE AND a.created_at < s.created_at;
  IF EXISTS (SELECT 1 FROM private.ws_ownership WHERE relation_name = 'automation_rules'
    AND resource_id = rule_id::text AND sector_id <> target) THEN
    RAISE EXCEPTION 'ALERT_LEGACY_RULE_SECTOR_CONFLICT';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM private.ws_ownership WHERE relation_name='automation_rules' AND resource_id=rule_id::text) THEN
    INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
      VALUES('automation_rules',rule_id::text,target,'linked');
    INSERT INTO public.system_audit_logs(action,entity,entity_id,metadata,success)
      VALUES('legacy_automation_rule_sector_recovered','automation_rules',rule_id::text,
        jsonb_build_object('repair_version','legacy_alert_rule_scope_20261010','sector_id',target,
          'previous_ownership',NULL,'rule_name','Aviso de Queda de Produtividade','actor','database_migration'),true);
  END IF;
END;
$repair$;
COMMIT;
