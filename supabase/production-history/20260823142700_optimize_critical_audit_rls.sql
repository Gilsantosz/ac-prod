-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260823142700 / nome optimize_critical_audit_rls. Registro histórico: NÃO reaplicar.

-- Ajustes apos validacao dos advisors: evita reavaliacao de auth.uid por linha
-- e usa o proprio ledger de auditoria como fonte do filtro de responsaveis.

BEGIN;

DROP POLICY IF EXISTS audit_insert_own_auth ON public.system_audit_logs;
CREATE POLICY audit_insert_own_auth ON public.system_audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS profiles_auditor_read ON public.profiles;

CREATE INDEX IF NOT EXISTS idx_alert_logs_resolved_by
  ON public.alert_logs (resolved_by)
  WHERE resolved_by IS NOT NULL;

COMMIT;
