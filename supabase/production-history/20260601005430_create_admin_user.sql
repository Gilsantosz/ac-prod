-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260601005430 / nome create_admin_user. Registro histórico: NÃO reaplicar.

-- Cria o usuário admin diretamente na tabela auth.users
-- Senha: admin123 (hash bcrypt)
INSERT INTO auth.users (
  id,
  instance_id,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_user_meta_data,
  raw_app_meta_data,
  role,
  aud,
  created_at,
  updated_at
) VALUES (
  gen_random_uuid(),
  '00000000-0000-0000-0000-000000000000',
  'admin@prodview.com',
  crypt('admin123', gen_salt('bf')),
  NOW(),
  '{"name": "Administrador AC. Producao", "role": "admin"}',
  '{"provider": "email", "providers": ["email"]}',
  'authenticated',
  'authenticated',
  NOW(),
  NOW()
);

-- Cria o perfil admin
INSERT INTO public.profiles (id, name, email, role, permissions)
SELECT 
  id,
  'Administrador AC. Producao',
  'admin@prodview.com',
  'admin',
  '{"view_dashboards": true, "register_production": true, "manage_occurrences": true, "manage_cells": true, "manage_operators": true, "view_reports": true, "manage_automations": true, "manage_users": true}'::jsonb
FROM auth.users WHERE email = 'admin@prodview.com'
ON CONFLICT (id) DO NOTHING;
