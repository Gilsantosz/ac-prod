-- Esquema mínimo, sintético, para validar revisões e contadores sem banco remoto.
CREATE SCHEMA IF NOT EXISTS private;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS cron;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF;
END $$;
GRANT USAGE ON SCHEMA private, public, auth TO authenticated;

CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text, schedule text, command text);
CREATE FUNCTION cron.schedule(p_name text, p_schedule text, p_command text) RETURNS bigint LANGUAGE sql AS
$$ INSERT INTO cron.job(jobname,schedule,command) VALUES (p_name,p_schedule,p_command) RETURNING jobid $$;
CREATE FUNCTION cron.unschedule(p_id bigint) RETURNS boolean LANGUAGE sql AS $$ DELETE FROM cron.job WHERE jobid=p_id RETURNING true $$;

CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '11111111-1111-1111-1111-111111111111'::uuid $$;
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('fixture.sector', true), '')::uuid $$;
CREATE FUNCTION private.consultation_target_exists_v2(p_kind text, p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION private.consultation_paging_enabled_v2() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION private.consultation_projection_generation_v2() RETURNS bigint LANGUAGE sql STABLE AS $$ SELECT 7::bigint $$;
CREATE FUNCTION public.production_metric_unit_for_cell(p_cell text, p_step text, p_operation text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE WHEN p_cell ILIKE '%bord%' THEN 'meters' ELSE 'pieces' END $$;
CREATE FUNCTION public.production_metric_unit_label(p_unit text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE p_unit WHEN 'meters' THEN 'metros' ELSE 'peças' END $$;

CREATE TABLE private.consultation_resource_revisions_v2 (
  kind text NOT NULL, target_id uuid NOT NULL, revision bigint DEFAULT 1, transaction_id bigint DEFAULT txid_current(),
  PRIMARY KEY (kind, target_id));
GRANT SELECT ON private.consultation_resource_revisions_v2 TO authenticated;

CREATE TABLE private.ws_ownership (relation_name text, resource_id text, sector_id uuid, source text,
  PRIMARY KEY (relation_name, resource_id), CHECK (source IN ('lineage','request','linked')));
CREATE TABLE private.collection_pipeline_flags (flag_name text PRIMARY KEY, enabled boolean, rollout_scope jsonb);
INSERT INTO private.collection_pipeline_flags VALUES
 ('collection_pipeline_v3_projection', true, '{"all":true,"max_workers":4,"lock_timeout_ms":1500}'),
 ('collection_pipeline_v3_worker', true, '{"all":true,"max_workers":8}');

CREATE TABLE public.production_lots (id uuid PRIMARY KEY);
CREATE TABLE public.production_realtime_counters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), date date NOT NULL, lot_id uuid, lot_code text, load_number text,
  order_number text, customer_name text, environment_name text, cell_name text NOT NULL, machine_id uuid, machine_name text,
  metric_unit text, metric_unit_label text, planned_quantity numeric DEFAULT 0, approved_quantity numeric DEFAULT 0,
  rejected_quantity numeric DEFAULT 0, blocked_quantity numeric DEFAULT 0, pending_quantity numeric DEFAULT 0, updated_at timestamptz);
CREATE UNIQUE INDEX uq_production_realtime_counters ON public.production_realtime_counters (date,
  COALESCE(lot_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(load_number, ''), COALESCE(order_number, ''),
  COALESCE(environment_name, ''), cell_name, COALESCE(machine_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- Sequência sintética de ajustes (mesma entrada para as versões antiga e nova).
CREATE TABLE public.adjust_input AS
SELECT g AS seq,
  date '2026-11-09' + (g % 2) AS date,
  CASE WHEN g % 7 = 0 THEN NULL ELSE ('00000000-0000-0000-0000-00000000000' || (1 + g % 5))::uuid END AS lot_id,
  'L-' || (g % 5) AS lot_code,
  CASE WHEN g % 3 = 0 THEN NULL ELSE 'C' || (g % 2) END AS load_number,
  'P-' || (g % 11) AS order_number,
  'Cliente ' || (g % 11) AS customer_name,
  CASE WHEN g % 4 = 0 THEN NULL ELSE 'AMB ' || (g % 3) END AS environment_name,
  (ARRAY['Corte','Bordo','Furação','Embalagem'])[1 + g % 4] AS cell_name,
  CASE WHEN g % 6 = 0 THEN NULL ELSE ('00000000-0000-0000-0000-0000000000a' || (g % 3))::uuid END AS machine_id,
  'Máquina ' || (g % 3) AS machine_name,
  (g % 9 = 0)::int * 2 AS planned_delta,
  1 + (g % 4 = 0)::int AS approved_delta,
  (g % 13 = 0)::int AS rejected_delta,
  (g % 17 = 0)::int AS blocked_delta,
  (g % 19 = 0)::int AS pending_delta
FROM generate_series(1, 3000) g;
INSERT INTO public.production_lots SELECT DISTINCT lot_id FROM public.adjust_input WHERE lot_id IS NOT NULL;
