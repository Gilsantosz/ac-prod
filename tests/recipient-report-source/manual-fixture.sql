CREATE TABLE private.manual_daily_reports(id uuid DEFAULT gen_random_uuid(),sector_id uuid,productive_date date,revision integer DEFAULT 1,updated_at timestamptz DEFAULT now(),body jsonb);
-- Legacy contract frozen for this regression: no names or reasons in absences.
CREATE FUNCTION public.telegram_manual_report_v1(p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); result jsonb;
BEGIN
 PERFORM private.telegram_service_guard();
 SELECT jsonb_build_object('id',r.id,'revision',r.revision,'updated_at',r.updated_at,'report',jsonb_build_object('date',p_date,'rows','[]'::jsonb,
  'absences',coalesce((SELECT jsonb_agg(jsonb_build_object('cell_name',cell_name,'shift',shift,'type',type,'count',n)) FROM (SELECT x->>'cell_name' cell_name,x->>'shift' shift,x->>'type' type,count(*) n FROM jsonb_array_elements(r.body->'absences') x GROUP BY 1,2,3) a),'[]')))
 INTO result FROM private.manual_daily_reports r WHERE r.sector_id=s AND r.productive_date=p_date;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.telegram_manual_report_v1(date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_manual_report_v1(date) TO service_role;
INSERT INTO public.reader_before SELECT 'manual_rpc',md5(prosrc)||coalesce(proacl::text,'') FROM pg_proc WHERE oid='public.telegram_manual_report_v1(date)'::regprocedure;
INSERT INTO private.manual_daily_reports(sector_id,productive_date,body) VALUES
 ('11111111-1111-4111-8111-111111111111','2026-11-12','{"rows":[],"absences":[
 {"id":"private-id","employee_id":"private-employee","registration":"private-registration","operator_id":"private-operator","name":"Pessoa permitida","reason":"Motivo registrado","type":"falta","cell_id":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","cell_name":"Corte","shift":"1º Turno"},
 {"name":"Nome com alias único","reason":"","type":"ausencia","cell_name":" córte ","shift":"1º Turno"},
 {"name":"PRIVATE-OTHER-CELL","reason":"PRIVATE-OTHER-REASON","type":"falta","cell_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","cell_name":"Corte","shift":"1º Turno"},
 {"name":"PRIVATE-OTHER-SHIFT","reason":"PRIVATE-SHIFT-REASON","type":"falta","cell_name":"Corte","shift":"2º Turno"},
 {"name":"PRIVATE-FORGED-ID","reason":"PRIVATE-REASON","type":"falta","cell_id":"99999999-9999-4999-8999-999999999999","cell_name":"Corte","shift":"1º Turno"}
 ]}'),
 ('99999999-9999-4999-8999-999999999999','2026-11-12','{"rows":[],"absences":[{"name":"PRIVATE-OTHER-SECTOR","reason":"PRIVATE-REASON","type":"falta","cell_name":"Corte","shift":"1º Turno"}]}');
