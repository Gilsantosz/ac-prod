-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260601004528 / nome rls_and_triggers. Registro histórico: NÃO reaplicar.

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cells ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.occurrences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alert_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_goals ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$;

CREATE POLICY profiles_self_read ON public.profiles FOR SELECT USING (id = auth.uid());
CREATE POLICY profiles_admin_all ON public.profiles FOR ALL USING (public.get_my_role() = 'admin');
CREATE POLICY profiles_self_update ON public.profiles FOR UPDATE USING (id = auth.uid());

CREATE POLICY cells_authenticated_read ON public.cells FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY cells_admin_write ON public.cells FOR ALL USING (public.get_my_role() = 'admin');

CREATE POLICY operators_authenticated_read ON public.operators FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY operators_admin_write ON public.operators FOR ALL USING (public.get_my_role() = 'admin');

CREATE POLICY production_entries_read ON public.production_entries FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY production_entries_insert ON public.production_entries FOR INSERT WITH CHECK (auth.uid() = created_by OR public.get_my_role() = 'admin');
CREATE POLICY production_entries_update ON public.production_entries FOR UPDATE USING (auth.uid() = created_by OR public.get_my_role() = 'admin');
CREATE POLICY production_entries_delete ON public.production_entries FOR DELETE USING (auth.uid() = created_by OR public.get_my_role() = 'admin');

CREATE POLICY daily_goals_read ON public.daily_goals FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY daily_goals_admin_write ON public.daily_goals FOR ALL USING (public.get_my_role() = 'admin');
CREATE POLICY daily_goals_operator_insert ON public.daily_goals FOR INSERT WITH CHECK (auth.role() = 'authenticated');

CREATE POLICY occurrences_read ON public.occurrences FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY occurrences_insert ON public.occurrences FOR INSERT WITH CHECK (auth.uid() = created_by OR public.get_my_role() = 'admin');
CREATE POLICY occurrences_update ON public.occurrences FOR UPDATE USING (auth.uid() = created_by OR public.get_my_role() = 'admin');
CREATE POLICY occurrences_delete ON public.occurrences FOR DELETE USING (auth.uid() = created_by OR public.get_my_role() = 'admin');

CREATE POLICY automation_rules_read ON public.automation_rules FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY automation_rules_admin_write ON public.automation_rules FOR ALL USING (public.get_my_role() = 'admin');

CREATE POLICY monthly_goals_read ON public.monthly_goals FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY monthly_goals_admin_write ON public.monthly_goals FOR ALL USING (public.get_my_role() = 'admin');

CREATE POLICY alert_logs_read ON public.alert_logs FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY alert_logs_insert ON public.alert_logs FOR INSERT WITH CHECK (auth.role() = 'authenticated');

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.profiles (id, name, email, role, permissions)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'name', split_part(NEW.email, '@', 1)),
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'role', 'operator'),
    COALESCE((NEW.raw_user_meta_data->>'permissions')::jsonb, '{"view_dashboards":true,"register_production":true,"manage_occurrences":true,"manage_cells":false,"manage_operators":false,"view_reports":false,"manage_automations":false,"manage_users":false}'::jsonb)
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
