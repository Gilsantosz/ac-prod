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

-- Etapa 2: colunas e tabelas antigas que a leitura do assistente usa para propor turnos e escala.
ALTER TABLE public.operators ADD COLUMN registration text, ADD COLUMN shift text, ADD COLUMN shift_start_time time,
  ADD COLUMN shift_end_time time, ADD COLUMN primary_machine_id uuid;
ALTER TABLE public.production_machines ADD COLUMN metric_unit text NOT NULL DEFAULT 'pieces';
CREATE TABLE public.production_daily_goals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), date date NOT NULL, shift text NOT NULL,
  cell_name text NOT NULL, metric_unit text NOT NULL, target numeric NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.operator_machine_assignments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), operator_id uuid NOT NULL, machine_id uuid NOT NULL,
  is_primary boolean NOT NULL DEFAULT false, active boolean NOT NULL DEFAULT true, valid_from timestamptz NOT NULL DEFAULT now() - interval '1 day',
  valid_until timestamptz);
CREATE TABLE public.hr_employees (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, operator_id uuid);
CREATE TABLE public.hr_allocations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL, employee_id uuid NOT NULL,
  shift text NOT NULL, machine_id uuid, valid_from date NOT NULL DEFAULT current_date - 1, valid_until date);
UPDATE public.operators SET shift = '1º Turno', shift_start_time = '06:00', shift_end_time = '14:00', registration = 'M-' || left(name, 1);
UPDATE public.operators SET shift = '2', shift_start_time = '14:30', shift_end_time = '22:30' WHERE name = 'Davi';
UPDATE public.operators SET primary_machine_id = 'e0000000-0000-0000-0000-000000000001' WHERE name = 'Ana';
-- Bruno: vínculo principal na Furadeira 1 vence a máquina principal antiga (Seccionadora)
UPDATE public.operators SET primary_machine_id = 'e0000000-0000-0000-0000-000000000001' WHERE name = 'Bruno';
INSERT INTO public.operator_machine_assignments(operator_id, machine_id, is_primary) VALUES
  ('a0000000-0000-0000-0000-00000000000b', 'e0000000-0000-0000-0000-000000000002', true),
  ('a0000000-0000-0000-0000-00000000000e', 'e0000000-0000-0000-0000-000000000009', true);   -- outro setor: fora da proposta
INSERT INTO public.hr_employees(id, name, operator_id) VALUES ('d0000000-0000-0000-0000-00000000000d', 'Davi', 'a0000000-0000-0000-0000-00000000000d');
INSERT INTO public.hr_allocations(sector_id, employee_id, shift, machine_id) VALUES
  ('11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000d', '2º Turno', 'e0000000-0000-0000-0000-000000000003');

-- Etapa 3: as três fontes antigas de ausência (só as colunas que a cópia lê).
CREATE TABLE public.hr_absences (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL, employee_id uuid NOT NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz, type text NOT NULL, status text NOT NULL DEFAULT 'confirmed', expected_return_at timestamptz);
CREATE TABLE public.hr_vacation_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL, employee_id uuid NOT NULL,
  start_date date NOT NULL, end_date date NOT NULL, status text NOT NULL DEFAULT 'draft');
CREATE TABLE private.manual_daily_report_absences (id uuid PRIMARY KEY, sector_id uuid NOT NULL, started_on date NOT NULL, ended_on date,
  body jsonb NOT NULL, revision integer NOT NULL DEFAULT 1);
INSERT INTO public.hr_employees(id, name, operator_id) VALUES ('d0000000-0000-0000-0000-00000000000a', 'Ana', 'a0000000-0000-0000-0000-00000000000a'),
  ('d0000000-0000-0000-0000-00000000000b', 'Bruno', 'a0000000-0000-0000-0000-00000000000b'),
  ('d0000000-0000-0000-0000-00000000000e', 'Elisa', 'a0000000-0000-0000-0000-00000000000e');
INSERT INTO public.hr_vacation_requests(id, sector_id, employee_id, start_date, end_date, status) VALUES
  ('70000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000a', '2027-05-03', '2027-05-07', 'approved'),
  ('70000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000b', '2027-06-01', '2027-06-10', 'draft'),
  ('70000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000b', '2027-06-20', '2027-06-25', 'rejected'),
  -- Elisa é operadora do CS: férias lançadas no LSM ficam de fora
  ('70000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000e', '2027-05-03', '2027-05-07', 'approved');
INSERT INTO public.hr_absences(id, sector_id, employee_id, starts_at, ends_at, type, status) VALUES
  ('71000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000d', '2027-05-10 06:00-03', '2027-05-10 14:00-03', 'falta', 'confirmed'),
  ('71000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000d', '2027-07-01 00:00-03', NULL, 'afastamento', 'confirmed');
