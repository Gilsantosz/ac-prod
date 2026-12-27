CREATE SCHEMA private; CREATE SCHEMA auth; CREATE SCHEMA extensions; CREATE SCHEMA vault; CREATE SCHEMA cron;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('request.jwt.claim.role',true),'service_role') $$;
CREATE TABLE public.sectors(id uuid PRIMARY KEY,name text,active boolean);
CREATE TABLE public.profiles(id uuid PRIMARY KEY,name text,active boolean,role text,permissions jsonb,managed_cells text[],report_phone text,report_delivery_enabled boolean);
CREATE TABLE public.sector_profiles(profile_id uuid,sector_id uuid);
CREATE TABLE public.cells(id uuid PRIMARY KEY,name text,active boolean);
CREATE TABLE public.sector_cells(cell_id uuid,sector_id uuid);
CREATE TABLE public.report_contacts(id uuid PRIMARY KEY,sector_id uuid,name text,report_phone text,active boolean,report_delivery_enabled boolean,managed_cells text[]);
CREATE TABLE public.email_recipient_groups(id uuid PRIMARY KEY,active boolean);
CREATE TABLE public.email_recipient_group_members(group_id uuid,profile_id uuid,contact_id uuid,external_email text);
CREATE TABLE private.ws_ownership(relation_name text,resource_id text,sector_id uuid);
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('fixture.sector',true),'')::uuid$$;
CREATE FUNCTION private.ws_release() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"scoped_relations":["cells","production_entries"]}'::jsonb $$;
CREATE FUNCTION private.telegram_service_guard() RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED'; END IF; END $$;
CREATE FUNCTION private.telegram_actor_guard(p_actor uuid,p_sector uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 PERFORM private.telegram_service_guard();
 IF NOT EXISTS(SELECT 1 FROM public.profiles p JOIN public.sectors s ON s.id=p_sector AND s.active WHERE p.id=p_actor AND p.active
  AND (p.role IN('admin','manager') OR p.permissions->>'schedule_reports'='true')
  AND (p.role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles sp WHERE sp.profile_id=p.id AND sp.sector_id=p_sector))) THEN RAISE EXCEPTION 'REPORT_ACCESS_DENIED'; END IF;
END $$;
CREATE FUNCTION private.telegram_cells_allowed(p_actor uuid,p_cells text[]) RETURNS boolean LANGUAGE sql AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=p_actor AND p.active AND (p.role IN('admin','manager') OR coalesce(cardinality(p.managed_cells),0)=0 OR cardinality(p_cells)>0 AND p_cells<@p.managed_cells))
$$;
CREATE FUNCTION private.report_contact_cells(p_contact uuid,p_sector uuid,p_cells text[] DEFAULT '{}') RETURNS text[] LANGUAGE sql AS $$
 SELECT ARRAY(SELECT c.name FROM public.report_contacts r JOIN public.sector_cells sc ON sc.sector_id=r.sector_id JOIN public.cells c ON c.id=sc.cell_id AND c.active
 WHERE r.id=p_contact AND r.sector_id=p_sector AND r.active AND r.report_delivery_enabled AND c.name=ANY(r.managed_cells) AND (cardinality(p_cells)=0 OR c.name=ANY(p_cells)) ORDER BY c.name)
$$;
CREATE FUNCTION private.report_recipient_cells(p_profile uuid,p_sector uuid,p_cells text[] DEFAULT '{}') RETURNS text[] LANGUAGE sql AS $$
 SELECT ARRAY(SELECT c.name FROM public.profiles p JOIN public.sector_cells sc ON sc.sector_id=p_sector JOIN public.cells c ON c.id=sc.cell_id AND c.active
 WHERE p.id=p_profile AND p.active AND p.report_delivery_enabled AND c.name=ANY(p.managed_cells) AND (cardinality(p_cells)=0 OR c.name=ANY(p_cells)) ORDER BY c.name)
$$;
CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text UNIQUE,secret text);
CREATE VIEW vault.decrypted_secrets AS SELECT id,name,secret decrypted_secret FROM vault.secrets;
CREATE FUNCTION vault.create_secret(text,text,text) RETURNS uuid LANGUAGE sql AS $$ INSERT INTO vault.secrets(secret,name) VALUES($1,$2) RETURNING id $$;
CREATE TABLE cron.job(jobid bigserial,jobname text UNIQUE,schedule text,command text);
CREATE FUNCTION cron.schedule(text,text,text) RETURNS bigint LANGUAGE sql AS $$ INSERT INTO cron.job(jobname,schedule,command) VALUES($1,$2,$3) ON CONFLICT(jobname) DO UPDATE SET schedule=excluded.schedule,command=excluded.command RETURNING jobid $$;
CREATE FUNCTION cron.unschedule(bigint) RETURNS boolean LANGUAGE sql AS $$ WITH removed AS (DELETE FROM cron.job WHERE jobid=$1 RETURNING 1) SELECT EXISTS(SELECT 1 FROM removed) $$;
INSERT INTO vault.secrets(name,secret) VALUES('acprod_reports_cron_url','https://fixture.supabase.co/functions/v1/send-scheduled-reports'),('acprod_reports_cron_secret','synthetic-fixture-only-never-real-secret');
INSERT INTO cron.job(jobname,schedule,command) VALUES('run-send-scheduled-reports','*/10 * * * *','SELECT net.http_post(url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = ''acprod_reports_cron_url'' LIMIT 1), headers := jsonb_build_object(''x-cron-secret'',(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = ''acprod_reports_cron_secret'' LIMIT 1)), body := ''{}''::jsonb, timeout_milliseconds := 30000)');
INSERT INTO public.sectors VALUES('11111111-1111-4111-8111-111111111111','Setor A',true),('99999999-9999-4999-8999-999999999999','Setor B',true);
INSERT INTO public.profiles VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Gestor',true,'supervisor','{"schedule_reports":true}',ARRAY['Corte'],'+5511999999999',true);
INSERT INTO public.sector_profiles VALUES('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111');
INSERT INTO public.cells VALUES('cccccccc-cccc-4ccc-8ccc-cccccccccccc','Corte',true),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Bordo',true);
INSERT INTO public.sector_cells SELECT id,'11111111-1111-4111-8111-111111111111'::uuid FROM public.cells;
INSERT INTO public.report_contacts VALUES('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','Equipe','+5511888888888',true,true,ARRAY['Corte']);
CREATE TABLE public.fixture_state(name text PRIMARY KEY,id uuid,payload jsonb);
CREATE FUNCTION public.fixture_config() RETURNS jsonb LANGUAGE sql AS $$SELECT '{"name":"Produção","recipient":{"kind":"contact","id":"22222222-2222-4222-8222-222222222222"},"cells":["Corte"],"shifts":["1º Turno"],"reportType":"production_goals","frequency":"daily","timeLocal":"08:00","timezone":"America/Sao_Paulo","dateMode":"previous_day","enabled":true}'::jsonb$$;
CREATE FUNCTION public.fixture_save(c jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RETURN public.whatsapp_report_schedules_v1('save','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111',jsonb_build_object('schedule',c)); END $$;
-- Resolve the function body only after the migration is loaded.
