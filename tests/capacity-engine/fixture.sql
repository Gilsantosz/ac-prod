-- Esqueleto mínimo do banco do LeoFlow para testar a migração do motor de capacidade num Postgres vazio.
-- Só as colunas que as funções cap_* leem. Nunca rodar em banco real.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA private;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, anon;

CREATE TABLE public.sectors (id uuid PRIMARY KEY, name text NOT NULL, active boolean NOT NULL DEFAULT true);
CREATE TABLE public.cells (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, active boolean NOT NULL DEFAULT true);
CREATE TABLE public.sector_cells (sector_id uuid NOT NULL REFERENCES public.sectors(id), cell_id uuid NOT NULL REFERENCES public.cells(id), PRIMARY KEY (sector_id, cell_id));
CREATE TABLE public.operators (id uuid PRIMARY KEY, name text NOT NULL, active boolean NOT NULL DEFAULT true);
CREATE TABLE public.production_machines (id uuid PRIMARY KEY, name text NOT NULL, cell_name text NOT NULL, active boolean NOT NULL DEFAULT true);
CREATE TABLE public.production_machine_goals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), date date NOT NULL, shift text NOT NULL,
  machine_id uuid NOT NULL, cell_name text NOT NULL DEFAULT '', metric_unit text NOT NULL DEFAULT 'peças', target numeric NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.sector_operators (sector_id uuid NOT NULL, operator_id uuid NOT NULL, PRIMARY KEY (sector_id, operator_id));

-- Setor pedido pelo cliente e permissões vêm de configurações da sessão de teste.
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.sector', true), '')::uuid $$;
CREATE FUNCTION private.hr_permissions(p_sector uuid) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF coalesce(current_setting('test.perms', true), '') = '' THEN RAISE EXCEPTION 'HR_ACCESS_DENIED' USING ERRCODE = '42501'; END IF;
  RETURN current_setting('test.perms')::jsonb;
END $$;

INSERT INTO public.sectors VALUES ('11111111-1111-1111-1111-111111111111', 'LSM'), ('22222222-2222-2222-2222-222222222222', 'CS');
INSERT INTO public.cells(id, name) VALUES ('c0000000-0000-0000-0000-000000000001', 'Corte'), ('c0000000-0000-0000-0000-000000000002', 'Furação '),
  ('c0000000-0000-0000-0000-000000000003', 'Outra');
INSERT INTO public.sector_cells VALUES ('11111111-1111-1111-1111-111111111111', 'c0000000-0000-0000-0000-000000000001'),
  ('11111111-1111-1111-1111-111111111111', 'c0000000-0000-0000-0000-000000000002'), ('22222222-2222-2222-2222-222222222222', 'c0000000-0000-0000-0000-000000000003');
INSERT INTO public.operators VALUES ('a0000000-0000-0000-0000-00000000000a', 'Ana'), ('a0000000-0000-0000-0000-00000000000b', 'Bruno'),
  ('a0000000-0000-0000-0000-00000000000c', 'Carla'), ('a0000000-0000-0000-0000-00000000000d', 'Davi'), ('a0000000-0000-0000-0000-00000000000e', 'Elisa (CS)');
INSERT INTO public.sector_operators SELECT '11111111-1111-1111-1111-111111111111', id FROM public.operators WHERE name <> 'Elisa (CS)';
INSERT INTO public.sector_operators VALUES ('22222222-2222-2222-2222-222222222222', 'a0000000-0000-0000-0000-00000000000e');
INSERT INTO public.production_machines VALUES ('e0000000-0000-0000-0000-000000000001', 'Seccionadora', 'Corte'),
  ('e0000000-0000-0000-0000-000000000002', 'Furadeira 1', 'Furação'), ('e0000000-0000-0000-0000-000000000003', 'Furadeira 2', ' Furação '),
  ('e0000000-0000-0000-0000-000000000009', 'Máquina CS', 'Outra');
