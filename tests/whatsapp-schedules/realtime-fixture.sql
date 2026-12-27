-- Fontes sintéticas para alertas e acompanhamento. As views imitam o filtro
-- de setor de sector_workspace pelo cabeçalho (fixture.sector).
CREATE SCHEMA sector_workspace;
CREATE TABLE public.alert_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),sector_id uuid,severity text,cell text,message text,created_at timestamptz,occurrence_count integer,metadata jsonb);
CREATE VIEW sector_workspace.alert_logs AS SELECT * FROM public.alert_logs WHERE sector_id=private.ws_requested_sector();
CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY,sector_id uuid,general_lot_code text,production_archived boolean DEFAULT false);
CREATE VIEW sector_workspace.promob_import_batches AS SELECT * FROM public.promob_import_batches WHERE sector_id=private.ws_requested_sector();
CREATE TABLE public.production_lots(id uuid PRIMARY KEY,sector_id uuid,pcp_import_batch_id uuid,order_number text,lot_code text,status text);
CREATE VIEW sector_workspace.production_lots AS SELECT * FROM public.production_lots WHERE sector_id=private.ws_requested_sector();
CREATE TABLE public.production_pieces(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),sector_id uuid,pcp_import_batch_id uuid,lot_id uuid,status text,current_stage text,
 piece_code text,piece_uid text,traceability_code text,piece_name text,lot_code text,order_number text,route_steps text[],completed_steps text[],is_replacement boolean DEFAULT false,
 requires_cut boolean,requires_edge boolean,requires_cnc boolean,requires_joinery boolean,manual_joinery boolean,requires_separation boolean,requires_packaging boolean);
CREATE VIEW sector_workspace.production_pieces AS SELECT * FROM public.production_pieces WHERE sector_id=private.ws_requested_sector();
CREATE TABLE public.routing_steps(code text,name text,sequence integer);
INSERT INTO public.routing_steps VALUES('cut','Corte',3),('edge','Bordo',4),('separation','Separação',7),('packaging','Embalagem',8),('drill','Furação',12);

INSERT INTO public.profiles VALUES('abababab-abab-4bab-8bab-abababababab','Administrador',true,'admin','{}',ARRAY[]::text[],NULL,false);
INSERT INTO public.report_contacts VALUES('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','Diretoria','+5511777777777',true,true,ARRAY['Corte','Bordo']);
INSERT INTO public.promob_import_batches VALUES('44444444-4444-4444-8444-444444444444','11111111-1111-4111-8111-111111111111','14001',false),
 ('45454545-4545-4545-8545-454545454545','99999999-9999-4999-8999-999999999999','99001',false);
INSERT INTO public.production_lots VALUES('55555555-5555-4555-8555-555555555555','11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','780001','14001-1','released');
INSERT INTO public.production_pieces(sector_id,pcp_import_batch_id,lot_id,status,current_stage,piece_code,piece_name,route_steps,completed_steps)
SELECT '11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','55555555-5555-4555-8555-555555555555',
 CASE WHEN n<=2 THEN 'completed' ELSE 'in_progress' END,CASE WHEN n<=2 THEN 'Concluída' ELSE 'edge' END,'P'||n,'Peça '||n,
 ARRAY['cut','edge','drill','separation','packaging'],CASE WHEN n<=2 THEN ARRAY['cut','edge','drill','separation','packaging'] WHEN n<=4 THEN ARRAY['cut','edge'] ELSE ARRAY['cut'] END
FROM generate_series(1,6) n;
INSERT INTO public.production_pieces(sector_id,pcp_import_batch_id,lot_id,status,current_stage,piece_code,piece_name,route_steps,completed_steps,is_replacement)
VALUES('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','55555555-5555-4555-8555-555555555555','planned','cut','R1','Reposição',ARRAY['cut'],ARRAY[]::text[],true);
CREATE FUNCTION public.fixture_admin_save(c jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
 RETURN public.whatsapp_report_schedules_v1('save','abababab-abab-4bab-8bab-abababababab','11111111-1111-4111-8111-111111111111',jsonb_build_object('schedule',c)); END $$;
