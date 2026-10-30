CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS private;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE SCHEMA IF NOT EXISTS sector_workspace;
CREATE ROLE authenticated;
CREATE ROLE anon;
CREATE ROLE service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
-- Isolated fixture only: hashes are deterministic test-token bytes. The real
-- migration never creates or changes digest, authentication or sessions.
CREATE FUNCTION extensions.digest(text,text) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$SELECT convert_to($1,'UTF8')$$;
CREATE TABLE public.operator_sessions(id uuid PRIMARY KEY, token_hash text, auth_user_id uuid, device_id text,
  ended_at timestamptz, revoked_at timestamptz, expires_at timestamptz, cell_id uuid, operator_id uuid,
  shift_snapshot text, cell_name_snapshot text, machine_id uuid, machine_name_snapshot text,
  station_name_snapshot text, started_at timestamptz, last_seen_at timestamptz, sector_id text);
CREATE TABLE public.operators(id uuid PRIMARY KEY, name text, active boolean, login_enabled boolean, replacement_enabled boolean, sector_id text);
CREATE TABLE public.cells(id uuid PRIMARY KEY,name text,active boolean,sector_id text);
CREATE TABLE public.production_machines(id uuid PRIMARY KEY,active boolean,allows_replacement boolean,cell_name text,sector_id text);
CREATE TABLE public.operator_cell_assignments(operator_id uuid,cell_id uuid,active boolean,valid_from timestamptz,valid_until timestamptz,sector_id text);
CREATE TABLE public.operator_machine_assignments(operator_id uuid,machine_id uuid,active boolean,valid_from timestamptz,valid_until timestamptz,sector_id text);
CREATE TABLE public.production_pieces(id uuid PRIMARY KEY,piece_code text,piece_name text,traceability_code text,piece_uid text,
  route_steps text[],completed_steps text[],machining_side_a text,machining_side_b text,is_replacement boolean,
  description text,material text,color text,thickness numeric,width numeric,height numeric,length numeric,status text,sector_id text);
CREATE TABLE public.replacement_orders(id uuid PRIMARY KEY,original_piece_id uuid,replacement_piece_id uuid,replacement_barcode text,
  replacement_code text,status text,reason text,priority text,created_at timestamptz,general_lot_code text,lot_code text,
  order_number text,customer_name text,environment_name text,sector_id text);
CREATE TABLE public.production_stage_readings(id uuid PRIMARY KEY,piece_id uuid,event_type text,step_name text,
  created_at timestamptz,operator_name_snapshot text,machine_name text,machine_id uuid,sector_id text);
CREATE TABLE public.routing_steps(code text,name text,sequence integer);
INSERT INTO public.routing_steps VALUES('cut','Corte',1),('edge','Borda',2),('drill','Furação',3),('cnc','Usinagem',4),('packaging','Embalagem',5);
DO $$DECLARE t text;BEGIN
  FOREACH t IN ARRAY ARRAY['operator_sessions','operators','cells','production_machines','operator_cell_assignments','operator_machine_assignments','production_pieces','replacement_orders','production_stage_readings'] LOOP
    EXECUTE format('CREATE VIEW sector_workspace.%I WITH(security_barrier=true) AS SELECT * FROM public.%I WHERE sector_id = current_setting(''test.sector'',true)',t,t);
  END LOOP;
END$$;
SELECT set_config('test.uid','00000000-0000-4000-8000-000000000001',false);
SELECT set_config('test.sector','LSM',false);
INSERT INTO public.operators VALUES('00000000-0000-4000-8000-000000000002','Operador sintético',true,true,true,'LSM');
INSERT INTO public.cells VALUES('00000000-0000-4000-8000-000000000003','Corte',true,'LSM');
INSERT INTO public.production_machines VALUES('00000000-0000-4000-8000-000000000004',true,true,'Corte','LSM');
INSERT INTO public.operator_cell_assignments VALUES('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003',true,now()-interval'1 day',null,'LSM');
INSERT INTO public.operator_sessions VALUES('00000000-0000-4000-8000-000000000005',encode(convert_to('fixture-token','UTF8'),'hex'),
 '00000000-0000-4000-8000-000000000001','fixture-device',null,null,now()+interval'1 day',
 '00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002','1º','Corte',
 '00000000-0000-4000-8000-000000000004','Posto sintético','Estação sintética',now(),null,'LSM');
INSERT INTO public.production_pieces(id,piece_code,piece_name,traceability_code,piece_uid,route_steps,completed_steps,machining_side_a,machining_side_b,is_replacement,status,sector_id)
 SELECT ('10000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'ITEM.'||i,
 CASE WHEN i=259 THEN 'Régua especial %_ com acento' ELSE 'Painel '||i END,
 lpad(i::text,8,'0'),'UID.'||i,ARRAY['cut','edge','packaging'],ARRAY[]::text[],
 'A.'||i,'B.'||i,false,'replacement_requested','LSM' FROM generate_series(1,260)i;
INSERT INTO public.replacement_orders(id,original_piece_id,replacement_code,status,priority,created_at,general_lot_code,lot_code,order_number,customer_name,sector_id)
 SELECT ('20000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,('10000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,
 'REP.'||i,CASE WHEN i%3=0 THEN 'approved' WHEN i%3=1 THEN 'requested' ELSE 'under_review' END,
 CASE WHEN i=250 THEN 'critical' WHEN i=240 THEN 'high' ELSE 'normal' END,
 '2026-10-29T00:00:00Z'::timestamptz+i*interval'1 second','15974','00146895','146895','Cliente sintético','LSM' FROM generate_series(1,260)i;
INSERT INTO public.production_pieces(id,piece_code,piece_name,traceability_code,route_steps,completed_steps,is_replacement,status,sector_id)
 VALUES('30000000-0000-4000-8000-000000000001','ORIGINAL.1','Original liberada','90000001',ARRAY['cut','edge'],ARRAY[]::text[],false,'replacement_requested','LSM'),
 ('30000000-0000-4000-8000-000000000002','ORIGINAL.2','Original a caminho','90000002',ARRAY['edge','cut'],ARRAY[]::text[],false,'replacement_requested','LSM'),
 ('40000000-0000-4000-8000-000000000001','SUBSTITUTA.1','Substituta disponível','91000001',ARRAY['cut','edge'],ARRAY[]::text[],true,'in_progress','LSM'),
 ('40000000-0000-4000-8000-000000000002','SUBSTITUTA.2','Substituta a caminho','91000002',ARRAY['edge','cut'],ARRAY[]::text[],true,'in_progress','LSM');
INSERT INTO public.replacement_orders(id,original_piece_id,replacement_piece_id,replacement_code,status,created_at,general_lot_code,order_number,sector_id)
 VALUES('50000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','RELEASED.1','released',now(),'15974','146899','LSM'),
 ('50000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000002','RELEASED.2','in_production',now(),'15974','146899','LSM');
INSERT INTO public.production_stage_readings(id,piece_id,event_type,step_name,created_at,operator_name_snapshot,machine_name,machine_id,sector_id)
 VALUES('60000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','replacement_approval','cut',now()+interval'1 day','Operador sintético','Posto sintético','00000000-0000-4000-8000-000000000004','LSM');
