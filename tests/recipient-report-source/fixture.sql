\ir ../whatsapp-schedules/fixture.sql
CREATE FUNCTION public.report_message_recipient_cells_v1(p_actor uuid,p_sector uuid,p_profile uuid,p_contact uuid) RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE allowed text[]; BEGIN
 PERFORM private.telegram_actor_guard(p_actor,p_sector);
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector OR num_nonnulls(p_profile,p_contact)<>1 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
 allowed:=CASE WHEN p_contact IS NOT NULL THEN private.report_contact_cells(p_contact,p_sector) ELSE private.report_recipient_cells(p_profile,p_sector) END;
 allowed:=ARRAY(SELECT cell FROM unnest(allowed) cell WHERE private.telegram_cells_allowed(p_actor,ARRAY[cell]));
 IF cardinality(allowed)=0 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
 RETURN allowed;
END $$;
CREATE FUNCTION private.file_job_actor_v1() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT NULL::uuid $$;
REVOKE ALL ON FUNCTION private.file_job_actor_v1() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.file_job_actor_v1() TO authenticated;
CREATE VIEW public.ws_data_cells AS SELECT c.* FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=private.ws_requested_sector();
CREATE TABLE public.fixture_entries(id uuid,sector_id uuid,date date,shift text,cell text,hour text,produced numeric,target numeric,scrap numeric,downtime numeric,created_at timestamptz DEFAULT now(),client_event_id uuid,metric_unit text DEFAULT 'pieces',metric_name text,process_step text,operation_name text,route_name text,approval_status text DEFAULT 'valid',entry_mode text,source text,pieces_quantity numeric,edge_meters numeric,sheet_count numeric,covers_quantity numeric,notes text);
INSERT INTO public.fixture_entries(id,sector_id,date,shift,cell,produced,notes) VALUES
 ('01010101-0101-4101-8101-010101010101','11111111-1111-4111-8111-111111111111','2026-11-12','1º Turno','Corte',10,'private note'),
 ('02020202-0202-4202-8202-020202020202','11111111-1111-4111-8111-111111111111','2026-11-12','1º Turno','Bordo',20,'private note'),
 ('03030303-0303-4303-8303-030303030303','99999999-9999-4999-8999-999999999999','2026-11-12','1º Turno','Corte',30,'other sector');
CREATE VIEW public.ws_data_production_entries WITH(security_barrier=true) AS SELECT * FROM public.fixture_entries WHERE sector_id=private.ws_requested_sector() AND private.file_job_actor_v1() IS NULL;
CREATE TABLE public.fixture_goals(id uuid DEFAULT gen_random_uuid(),date date,shift text,cell_name text,metric_unit text,target numeric,capacity numeric,updated_at timestamptz DEFAULT now());
INSERT INTO public.fixture_goals(date,shift,cell_name,metric_unit,target) VALUES('2026-11-01','1º Turno','Corte','pieces',20),('2026-11-01','1º Turno','Bordo','meters',100);
CREATE VIEW public.ws_data_production_daily_goals AS SELECT * FROM public.fixture_goals;
CREATE TABLE public.fixture_calendar(id uuid DEFAULT gen_random_uuid(),date date,cell text,shift text,is_workday boolean,updated_at timestamptz DEFAULT now());
INSERT INTO public.fixture_calendar(date,cell,is_workday) VALUES('2026-11-12','Corte',true),('2026-11-12',NULL,true),('2026-11-12','Bordo',true);
CREATE VIEW public.ws_data_workday_calendar AS SELECT * FROM public.fixture_calendar;
CREATE TABLE public.fixture_lots(id uuid,sector_id uuid,lot_code text,current_cell text,current_stage text,status text,planned_quantity numeric,updated_at timestamptz DEFAULT now());
INSERT INTO public.fixture_lots VALUES
 ('44444444-4444-4444-8444-444444444444','11111111-1111-4111-8111-111111111111','LOT-A','Corte','cut','in_progress',50,now()),
 ('55555555-5555-4555-8555-555555555555','11111111-1111-4111-8111-111111111111','LOT-B','Bordo','edge','in_progress',60,now()),
 ('66666666-6666-4666-8666-666666666666','99999999-9999-4999-8999-999999999999','LOT-OTHER','Corte','cut','in_progress',70,now());
CREATE VIEW public.ws_data_production_lots WITH(security_barrier=true) AS SELECT * FROM public.fixture_lots WHERE sector_id=private.ws_requested_sector() AND private.file_job_actor_v1() IS NULL;
CREATE TABLE public.fixture_readings(id uuid,lot_id uuid,cell_name text,quantity numeric,unit_of_measure text,status text,created_at timestamptz DEFAULT now());
INSERT INTO public.fixture_readings(id,lot_id,cell_name,quantity,unit_of_measure,status) VALUES
 ('77777777-7777-4777-8777-777777777777','44444444-4444-4444-8444-444444444444','Corte',5,'m²','approved'),
 ('88888888-8888-4888-8888-888888888888','44444444-4444-4444-8444-444444444444','Bordo',7,'meters','approved');
CREATE VIEW public.ws_data_production_stage_readings AS SELECT r.* FROM public.fixture_readings r JOIN public.ws_data_production_lots l ON l.id=r.lot_id;
-- Like production, the facts view does not expose a unit. The bridge must join
-- the same scoped reading; its quantity cannot be labelled with a made-up unit.
CREATE VIEW public.ws_data_collection_stage_facts AS SELECT r.id reading_id,r.lot_id,r.cell_name,'cut'::text step_code_canonico,r.quantity,r.created_at read_at,r.status FROM public.ws_data_production_stage_readings r;
GRANT SELECT ON public.ws_data_cells,public.ws_data_production_entries,public.ws_data_production_daily_goals,public.ws_data_workday_calendar,public.ws_data_production_lots,public.ws_data_collection_stage_facts,public.ws_data_production_stage_readings TO service_role;
CREATE TABLE public.reader_before AS SELECT 'acl'::text name,proacl::text value FROM pg_proc WHERE oid='private.file_job_actor_v1()'::regprocedure
 UNION ALL SELECT oid::regclass::text,md5(pg_get_viewdef(oid,true)) FROM pg_class WHERE relname LIKE 'ws_data_%';
