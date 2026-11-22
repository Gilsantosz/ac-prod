-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260601004505 / nome initial_schema. Registro histórico: NÃO reaplicar.

CREATE TABLE IF NOT EXISTS public.profiles (id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE, name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'operator' CHECK (role IN ('admin', 'operator')), cell TEXT NOT NULL DEFAULT '', permissions JSONB NOT NULL DEFAULT '{}', dashboard_layout JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());

CREATE TABLE IF NOT EXISTS public.cells (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT TRUE, notes TEXT NOT NULL DEFAULT '', shift_hours JSONB NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());

CREATE TABLE IF NOT EXISTS public.operators (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'operator', active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());

CREATE TABLE IF NOT EXISTS public.production_entries (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), date DATE NOT NULL, shift TEXT NOT NULL, cell TEXT NOT NULL, hour TEXT NOT NULL, produced INTEGER NOT NULL DEFAULT 0, target INTEGER NOT NULL DEFAULT 0, scrap INTEGER NOT NULL DEFAULT 0, downtime INTEGER NOT NULL DEFAULT 0, operator TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', created_by UUID REFERENCES auth.users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());

CREATE INDEX IF NOT EXISTS production_entries_date_idx ON public.production_entries(date);
CREATE INDEX IF NOT EXISTS production_entries_cell_idx ON public.production_entries(cell);

CREATE TABLE IF NOT EXISTS public.daily_goals (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), date DATE NOT NULL, shift TEXT NOT NULL, cell TEXT NOT NULL, target INTEGER NOT NULL DEFAULT 0, hours NUMERIC(4,1) NOT NULL DEFAULT 8, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(date, shift, cell));

CREATE TABLE IF NOT EXISTS public.occurrences (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), date DATE NOT NULL, shift TEXT NOT NULL, cell TEXT NOT NULL, reason TEXT NOT NULL, downtime INTEGER NOT NULL DEFAULT 0, operator TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', created_by UUID REFERENCES auth.users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());

CREATE TABLE IF NOT EXISTS public.automation_rules (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name TEXT NOT NULL, trigger_type TEXT NOT NULL, threshold NUMERIC NOT NULL DEFAULT 0, condition TEXT NOT NULL DEFAULT 'below', action_type TEXT NOT NULL DEFAULT 'notification', recipient TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());

CREATE TABLE IF NOT EXISTS public.alert_logs (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), rule_id UUID REFERENCES public.automation_rules(id), message TEXT NOT NULL, triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW());

CREATE TABLE IF NOT EXISTS public.monthly_goals (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), month TEXT NOT NULL, cell TEXT NOT NULL, target INTEGER NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(month, cell));
