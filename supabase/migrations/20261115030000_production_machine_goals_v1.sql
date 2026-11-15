-- Metas por máquina (cada máquina tem a sua capacidade).
--
-- Tabela própria, e não uma coluna em production_daily_goals: Gamificação, Pessoas,
-- resumo diário, metas mensais, relatórios e funções do banco leem as metas da
-- célula; misturar metas de máquina ali contaria a mesma meta duas vezes.
-- Mesma vigência das metas da célula: a última revisão por máquina/turno até a data
-- vale para os dias seguintes. A célula da meta é sempre a da máquina.
-- Leitura: quem enxerga a máquina no setor selecionado (RLS de production_machines)
-- e a célula pelo limite de setor. Escrita: mesma permissão de gerenciar metas.
-- Revertível por supabase/rollbacks/20261115030000_production_machine_goals_v1.sql
SET lock_timeout='5s';

CREATE TABLE IF NOT EXISTS public.production_machine_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL,
  shift text NOT NULL CHECK (shift IN ('1º Turno','2º Turno','3º Turno')),
  machine_id uuid NOT NULL REFERENCES public.production_machines(id),
  cell_name text NOT NULL,
  metric_unit text NOT NULL CHECK (metric_unit IN ('sheets','meters','pieces','covers')),
  target numeric NOT NULL CHECK (target >= 0),
  capacity numeric CHECK (capacity IS NULL OR capacity > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT production_machine_goals_revision_key UNIQUE (date, shift, machine_id, metric_unit)
);
CREATE INDEX IF NOT EXISTS production_machine_goals_machine_date_idx ON public.production_machine_goals (machine_id, shift, date DESC);
CREATE INDEX IF NOT EXISTS production_machine_goals_cell_date_idx ON public.production_machine_goals (cell_name, date);

-- A célula da meta vem sempre da máquina; o horário de atualização é do servidor.
CREATE OR REPLACE FUNCTION private.production_machine_goal_stamp_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE machine_cell text;
BEGIN
 SELECT btrim(regexp_replace(m.cell_name,'\s+',' ','g')) INTO machine_cell FROM public.production_machines m WHERE m.id=NEW.machine_id;
 IF machine_cell IS NULL OR machine_cell='' THEN RAISE EXCEPTION 'MACHINE_GOAL_MACHINE_WITHOUT_CELL' USING errcode='23514'; END IF;
 NEW.cell_name:=machine_cell;
 NEW.updated_at:=now();
 IF TG_OP='INSERT' THEN NEW.created_at:=now(); END IF;
 RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION private.production_machine_goal_stamp_v1() FROM PUBLIC;
DROP TRIGGER IF EXISTS production_machine_goal_stamp_v1 ON public.production_machine_goals;
CREATE TRIGGER production_machine_goal_stamp_v1 BEFORE INSERT OR UPDATE ON public.production_machine_goals
 FOR EACH ROW EXECUTE FUNCTION private.production_machine_goal_stamp_v1();

-- Célula renomeada ou máquina movida: as metas da máquina acompanham a célula.
CREATE OR REPLACE FUNCTION private.production_machine_goal_follow_cell_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 IF NEW.cell_name IS DISTINCT FROM OLD.cell_name AND btrim(coalesce(NEW.cell_name,''))<>'' THEN
  UPDATE public.production_machine_goals SET cell_name=btrim(regexp_replace(NEW.cell_name,'\s+',' ','g')) WHERE machine_id=NEW.id;
 END IF;
 RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION private.production_machine_goal_follow_cell_v1() FROM PUBLIC;
DROP TRIGGER IF EXISTS production_machine_goal_follow_cell_v1 ON public.production_machines;
CREATE TRIGGER production_machine_goal_follow_cell_v1 AFTER UPDATE OF cell_name ON public.production_machines
 FOR EACH ROW EXECUTE FUNCTION private.production_machine_goal_follow_cell_v1();

ALTER TABLE public.production_machine_goals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.production_machine_goals FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.production_machine_goals TO authenticated;

DROP POLICY IF EXISTS production_machine_goals_select ON public.production_machine_goals;
DROP POLICY IF EXISTS production_machine_goals_insert ON public.production_machine_goals;
DROP POLICY IF EXISTS production_machine_goals_update ON public.production_machine_goals;
DROP POLICY IF EXISTS production_machine_goals_delete ON public.production_machine_goals;
DROP POLICY IF EXISTS machine_visible ON public.production_machine_goals;
DROP POLICY IF EXISTS sector_read_boundary ON public.production_machine_goals;
DROP POLICY IF EXISTS page_action_insert_guard ON public.production_machine_goals;
DROP POLICY IF EXISTS page_action_update_guard ON public.production_machine_goals;
DROP POLICY IF EXISTS page_action_delete_guard ON public.production_machine_goals;

CREATE POLICY production_machine_goals_select ON public.production_machine_goals FOR SELECT TO authenticated USING (true);
CREATE POLICY production_machine_goals_insert ON public.production_machine_goals FOR INSERT TO authenticated WITH CHECK (public.can_manage_production_goals());
CREATE POLICY production_machine_goals_update ON public.production_machine_goals FOR UPDATE TO authenticated USING (public.can_manage_production_goals()) WITH CHECK (public.can_manage_production_goals());
CREATE POLICY production_machine_goals_delete ON public.production_machine_goals FOR DELETE TO authenticated USING (public.can_manage_production_goals());
-- Restritivas: a máquina precisa ser visível (setor selecionado) em toda operação.
CREATE POLICY machine_visible ON public.production_machine_goals AS RESTRICTIVE FOR ALL TO authenticated
 USING (EXISTS (SELECT 1 FROM public.production_machines m WHERE m.id = machine_id))
 WITH CHECK (EXISTS (SELECT 1 FROM public.production_machines m WHERE m.id = machine_id));
CREATE POLICY sector_read_boundary ON public.production_machine_goals AS RESTRICTIVE FOR SELECT TO authenticated
 USING ((NOT (SELECT private.sector_access_is_enforced())) OR (SELECT private.sector_is_admin())
  OR (lower(regexp_replace(btrim(cell_name), '\s+', ' ', 'g')) IN (SELECT private.sector_readable_cell_keys())));
CREATE POLICY page_action_insert_guard ON public.production_machine_goals AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK ((SELECT public.current_profile_page_action_not_denied('view_cells', 'manage_cells')));
CREATE POLICY page_action_update_guard ON public.production_machine_goals AS RESTRICTIVE FOR UPDATE TO authenticated
 USING ((SELECT public.current_profile_page_action_not_denied('view_cells', 'manage_cells')))
 WITH CHECK ((SELECT public.current_profile_page_action_not_denied('view_cells', 'manage_cells')));
CREATE POLICY page_action_delete_guard ON public.production_machine_goals AS RESTRICTIVE FOR DELETE TO authenticated
 USING ((SELECT public.current_profile_page_action_not_denied('view_cells', 'manage_cells')));

NOTIFY pgrst, 'reload schema';
