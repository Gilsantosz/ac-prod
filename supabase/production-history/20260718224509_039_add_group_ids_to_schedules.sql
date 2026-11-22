-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260718224509 / nome 039_add_group_ids_to_schedules. Registro histórico: NÃO reaplicar.

ALTER TABLE public.report_schedules
  ADD COLUMN IF NOT EXISTS recipient_group_ids uuid[];
