-- Disposable PostgreSQL 17 fixture. No production data, credentials or network.
-- Representative tables plus repository login/context implementations; current
-- production signatures and required fields were read separately before rollout.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA private;
CREATE SCHEMA extensions;
CREATE SCHEMA test;
CREATE EXTENSION pgcrypto SCHEMA extensions;
GRANT USAGE ON SCHEMA public,auth TO anon,authenticated;
GRANT USAGE ON SCHEMA public,auth,private,extensions,test TO service_role;
GRANT USAGE ON SCHEMA test TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY,name text,role text,active boolean DEFAULT true,permissions jsonb DEFAULT '{"view_dashboards":true}',managed_cells text[] DEFAULT '{}');
CREATE FUNCTION public.has_permission(permission_name text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT coalesce((SELECT active AND (role='admin' OR (permissions->>permission_name)::boolean IS TRUE) FROM public.profiles WHERE id=auth.uid()),false) $$;
CREATE FUNCTION public.profile_can_access_cell(cell_name text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT coalesce((SELECT active AND (role='admin' OR lower(btrim(cell_name))=ANY(managed_cells)) FROM public.profiles WHERE id=auth.uid()),false) $$;
CREATE TABLE public.cells(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,active boolean DEFAULT true);
CREATE TABLE public.production_machines(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,cell_name text NOT NULL,active boolean DEFAULT true,allows_normal_production boolean DEFAULT true,allows_replacement boolean DEFAULT true);
CREATE TABLE public.operators(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,login_name text,registration text,credential_hash text,active boolean DEFAULT true,login_enabled boolean DEFAULT true,deactivated_at timestamptz,locked_until timestamptz,failed_login_count int DEFAULT 0,created_at timestamptz DEFAULT now(),last_login_at timestamptz,primary_cell_id uuid,primary_machine_id uuid,shift text DEFAULT '1º Turno',shift_start_time time DEFAULT '00:00',shift_end_time time DEFAULT '23:59:59',timezone text DEFAULT 'America/Sao_Paulo');
CREATE TABLE public.operator_cell_assignments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),operator_id uuid,cell_id uuid,is_primary boolean DEFAULT false,active boolean DEFAULT true,valid_from timestamptz DEFAULT now()-interval '1 day',valid_until timestamptz);
CREATE TABLE public.operator_machine_assignments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),operator_id uuid,machine_id uuid,is_primary boolean DEFAULT false,active boolean DEFAULT true,valid_from timestamptz DEFAULT now()-interval '1 day',valid_until timestamptz);
CREATE TABLE public.operator_access_attempts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),login_name_input text,success boolean,failure_reason text,device_id text,created_at timestamptz DEFAULT clock_timestamp());
CREATE TABLE public.operator_sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),operator_id uuid NOT NULL,auth_user_id uuid,token_hash text NOT NULL,cell_id uuid,machine_id uuid,cell_name_snapshot text,machine_name_snapshot text,station_name_snapshot text,shift_snapshot text,device_id text,started_at timestamptz DEFAULT clock_timestamp(),last_seen_at timestamptz DEFAULT clock_timestamp(),expires_at timestamptz NOT NULL,sync_grace_until timestamptz,ended_at timestamptz,end_reason text,revoked_at timestamptz);
CREATE TABLE public.system_audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,user_name text,action text,entity text,entity_id text,device_id text,session_id text,success boolean,metadata jsonb);
CREATE TABLE public.production_entries(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),client_event_id text UNIQUE,date date NOT NULL,cell text NOT NULL,shift text DEFAULT '1º Turno',hour text DEFAULT '12:00',created_at timestamptz DEFAULT clock_timestamp(),produced int DEFAULT 0,operator_id uuid,operator text DEFAULT '',operator_name_snapshot text,approval_status text DEFAULT 'valid',metric_unit text,unit_of_measure text DEFAULT 'pecas',sheet_count numeric DEFAULT 0,edge_meters numeric DEFAULT 0,pieces_quantity numeric DEFAULT 0,covers_quantity numeric DEFAULT 0);
CREATE TABLE public.production_collection_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),client_event_id text UNIQUE,operator_session_id uuid,cell_name text,result_status text);
CREATE TABLE public.manual_production_records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),production_entry_id uuid,metadata jsonb,cell_name text,created_at timestamptz DEFAULT clock_timestamp());
CREATE INDEX manual_records_entry_idx ON public.manual_production_records(production_entry_id);
CREATE INDEX entries_date_idx ON public.production_entries(date);
CREATE FUNCTION public.mask_registration(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT '***'||right(value,2) $$;
ALTER TABLE public.production_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_collection_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_production_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operator_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY entries_read ON public.production_entries FOR SELECT TO authenticated USING(public.profile_can_access_cell(cell));
CREATE POLICY events_read ON public.production_collection_events FOR SELECT TO authenticated USING(public.profile_can_access_cell(cell_name));
CREATE POLICY manual_read ON public.manual_production_records FOR SELECT TO authenticated USING(public.profile_can_access_cell(cell_name));
CREATE POLICY sessions_read ON public.operator_sessions FOR SELECT TO authenticated USING(auth_user_id=auth.uid());
GRANT SELECT ON public.profiles,public.production_entries,public.production_collection_events,public.manual_production_records,public.operator_sessions TO authenticated;
CREATE TABLE test.state(key text PRIMARY KEY,value jsonb);
CREATE TABLE test.checks(label text);
GRANT ALL ON ALL TABLES IN SCHEMA test TO authenticated;
CREATE FUNCTION test.ok(value boolean,label text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF value IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; INSERT INTO test.checks VALUES(label); END $$;
CREATE FUNCTION test.val(key_name text) RETURNS jsonb LANGUAGE sql AS $$ SELECT value FROM test.state WHERE key=key_name $$;
CREATE FUNCTION test.expect_error(query text,code text,label text) RETURNS void LANGUAGE plpgsql AS $$ DECLARE caught boolean:=false; state text; BEGIN BEGIN EXECUTE query; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE; caught:=state=code; IF NOT caught THEN RAISE; END IF; END; PERFORM test.ok(caught,label); END $$;
INSERT INTO public.profiles(id,name,role,managed_cells) VALUES
('10000000-0000-4000-8000-000000000001','Admin test','admin','{}'),
('10000000-0000-4000-8000-000000000002','Corte test','viewer','{corte}'),
('10000000-0000-4000-8000-000000000003','Embalagem test','viewer','{embalagem}');
INSERT INTO public.cells(id,name) VALUES('20000000-0000-4000-8000-000000000001','Corte'),('20000000-0000-4000-8000-000000000002','Embalagem');
INSERT INTO public.production_machines(id,name,cell_name) VALUES('30000000-0000-4000-8000-000000000001','Corte 1','Corte'),('30000000-0000-4000-8000-000000000002','Corte 2','Corte'),('30000000-0000-4000-8000-000000000003','Embalagem 1','Embalagem');
-- Identifiers/credentials below belong only to this disposable fixture.
INSERT INTO public.operators(id,name,login_name,registration,credential_hash) VALUES
('40000000-0000-4000-8000-000000000001','Alice teste','alice','fixture-a',extensions.crypt('fixture-a',extensions.gen_salt('bf',4))),
('40000000-0000-4000-8000-000000000002','Bob teste','bob','fixture-b',extensions.crypt('fixture-b',extensions.gen_salt('bf',4))),
('40000000-0000-4000-8000-000000000003','Carol teste','carol','fixture-c',extensions.crypt('fixture-c',extensions.gen_salt('bf',4))),
('40000000-0000-4000-8000-000000000004','Davi teste','davi','fixture-d',extensions.crypt('fixture-d',extensions.gen_salt('bf',4)));
INSERT INTO public.operator_cell_assignments(operator_id,cell_id) SELECT id,'20000000-0000-4000-8000-000000000001' FROM public.operators WHERE login_name IN('alice','bob','carol');
INSERT INTO public.operator_cell_assignments(operator_id,cell_id) SELECT id,'20000000-0000-4000-8000-000000000002' FROM public.operators WHERE login_name IN('alice','davi');
INSERT INTO public.operator_machine_assignments(operator_id,machine_id) VALUES('40000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000001');