INSERT INTO private.manual_daily_report_absences(id, sector_id, started_on, ended_on, body) VALUES
  -- sem operador: o nome (sem acento e caixa) acha a Ana, única no setor; a justificativa só marca atestado
  ('72000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '2027-05-12', '2027-05-13',
    '{"name":" ANA ","type":"falta","reason":"Atestado médico CID X","shift":"1º Turno"}'),
  -- cai dentro das férias aprovadas da Ana: entra cancelada, com aviso
  ('72000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', '2027-05-05', NULL,
    '{"name":"Ana","operator_id":"a0000000-0000-0000-0000-00000000000a","type":"falta","reason":"","shift":"1º Turno"}'),
  ('72000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', '2027-05-12', NULL,
    '{"name":"Fulano","type":"falta","reason":"","shift":"1º Turno"}'),
  ('72000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', '2027-05-13', NULL,
    '{"name":"Bruno","operator_id":"a0000000-0000-0000-0000-00000000000b","type":"parcial","hours":"2","reason":"","shift":"2º Turno"}');

-- Etapa 4: o que o espelho da escala nas alocações antigas lê e grava.
ALTER TABLE public.hr_employees ADD COLUMN active boolean NOT NULL DEFAULT true;
CREATE TABLE public.hr_employments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL, employee_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active', admission_date date, termination_date date, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.hr_allocations ADD COLUMN employment_id uuid, ADD COLUMN cell_id uuid REFERENCES public.cells(id), ADD COLUMN cell_name text,
  ADD COLUMN allocation_fraction numeric NOT NULL DEFAULT 1 CHECK (allocation_fraction > 0 AND allocation_fraction <= 1),
  ADD COLUMN revision integer NOT NULL DEFAULT 1, ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT hr_allocations_shift_check CHECK (shift = ANY (ARRAY['1','2','3','1º Turno','2º Turno','3º Turno'])),
  ADD CONSTRAINT hr_allocations_check CHECK (valid_until IS NULL OR valid_until >= valid_from);
CREATE TABLE public.hr_schedules (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), allocation_id uuid REFERENCES public.hr_allocations(id));
ALTER TABLE public.hr_absences ADD COLUMN allocation_id uuid;
INSERT INTO public.hr_employments(id, sector_id, employee_id) VALUES
  ('d1000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000a'),
  ('d1000000-0000-0000-0000-00000000000b', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000b'),
  ('d1000000-0000-0000-0000-00000000000d', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000d');
-- datas no fuso do setor (o teste roda em UTC; perto da meia-noite o dia UTC já é outro)
UPDATE public.hr_allocations SET employment_id = 'd1000000-0000-0000-0000-00000000000d', cell_id = 'c0000000-0000-0000-0000-000000000002',
  cell_name = 'Furação', valid_from = (now() AT TIME ZONE 'America/Sao_Paulo')::date - 5;
-- Bruno já tinha na antiga a mesma escala que terá na nova (Furadeira 1, 1º turno): o espelho reconhece, não duplica.
-- Ana tinha uma alocação na célula "Outra" (fora do motor) e uma futura no Corte: as duas ficam como estão.
INSERT INTO public.hr_allocations(id, sector_id, employee_id, employment_id, cell_id, cell_name, shift, machine_id, valid_from) VALUES
  ('a1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000b',
    'd1000000-0000-0000-0000-00000000000b', 'c0000000-0000-0000-0000-000000000002', 'Furação', '1', 'e0000000-0000-0000-0000-000000000002', (now() AT TIME ZONE 'America/Sao_Paulo')::date - 10),
  ('a1000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000a',
    'd1000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-000000000003', 'Outra', '1º Turno', NULL, (now() AT TIME ZONE 'America/Sao_Paulo')::date - 10),
  ('a1000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000a',
    'd1000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-000000000001', 'Corte', '1º Turno', NULL, (now() AT TIME ZONE 'America/Sao_Paulo')::date + 30);
-- Ana (como na produção): a mesma máquina com fim distante e, em dobro, a célula inteira sem fim. O espelho reconhece a da
-- máquina (que mantém o fim dela) e encerra a duplicada.
INSERT INTO public.hr_allocations(id, sector_id, employee_id, employment_id, cell_id, cell_name, shift, machine_id, valid_from, valid_until) VALUES
  ('a1000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000a',
    'd1000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-000000000001', 'Corte', '1º Turno', 'e0000000-0000-0000-0000-000000000001',
    (now() AT TIME ZONE 'America/Sao_Paulo')::date - 20, '2030-12-31'),
  ('a1000000-0000-0000-0000-000000000005', '11111111-1111-1111-1111-111111111111', 'd0000000-0000-0000-0000-00000000000a',
    'd1000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-000000000001', 'Corte', '1', NULL,
    (now() AT TIME ZONE 'America/Sao_Paulo')::date - 20, NULL);

-- Etapa 5: horas da célula, capacidades da meta por máquina e a revisão única por data, turno, máquina e unidade.
ALTER TABLE public.cells ADD COLUMN shift_hours jsonb DEFAULT '{"shift1":8,"shift2":8,"shift3":8}';
ALTER TABLE public.production_machine_goals ADD COLUMN capacity numeric CHECK (capacity IS NULL OR capacity > 0),
  ADD COLUMN nominal_capacity numeric CHECK (nominal_capacity IS NULL OR nominal_capacity > 0),
  ADD CONSTRAINT production_machine_goals_revision_key UNIQUE (date, shift, machine_id, metric_unit);
