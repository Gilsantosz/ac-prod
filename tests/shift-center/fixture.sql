-- Estruturas mínimas usadas pela função (mesmos nomes de colunas da produção).
CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA private; CREATE SCHEMA sector_workspace;
GRANT USAGE ON SCHEMA private, sector_workspace, public TO authenticated;
CREATE TABLE private.denied(flag boolean);
CREATE FUNCTION private.assert_sector_global_read() RETURNS void LANGUAGE plpgsql STABLE AS $$
BEGIN IF current_setting('test.denied', true) = 'on' THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING ERRCODE = '42501'; END IF; END $$;
GRANT EXECUTE ON FUNCTION private.assert_sector_global_read() TO authenticated;
CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY, general_lot_code text, status text, production_archived boolean, production_closed_at timestamptz,
  total_parts int, completed_parts int, pending_parts int, progress_percent numeric, total_operations int, completed_operations int, customers_count int, created_at timestamptz, sector text);
CREATE TABLE public.replacement_orders(id uuid PRIMARY KEY, status text, general_lot_code text, lot_code text, order_number text, customer_name text, origin_cell_name text, created_at timestamptz, sector text);
CREATE TABLE public.quality_nonconformities(id uuid PRIMARY KEY, status text, severity text, deadline timestamptz, sector text);
CREATE TABLE public.production_events(id uuid PRIMARY KEY, cell_name text, event_type text, created_at timestamptz, sector text);
CREATE TABLE public.occurrences(id uuid PRIMARY KEY, date date, duration_minutes numeric, downtime numeric, sector text);
CREATE TABLE public.production_entries(id uuid PRIMARY KEY, date date, downtime numeric, sector text);
-- Visões do setor: só linhas do setor 'A' (o recorte real é feito por private.ws_matches_in_sector).
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['promob_import_batches','replacement_orders','quality_nonconformities','production_events','occurrences','production_entries'] LOOP
    EXECUTE format('CREATE VIEW sector_workspace.%1$I WITH (security_barrier=true) AS SELECT * FROM public.%1$I WHERE sector = ''A''', t);
    EXECUTE format('GRANT SELECT ON sector_workspace.%1$I TO authenticated', t);
  END LOOP; END $$;

INSERT INTO public.promob_import_batches VALUES
 ('00000000-0000-4000-8000-000000000001','16002','processed',false,null,2964,2766,198,93.65,13236,12396,14,'2026-11-04T06:00Z','A'),
 ('00000000-0000-4000-8000-000000000002','16012','imported',false,null,3124,0,3124,0,13867,0,15,'2026-11-06T13:00Z','A'),
 ('00000000-0000-4000-8000-000000000003','15000','processed',false,'2026-10-01Z',10,10,0,100,10,10,1,'2026-09-01Z','A'),
 ('00000000-0000-4000-8000-000000000004','15001','processed',true,null,10,10,0,100,10,10,1,'2026-09-02Z','A'),
 ('00000000-0000-4000-8000-000000000005','99999','processed',false,null,10,0,10,0,10,0,1,'2026-11-07Z','B');
INSERT INTO public.replacement_orders VALUES
 ('00000000-0000-4000-8000-000000000011','requested','15992','147001','147001','CLIENTE A','Corte', now() - interval '7 days','A'),
 ('00000000-0000-4000-8000-000000000012','requested','15992','147001','147001','CLIENTE A','Corte', now() - interval '6 days','A'),
 ('00000000-0000-4000-8000-000000000013','in_production','16002','147200','147200','CLIENTE B',null, now() - interval '2 hours','A'),
 ('00000000-0000-4000-8000-000000000014','completed','16002','147200','147200','CLIENTE B','Borda', now() - interval '9 days','A'),
 ('00000000-0000-4000-8000-000000000015','requested','99999','1','1','OUTRO SETOR','Corte', now() - interval '9 days','B');
INSERT INTO public.quality_nonconformities VALUES
 ('00000000-0000-4000-8000-000000000021','open','critical', now() - interval '1 day','A'),
 ('00000000-0000-4000-8000-000000000022','analysis','low', null,'A'),
 ('00000000-0000-4000-8000-000000000023','closed','critical', null,'A');
INSERT INTO public.production_events VALUES
 ('00000000-0000-4000-8000-000000000031','Corte','stage_advance','2026-11-08T23:00:00-03:00','A'),
 ('00000000-0000-4000-8000-000000000032','Corte','stage_advance','2026-11-08T08:00:00-03:00','A'),
 ('00000000-0000-4000-8000-000000000033','Corte','block','2026-11-08T09:00:00-03:00','A'),
 ('00000000-0000-4000-8000-000000000034','Corte','note','2026-11-08T09:00:00-03:00','A'),
 ('00000000-0000-4000-8000-000000000035','Corte','stage_advance','2026-11-09T00:10:00-03:00','A'),
 ('00000000-0000-4000-8000-000000000036','Borda','stage_advance','2026-11-07T23:59:00-03:00','A');
INSERT INTO public.occurrences VALUES ('00000000-0000-4000-8000-000000000041','2026-11-08',30,null,'A'), ('00000000-0000-4000-8000-000000000042','2026-11-08',null,12,'A');
INSERT INTO public.production_entries VALUES ('00000000-0000-4000-8000-000000000051','2026-11-08',15,'A'), ('00000000-0000-4000-8000-000000000052','2026-11-08',0,'A');
