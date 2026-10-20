CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA private; CREATE SCHEMA auth; CREATE SCHEMA sector_workspace;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.role',true),'') $$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text,active boolean,permissions jsonb);
CREATE TABLE public.sectors(id uuid PRIMARY KEY,active boolean);
CREATE TABLE public.sector_profiles(profile_id uuid,sector_id uuid);
CREATE TABLE public.cells(id uuid PRIMARY KEY,name text,active boolean);
CREATE TABLE public.sector_cells(cell_id uuid,sector_id uuid);
CREATE TABLE private.sector_access_control(singleton boolean PRIMARY KEY,enforced boolean);
INSERT INTO private.sector_access_control VALUES(true,true);
CREATE FUNCTION private.sector_legacy_profile_can_access_cell(text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT $1='Legacy' $$;
CREATE FUNCTION private.sector_legacy_current_profile_has_global_cell_access() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE public.alert_logs(id uuid,
rule_id uuid,
message text,
triggered_at timestamptz,
resolved bool,
resolved_by uuid,
cell text,
severity text,
resolved_at timestamptz,
metadata jsonb,
date date,
signature text,
source text,
condition_active bool,
first_triggered_at timestamptz,
last_detected_at timestamptz,
occurrence_count int4,
resolution_source text,
resolution_note text,
created_at timestamptz,
updated_at timestamptz,
created_by uuid,PRIMARY KEY(id));
CREATE TABLE private.ws_ownership(relation_name text,resource_id text,sector_id uuid,PRIMARY KEY(relation_name,resource_id));
CREATE TABLE private.test_unowned_alerts(id uuid PRIMARY KEY,sector_id uuid);
CREATE TABLE public.production_lots(id uuid PRIMARY KEY,lot_code text,order_number text,general_lot_code text,customer_name text,pcp_import_batch_id uuid,sector_id uuid);
CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY,general_lot_code text);
CREATE TABLE public.production_pieces(id uuid PRIMARY KEY,lot_id uuid,sector_id uuid);
ALTER TABLE public.production_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_pieces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promob_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alert_logs ENABLE ROW LEVEL SECURITY;
