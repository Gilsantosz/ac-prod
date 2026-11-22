-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260724220454 / nome supervisor_user_password_access. Registro histórico: NÃO reaplicar.

UPDATE public.profiles
SET permissions = jsonb_set(
  COALESCE(permissions, '{}'::jsonb),
  '{view_users}',
  'true'::jsonb,
  true
)
WHERE role = 'supervisor'
  AND COALESCE(permissions ->> 'view_users', 'false') <> 'true';
