-- Revert only this enrollment while the legacy rule remains unmodified.
BEGIN;
SET LOCAL lock_timeout = '3s';
DELETE FROM private.ws_ownership o USING public.automation_rules a, public.sectors s
WHERE o.relation_name='automation_rules' AND o.resource_id=a.id::text AND o.sector_id=s.id
  AND o.source='linked' AND s.name='LSM'
  AND a.name='Aviso de Queda de Produtividade' AND a.trigger_type='efficiency_drop'
  AND a.condition='drop' AND a.action_type='alert' AND a.threshold=10 AND a.active IS TRUE
  AND EXISTS (SELECT 1 FROM public.system_audit_logs log WHERE log.action='legacy_automation_rule_sector_recovered'
    AND log.entity='automation_rules' AND log.entity_id=a.id::text
    AND log.metadata->>'repair_version'='legacy_alert_rule_scope_20261010'
    AND log.metadata->>'sector_id'=s.id::text AND log.success IS TRUE);
COMMIT;
