-- Native People/Capacity pilot. No employee credentials are copied, no existing
-- operational table is rewritten, and official vacation approval stays disabled
-- until a separately reviewed legal/HR release is homologated.
CREATE TABLE public.hr_workspace_settings (
 sector_id uuid PRIMARY KEY REFERENCES public.sectors(id),
 pilot_enabled boolean NOT NULL DEFAULT true,
 official_approvals_enabled boolean NOT NULL DEFAULT false,
 rules_homologated boolean NOT NULL DEFAULT false,
 calendar_homologated boolean NOT NULL DEFAULT false,
 balances_homologated boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid REFERENCES public.profiles(id)
);
INSERT INTO public.hr_workspace_settings(sector_id) SELECT id FROM public.sectors ON CONFLICT DO NOTHING;
CREATE FUNCTION private.hr_seed_sector_settings() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN INSERT INTO public.hr_workspace_settings(sector_id) VALUES(NEW.id) ON CONFLICT DO NOTHING; RETURN NEW; END $$;
REVOKE ALL ON FUNCTION private.hr_seed_sector_settings() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER hr_seed_sector_settings AFTER INSERT ON public.sectors FOR EACH ROW EXECUTE FUNCTION private.hr_seed_sector_settings();

CREATE TABLE public.hr_employers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 160),
 establishment_name text, corporate_registration text,
 timezone text NOT NULL DEFAULT 'America/Sao_Paulo', calendar_id uuid,
 collective_agreement text, validated boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.profiles(id)
);
CREATE UNIQUE INDEX hr_employers_registration ON public.hr_employers(corporate_registration) WHERE corporate_registration IS NOT NULL;

CREATE TABLE public.hr_calendars (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 160),
 timezone text NOT NULL DEFAULT 'America/Sao_Paulo',
 days jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(days)='array'),
 validation_status text NOT NULL DEFAULT 'pending' CHECK(validation_status IN('pending','validated')),
 source text, revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES public.profiles(id)
);
ALTER TABLE public.hr_employers ADD CONSTRAINT hr_employer_calendar_fk FOREIGN KEY(calendar_id) REFERENCES public.hr_calendars(id);

CREATE TABLE public.hr_employees (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 160),
 corporate_id text, employer_id uuid REFERENCES public.hr_employers(id),
 operator_id uuid UNIQUE REFERENCES public.operators(id), profile_id uuid UNIQUE REFERENCES public.profiles(id),
 active boolean NOT NULL DEFAULT true, source text NOT NULL DEFAULT 'manual', source_key text,
 revision integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.profiles(id),
 UNIQUE(employer_id,corporate_id), CHECK(corporate_id IS NULL OR employer_id IS NOT NULL)
);
-- A person is global; these memberships authorize historical/current sector use.
-- Transfers add scope without changing the person's immutable UUID or old events.
CREATE TABLE public.hr_employee_sectors (
 id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(), revision integer NOT NULL DEFAULT 1,
 employee_id uuid NOT NULL REFERENCES public.hr_employees(id),
 sector_id uuid NOT NULL REFERENCES public.sectors(id), PRIMARY KEY(employee_id,sector_id)
);

CREATE TABLE public.hr_employments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 employee_id uuid NOT NULL REFERENCES public.hr_employees(id), employer_id uuid REFERENCES public.hr_employers(id),
 admission_date date, termination_date date,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','active','inactive','terminated')),
 regime text NOT NULL DEFAULT 'pending', calendar_id uuid REFERENCES public.hr_calendars(id),
 collective_agreement text, rules_version text, source text NOT NULL DEFAULT 'manual',
 validation_status text NOT NULL DEFAULT 'pending' CHECK(validation_status IN('pending','validated')),
 revision integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.profiles(id),
 CHECK(termination_date IS NULL OR admission_date IS NOT NULL AND termination_date>=admission_date),
 CHECK(validation_status<>'validated' OR admission_date IS NOT NULL AND employer_id IS NOT NULL AND calendar_id IS NOT NULL AND regime<>'pending' AND rules_version IS NOT NULL)
);

CREATE TABLE public.hr_allocations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 employee_id uuid NOT NULL REFERENCES public.hr_employees(id), employment_id uuid NOT NULL REFERENCES public.hr_employments(id),
 cell_id uuid NOT NULL REFERENCES public.cells(id), cell_name text NOT NULL,
 shift text NOT NULL CHECK(shift IN('1','2','3','1º Turno','2º Turno','3º Turno')), machine_id uuid REFERENCES public.production_machines(id),
 valid_from date NOT NULL, valid_until date, allocation_fraction numeric NOT NULL DEFAULT 1 CHECK(allocation_fraction>0 AND allocation_fraction<=1),
 revision integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.profiles(id),
 CHECK(valid_until IS NULL OR valid_until>=valid_from)
);

CREATE TABLE public.hr_schedules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 employee_id uuid NOT NULL REFERENCES public.hr_employees(id), employment_id uuid NOT NULL REFERENCES public.hr_employments(id),
 allocation_id uuid REFERENCES public.hr_allocations(id), cell_id uuid NOT NULL REFERENCES public.cells(id), cell_name text NOT NULL,
 shift text NOT NULL CHECK(shift IN('1','2','3','1º Turno','2º Turno','3º Turno')), work_date date NOT NULL,
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 break_minutes integer NOT NULL DEFAULT 0 CHECK(break_minutes BETWEEN 0 AND 1440),
 break_intervals jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(break_intervals)='array'),
 source text NOT NULL DEFAULT 'declared', revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES public.profiles(id), CHECK(ends_at>starts_at AND ends_at<=starts_at+interval '24 hours'),
 CHECK(break_minutes<extract(epoch FROM ends_at-starts_at)/60)
);

CREATE TABLE public.hr_skills (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 160), critical boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.profiles(id), UNIQUE(sector_id,name)
);
CREATE TABLE public.hr_employee_skills (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 employee_id uuid NOT NULL REFERENCES public.hr_employees(id), skill_id uuid NOT NULL REFERENCES public.hr_skills(id),
 valid_from date NOT NULL, valid_until date, validated_by uuid REFERENCES public.profiles(id),
 validation_status text NOT NULL DEFAULT 'pending' CHECK(validation_status IN('pending','validated')),
 source text, revision integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.profiles(id),
 CHECK(valid_until IS NULL OR valid_until>=valid_from), CHECK(validation_status<>'validated' OR validated_by IS NOT NULL)
);

CREATE TABLE public.hr_vacation_periods (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 employment_id uuid NOT NULL REFERENCES public.hr_employments(id), employee_id uuid NOT NULL REFERENCES public.hr_employees(id),
 acquisition_start date NOT NULL, acquisition_end date NOT NULL, concession_end date NOT NULL,
 entitlement_days numeric, validation_status text NOT NULL DEFAULT 'pending' CHECK(validation_status IN('pending','validated','projected')),
 source text, rules_version text, revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.profiles(id),
 UNIQUE(employment_id,acquisition_start), CHECK(acquisition_end>=acquisition_start AND concession_end>=acquisition_end),
 CHECK(entitlement_days IS NULL OR entitlement_days BETWEEN 0 AND 60),
 CHECK(validation_status<>'validated' OR entitlement_days IS NOT NULL AND source IS NOT NULL AND rules_version IS NOT NULL)
);
CREATE TABLE public.hr_vacation_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 employee_id uuid NOT NULL REFERENCES public.hr_employees(id), employment_id uuid NOT NULL REFERENCES public.hr_employments(id),
 period_id uuid REFERENCES public.hr_vacation_periods(id), start_date date NOT NULL, end_date date NOT NULL,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN('draft','requested','under_review','in_review','approved','in_progress','completed','rejected','cancelled')),
 abono_days numeric NOT NULL DEFAULT 0 CHECK(abono_days>=0), consent_split boolean NOT NULL DEFAULT false,
 notice_date date, payment_date date, abono_request_date date, expected_return_at timestamptz, actual_return_at timestamptz,
 financial_status text NOT NULL DEFAULT 'pending', legal_validation jsonb NOT NULL DEFAULT '{}', decision_versions jsonb NOT NULL DEFAULT '{}',
 historical_status text, historical_fact boolean NOT NULL DEFAULT false, compliance_status text NOT NULL DEFAULT 'pending',
 source text NOT NULL DEFAULT 'manual', projected boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.profiles(id), CHECK(end_date>=start_date AND end_date<=start_date+60)
);
CREATE TABLE public.hr_vacation_segments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid NOT NULL REFERENCES public.hr_vacation_requests(id),
 period_id uuid REFERENCES public.hr_vacation_periods(id), start_date date NOT NULL, end_date date NOT NULL,
 CHECK(end_date>=start_date), UNIQUE(request_id,start_date)
);
CREATE TABLE public.hr_vacation_ledger (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 period_id uuid NOT NULL REFERENCES public.hr_vacation_periods(id), request_id uuid REFERENCES public.hr_vacation_requests(id),
 operation_key text NOT NULL UNIQUE, movement text NOT NULL CHECK(movement IN('credit','adjustment','reserve','consume','release','abono')),
 days numeric NOT NULL CHECK(days<>0), created_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.profiles(id)
);

CREATE TABLE public.hr_absences (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 employee_id uuid NOT NULL REFERENCES public.hr_employees(id), employment_id uuid NOT NULL REFERENCES public.hr_employments(id),
 allocation_id uuid REFERENCES public.hr_allocations(id), cell_id uuid REFERENCES public.cells(id), cell_name text,
 starts_at timestamptz NOT NULL, ends_at timestamptz,
 type text NOT NULL CHECK(type IN('falta','falta_parcial','afastamento')),
 status text NOT NULL DEFAULT 'confirmed' CHECK(status IN('draft','confirmed','closed','cancelled')),
 expected_return_at timestamptz, actual_return_at timestamptz,
 source text NOT NULL DEFAULT 'declared', revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid REFERENCES public.profiles(id), CHECK(ends_at IS NULL OR ends_at>starts_at),
 CHECK(type='afastamento' OR ends_at IS NOT NULL), CHECK(status<>'closed' OR ends_at IS NOT NULL AND actual_return_at IS NOT NULL)
);
-- Deliberately no CID, diagnosis, free medical justification or documents in the
-- pilot API. Medical documents need a separate privacy/retention authorization.

CREATE TABLE public.hr_capacity_models (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 cell_id uuid NOT NULL REFERENCES public.cells(id), cell_name text NOT NULL, shift text NOT NULL CHECK(shift IN('1','2','3','1º Turno','2º Turno','3º Turno')),
 machine_id uuid REFERENCES public.production_machines(id), product_family text,
 metric_unit text NOT NULL CHECK(metric_unit IN('pieces','meters','sheets','covers','pecas','peças','metros','chapas','capas')),
 model_type text NOT NULL CHECK(model_type IN('linear','team_curve')),
 rate_per_labor_hour numeric CHECK(rate_per_labor_hour>=0), nominal_capacity numeric CHECK(nominal_capacity>=0),
 resource_capacity numeric CHECK(resource_capacity>=0), material_capacity numeric CHECK(material_capacity>=0), blocking_coverage boolean NOT NULL DEFAULT false,
 min_staff integer NOT NULL DEFAULT 1 CHECK(min_staff>=0), required_skill_ids uuid[] NOT NULL DEFAULT '{}',
 team_curve jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(team_curve)='array'),
 calibration_source text, calibration_sample integer CHECK(calibration_sample>=0), calibration_date date,
 valid_from date NOT NULL, valid_until date,
 validation_status text NOT NULL DEFAULT 'pending' CHECK(validation_status IN('pending','validated')),
 revision integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.profiles(id),
 CHECK(valid_until IS NULL OR valid_until>=valid_from),
 CHECK(model_type<>'linear' OR rate_per_labor_hour IS NOT NULL),
 CHECK(model_type<>'team_curve' OR jsonb_array_length(team_curve)>0),
 CHECK(validation_status<>'validated' OR calibration_source IS NOT NULL)
);
CREATE TABLE public.hr_capacity_scenarios (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 160), assumptions jsonb NOT NULL DEFAULT '{}',
 results jsonb NOT NULL DEFAULT '{}', input_versions jsonb NOT NULL DEFAULT '{}', justification text,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN('draft','archived')),
 revision integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.profiles(id)
);
CREATE TABLE public.hr_import_batches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 file_hash text NOT NULL CHECK(file_hash~'^[a-f0-9]{64}$'), source text NOT NULL,
 importer_version text NOT NULL, mapping jsonb NOT NULL DEFAULT '{}',
 imported_count integer NOT NULL DEFAULT 0 CHECK(imported_count>=0), pending_count integer NOT NULL DEFAULT 0 CHECK(pending_count>=0),
 rejected_count integer NOT NULL DEFAULT 0 CHECK(rejected_count>=0), status text NOT NULL DEFAULT 'preview' CHECK(status IN('preview','confirmed','partial')),
 revision integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.profiles(id), UNIQUE(sector_id,file_hash,source,importer_version)
);
CREATE TABLE public.hr_absence_occurrences (
 absence_id uuid NOT NULL REFERENCES public.hr_absences(id), occurrence_id uuid NOT NULL REFERENCES public.occurrences(id),
 sector_id uuid NOT NULL REFERENCES public.sectors(id), linked_by uuid NOT NULL REFERENCES public.profiles(id),
 linked_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(absence_id,occurrence_id)
);
CREATE TABLE private.hr_command_receipts (
 actor_id uuid NOT NULL, request_id uuid NOT NULL, sector_id uuid NOT NULL, payload_hash text NOT NULL,
 result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(actor_id,request_id)
);
CREATE TABLE private.hr_record_revisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL, entity text NOT NULL, entity_id uuid NOT NULL,
 revision integer NOT NULL, actor_id uuid NOT NULL, operation text NOT NULL,
 previous_data jsonb, current_data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(entity,entity_id,revision)
);
CREATE TABLE private.hr_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL, workspace_revision integer NOT NULL,
 entity text NOT NULL, entity_id uuid NOT NULL, record_revision integer NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(sector_id,workspace_revision)
);
CREATE TABLE private.hr_import_contents (
 batch_id uuid PRIMARY KEY REFERENCES public.hr_import_batches(id), content_hash text NOT NULL, result jsonb NOT NULL
);
CREATE UNIQUE INDEX hr_employee_source_identity ON public.hr_employees(source,source_key) WHERE source_key IS NOT NULL;
CREATE INDEX hr_allocations_employee_window ON public.hr_allocations(employee_id,valid_from,valid_until);
CREATE INDEX hr_schedules_employee_window ON public.hr_schedules(employee_id,starts_at,ends_at);
CREATE INDEX hr_schedules_sector_window ON public.hr_schedules(sector_id,work_date,cell_id,shift);
CREATE INDEX hr_absences_employee_window ON public.hr_absences(employee_id,starts_at,ends_at);
CREATE INDEX hr_vacations_employee_window ON public.hr_vacation_requests(employee_id,start_date,end_date);
CREATE INDEX hr_employments_employee ON public.hr_employments(employee_id);
CREATE INDEX hr_vacation_ledger_period ON public.hr_vacation_ledger(period_id);
CREATE INDEX hr_outbox_sector_revision ON private.hr_outbox(sector_id,workspace_revision);

-- Every exposed table is closed to direct Data API access. Authorized callers
-- use whitelisted commands and the privacy-specific snapshot below. RLS also
-- fails closed if a future release accidentally adds a direct table grant.
DO $$ DECLARE t text; BEGIN
 FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'hr\_%' ESCAPE '\' LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
 END LOOP;
 FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='private' AND tablename LIKE 'hr\_%' ESCAPE '\' LOOP
  EXECUTE format('ALTER TABLE private.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON private.%I FROM PUBLIC,anon,authenticated',t);
 END LOOP;
END $$;

CREATE FUNCTION private.hr_permissions(p_sector uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p record; allowed boolean; capacity boolean; BEGIN
 SELECT role,permissions,active INTO p FROM public.profiles WHERE id=auth.uid();
 IF auth.uid() IS NULL OR p.active IS DISTINCT FROM true OR p_sector IS NULL OR NOT private.sector_can_read(p_sector) THEN
  RAISE EXCEPTION 'HR_ACCESS_DENIED' USING ERRCODE='42501';
 END IF;
 capacity:=CASE WHEN p.permissions ? 'view_people_capacity' THEN p.permissions->'view_people_capacity'='true'::jsonb
  ELSE p.role='admin' OR p.permissions->'view_dashboards'='true'::jsonb END;
 allowed:=coalesce(p.permissions->'manage_hr_records'='true'::jsonb,false);
 RETURN jsonb_build_object('view_capacity',coalesce(capacity,false) OR allowed OR coalesce(p.permissions->'manage_people_schedules'='true'::jsonb,false),
  'manage_hr_records',allowed,
  'manage_schedules',coalesce(p.permissions->'manage_people_schedules'='true'::jsonb,false),
  'approve_vacations',coalesce(p.permissions->'approve_vacations'='true'::jsonb,false),
  'manage_configuration',p.role='admin' AND coalesce(p.permissions->'manage_people_configuration'<>'false'::jsonb,true));
END $$;
REVOKE ALL ON FUNCTION private.hr_permissions(uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.hr_cell_visible(p_sector uuid,p_cell uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_cell IS NOT NULL AND EXISTS(SELECT 1 FROM public.sector_cells sc JOIN public.cells c ON c.id=sc.cell_id
  WHERE sc.sector_id=p_sector AND sc.cell_id=p_cell AND (public.current_profile_has_global_cell_access() OR public.profile_can_access_cell(c.name)));
$$;
REVOKE ALL ON FUNCTION private.hr_cell_visible(uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.hr_employee_in_sector(p_employee uuid,p_sector uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.hr_employee_sectors WHERE employee_id=p_employee AND sector_id=p_sector);
$$;
REVOKE ALL ON FUNCTION private.hr_employee_in_sector(uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.hr_operational_person_visible(p_employee uuid,p_sector uuid,p_record jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH bounds AS (
  SELECT coalesce(nullif(p_record->>'work_date','')::date,nullif(p_record->>'start_date','')::date,(nullif(p_record->>'starts_at','')::timestamptz AT TIME ZONE coalesce(er.timezone,'America/Sao_Paulo'))::date,nullif(p_record->>'valid_from','')::date,'-infinity'::date) first_day,
   coalesce(nullif(p_record->>'work_date','')::date,nullif(p_record->>'end_date','')::date,(nullif(p_record->>'ends_at','')::timestamptz AT TIME ZONE coalesce(er.timezone,'America/Sao_Paulo'))::date,nullif(p_record->>'valid_until','')::date,'infinity'::date) last_day
   FROM (SELECT 1) base LEFT JOIN public.hr_employments em ON em.id=nullif(p_record->>'employment_id','')::uuid LEFT JOIN public.hr_employers er ON er.id=em.employer_id
 ) SELECT EXISTS(SELECT 1 FROM public.hr_allocations a CROSS JOIN bounds b WHERE a.employee_id=p_employee AND a.sector_id=p_sector AND private.hr_cell_visible(p_sector,a.cell_id) AND a.valid_from<=b.last_day AND coalesce(a.valid_until,'infinity'::date)>=b.first_day)
  OR EXISTS(SELECT 1 FROM public.hr_schedules r CROSS JOIN bounds b WHERE r.employee_id=p_employee AND r.sector_id=p_sector AND private.hr_cell_visible(p_sector,r.cell_id) AND r.work_date BETWEEN b.first_day-1 AND b.last_day);
$$;
REVOKE ALL ON FUNCTION private.hr_operational_person_visible(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.hr_workspace_snapshot(p_from date,p_to date) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); perms jsonb; hr boolean; result jsonb; ids uuid[]; cfg jsonb; BEGIN
 perms:=private.hr_permissions(s); hr:=(perms->>'manage_hr_records')::boolean;
 IF NOT (perms->>'view_capacity')::boolean AND NOT (perms->>'manage_configuration')::boolean THEN RAISE EXCEPTION 'HR_ACCESS_DENIED' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>730 THEN RAISE EXCEPTION 'HR_INVALID_DATE_RANGE'; END IF;
 SELECT to_jsonb(r) INTO cfg FROM public.hr_workspace_settings r WHERE sector_id=s;
 cfg:=coalesce(cfg,jsonb_build_object('sector_id',s,'pilot_enabled',true,'official_approvals_enabled',false,'rules_homologated',false,'calendar_homologated',false,'balances_homologated',false,'revision',0));
 IF NOT (perms->>'view_capacity')::boolean THEN RETURN jsonb_build_object('sector_id',s,'revision',(cfg->>'revision')::integer,'updated_at',cfg->'updated_at','config',cfg,'permissions',perms,
  'employees','[]'::jsonb,'employers','[]'::jsonb,'calendars','[]'::jsonb,'employments','[]'::jsonb,'allocations','[]'::jsonb,'schedules','[]'::jsonb,'skills','[]'::jsonb,'employee_skills','[]'::jsonb,'vacation_periods','[]'::jsonb,'vacations','[]'::jsonb,'absences','[]'::jsonb,'capacity_models','[]'::jsonb,'scenarios','[]'::jsonb,'import_batches','[]'::jsonb,'operators','[]'::jsonb,'profiles','[]'::jsonb); END IF;
 SELECT coalesce(array_agg(e.id),'{}') INTO ids FROM public.hr_employees e WHERE private.hr_employee_in_sector(e.id,s)
  AND (hr OR EXISTS(SELECT 1 FROM public.hr_schedules a WHERE a.employee_id=e.id AND a.sector_id=s AND a.work_date BETWEEN p_from-1 AND p_to AND private.hr_cell_visible(s,a.cell_id))
   OR EXISTS(SELECT 1 FROM public.hr_allocations a WHERE a.employee_id=e.id AND a.sector_id=s AND a.valid_from<=p_to AND coalesce(a.valid_until,'infinity'::date)>=p_from AND private.hr_cell_visible(s,a.cell_id)));
 result:=jsonb_build_object('sector_id',s,'revision',(cfg->>'revision')::integer,'updated_at',cfg->'updated_at','config',cfg,'permissions',perms,'from',p_from,'to',p_to,
  'operators',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'name',o.name)),'[]') FROM public.operators o JOIN public.sector_operators so ON so.operator_id=o.id WHERE so.sector_id=s AND o.active) ELSE '[]'::jsonb END,
  'profiles',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name)),'[]') FROM public.profiles p WHERE p.active AND (EXISTS(SELECT 1 FROM public.sector_profiles sp WHERE sp.profile_id=p.id AND sp.sector_id=s) OR p.id=auth.uid())) ELSE '[]'::jsonb END,
  'employees',(SELECT coalesce(jsonb_agg(CASE WHEN hr THEN to_jsonb(e) ELSE jsonb_build_object('id',e.id,'name',e.name,'active',e.active,'revision',e.revision) END ORDER BY e.name),'[]') FROM public.hr_employees e WHERE e.id=ANY(ids)),
  'employers',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_employers r WHERE sector_id=s) ELSE '[]'::jsonb END,
  'calendars',CASE WHEN hr OR (perms->>'manage_schedules')::boolean THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_calendars r WHERE sector_id=s) ELSE '[]'::jsonb END,
  'employments',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_employments r WHERE employee_id=ANY(ids)) WHEN (perms->>'manage_schedules')::boolean THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'employee_id',r.employee_id)),'[]') FROM public.hr_employments r WHERE employee_id=ANY(ids)) ELSE '[]'::jsonb END,
  'allocations',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_allocations r WHERE sector_id=s AND employee_id=ANY(ids) AND valid_from<=p_to AND coalesce(valid_until,'infinity'::date)>=p_from AND (hr OR private.hr_cell_visible(s,cell_id))),
  'schedules',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_schedules r WHERE sector_id=s AND employee_id=ANY(ids) AND work_date BETWEEN p_from-1 AND p_to AND (hr OR private.hr_cell_visible(s,cell_id))),
  'skills',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_skills r WHERE sector_id=s),
  'employee_skills',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_employee_skills r WHERE sector_id=s AND employee_id=ANY(ids) AND valid_from<=p_to AND coalesce(valid_until,'infinity'::date)>=p_from),
  'vacation_periods',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object(
    'available_days',CASE WHEN entitlement_days IS NULL OR validation_status<>'validated' THEN NULL ELSE coalesce(l.credit,0)-coalesce(l.reserve,0)-coalesce(l.consumed,0)-coalesce(l.abono,0) END,
    'reserved_days',coalesce(l.reserve,0),'consumed_days',coalesce(l.consumed,0),'abono_days',coalesce(l.abono,0),
    'legal_context_complete',NOT EXISTS(SELECT 1 FROM public.hr_vacation_requests v WHERE v.period_id=r.id AND v.sector_id<>s AND (v.status IN('approved','in_progress','completed') OR EXISTS(SELECT 1 FROM public.hr_vacation_ledger e WHERE e.request_id=v.id AND e.movement='consume'))))),'[]')
   FROM public.hr_vacation_periods r LEFT JOIN LATERAL(SELECT
    sum(days) FILTER(WHERE movement IN('credit','adjustment')) credit,
    sum(CASE WHEN movement='reserve' THEN days WHEN movement IN('release','consume') THEN -days ELSE 0 END) reserve,
    sum(days) FILTER(WHERE movement='consume') consumed,sum(days) FILTER(WHERE movement='abono') abono
    FROM public.hr_vacation_ledger WHERE period_id=r.id) l ON true WHERE r.employee_id=ANY(ids)) ELSE '[]'::jsonb END,
  'vacations',(SELECT coalesce(jsonb_agg(CASE WHEN hr AND r.sector_id=s THEN to_jsonb(r)||jsonb_build_object('timezone',coalesce(er.timezone,'America/Sao_Paulo')) ELSE jsonb_build_object('id',r.id,'employee_id',r.employee_id,'employment_id',r.employment_id,'start_date',r.start_date,'end_date',r.end_date,'status',r.status,'revision',r.revision,'timezone',coalesce(er.timezone,'America/Sao_Paulo')) END),'[]') FROM public.hr_vacation_requests r JOIN public.hr_employments em ON em.id=r.employment_id LEFT JOIN public.hr_employers er ON er.id=em.employer_id WHERE r.employee_id=ANY(ids) AND (hr AND r.sector_id=s OR r.status IN('approved','in_progress','completed') AND r.start_date<=p_to AND r.end_date>=p_from)),
  'absences',(SELECT coalesce(jsonb_agg(CASE WHEN hr AND r.sector_id=s THEN to_jsonb(r) ELSE jsonb_build_object('id',r.id,'employee_id',r.employee_id,'employment_id',r.employment_id,'starts_at',r.starts_at,'ends_at',r.ends_at,'type','ausencia','status',r.status,'revision',r.revision) END),'[]') FROM public.hr_absences r JOIN public.hr_employments em ON em.id=r.employment_id LEFT JOIN public.hr_employers er ON er.id=em.employer_id
    WHERE r.employee_id=ANY(ids) AND r.starts_at<((p_to+2)::timestamp AT TIME ZONE coalesce(er.timezone,'America/Sao_Paulo')) AND coalesce(r.ends_at,'infinity'::timestamptz)>((p_from-1)::timestamp AT TIME ZONE coalesce(er.timezone,'America/Sao_Paulo')) AND (hr AND r.sector_id=s OR r.status IN('confirmed','closed'))),
  'capacity_models',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_capacity_models r WHERE sector_id=s AND valid_from<=p_to AND coalesce(valid_until,'infinity'::date)>=p_from AND (hr OR private.hr_cell_visible(s,cell_id))),
  'scenarios',(SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_capacity_scenarios r WHERE sector_id=s AND (hr OR created_by=auth.uid())),
  'import_batches',CASE WHEN hr THEN (SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]') FROM public.hr_import_batches r WHERE sector_id=s) ELSE '[]'::jsonb END);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION private.hr_workspace_snapshot(date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.hr_workspace_snapshot(date,date) TO authenticated;
CREATE FUNCTION public.get_hr_workspace_v1(p_from date,p_to date) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$ SELECT private.hr_workspace_snapshot(p_from,p_to) $$;
REVOKE ALL ON FUNCTION public.get_hr_workspace_v1(date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_hr_workspace_v1(date,date) TO authenticated;

-- A blocking coverage model is explicitly configured and homologated. Assess
-- its canonical roster at every relevant interval edge, not an async projection.
CREATE FUNCTION private.hr_check_vacation_coverage(p_body jsonb,p_employee uuid,p_timezone text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE m public.hr_capacity_models%ROWTYPE; edge timestamptz; staff integer; skill uuid;
 v_start timestamptz:=((p_body->>'start_date')::date::timestamp AT TIME ZONE p_timezone);
 v_end timestamptz:=(((p_body->>'end_date')::date+1)::timestamp AT TIME ZONE p_timezone);
BEGIN
 FOR m IN SELECT c.* FROM public.hr_capacity_models c WHERE c.blocking_coverage AND EXISTS(
  SELECT 1 FROM public.hr_schedules r WHERE r.employee_id=p_employee AND r.cell_id=c.cell_id AND r.shift=c.shift AND r.starts_at<v_end AND r.ends_at>v_start
   AND r.work_date>=c.valid_from AND r.work_date<=coalesce(c.valid_until,'infinity'::date)) LOOP
  IF m.validation_status<>'validated' THEN RAISE EXCEPTION 'HR_CAPACITY_NOT_HOMOLOGATED'; END IF;
  IF m.machine_id IS NOT NULL THEN
   IF EXISTS(SELECT 1 FROM public.hr_schedules r WHERE r.employee_id=p_employee AND r.cell_id=m.cell_id AND r.shift=m.shift AND r.starts_at<v_end AND r.ends_at>v_start AND r.allocation_id IS NULL) THEN RAISE EXCEPTION 'HR_RESOURCE_ALLOCATION_PENDING'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.hr_schedules r JOIN public.hr_allocations a ON a.id=r.allocation_id AND a.employee_id=r.employee_id AND a.machine_id=m.machine_id AND a.valid_from<=r.work_date AND coalesce(a.valid_until,'infinity'::date)>=r.work_date WHERE r.employee_id=p_employee AND r.cell_id=m.cell_id AND r.shift=m.shift AND r.starts_at<v_end AND r.ends_at>v_start) THEN CONTINUE; END IF;
  END IF;
  FOR edge IN WITH schedules AS (SELECT r.* FROM public.hr_schedules r WHERE r.cell_id=m.cell_id AND r.shift=m.shift AND r.starts_at<v_end AND r.ends_at>v_start
    AND (m.machine_id IS NULL OR EXISTS(SELECT 1 FROM public.hr_allocations a WHERE a.id=r.allocation_id AND a.employee_id=r.employee_id AND a.machine_id=m.machine_id AND a.valid_from<=r.work_date AND coalesce(a.valid_until,'infinity'::date)>=r.work_date))),
   edges AS (SELECT starts_at t FROM schedules UNION SELECT ends_at FROM schedules UNION SELECT v_start
    UNION SELECT greatest(r.starts_at,v_start) FROM schedules r
    UNION SELECT (b->>'starts_at')::timestamptz FROM schedules r CROSS JOIN LATERAL jsonb_array_elements(r.break_intervals) b
    UNION SELECT (b->>'ends_at')::timestamptz FROM schedules r CROSS JOIN LATERAL jsonb_array_elements(r.break_intervals) b
    UNION SELECT a.starts_at FROM public.hr_absences a WHERE a.employee_id IN(SELECT employee_id FROM schedules)
    UNION SELECT a.ends_at FROM public.hr_absences a WHERE a.employee_id IN(SELECT employee_id FROM schedules) AND a.ends_at IS NOT NULL
    UNION SELECT (v.start_date::timestamp AT TIME ZONE p_timezone) FROM public.hr_vacation_requests v WHERE v.employee_id IN(SELECT employee_id FROM schedules) AND v.status IN('approved','in_progress','completed')
    UNION SELECT ((v.end_date+1)::timestamp AT TIME ZONE p_timezone) FROM public.hr_vacation_requests v WHERE v.employee_id IN(SELECT employee_id FROM schedules) AND v.status IN('approved','in_progress','completed'))
   SELECT t FROM edges WHERE t>=v_start AND t<v_end AND EXISTS(SELECT 1 FROM schedules r WHERE r.employee_id=p_employee AND r.starts_at<=t AND r.ends_at>t
    AND r.work_date>=m.valid_from AND r.work_date<=coalesce(m.valid_until,'infinity'::date)
    AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.break_intervals) b WHERE (b->>'starts_at')::timestamptz<=t AND (b->>'ends_at')::timestamptz>t)) ORDER BY t LOOP
   SELECT count(DISTINCT r.employee_id) INTO staff FROM public.hr_schedules r WHERE r.cell_id=m.cell_id AND r.shift=m.shift AND r.employee_id<>p_employee AND r.starts_at<=edge AND r.ends_at>edge
    AND (m.machine_id IS NULL OR EXISTS(SELECT 1 FROM public.hr_allocations a WHERE a.id=r.allocation_id AND a.employee_id=r.employee_id AND a.machine_id=m.machine_id AND a.valid_from<=r.work_date AND coalesce(a.valid_until,'infinity'::date)>=r.work_date))
    AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.break_intervals) b WHERE (b->>'starts_at')::timestamptz<=edge AND (b->>'ends_at')::timestamptz>edge)
    AND NOT EXISTS(SELECT 1 FROM public.hr_absences a WHERE a.employee_id=r.employee_id AND a.status IN('confirmed','closed') AND a.starts_at<=edge AND coalesce(a.ends_at,'infinity'::timestamptz)>edge)
    AND NOT EXISTS(SELECT 1 FROM public.hr_vacation_requests v WHERE v.employee_id=r.employee_id AND v.id<>(p_body->>'id')::uuid AND v.status IN('approved','in_progress','completed') AND (v.start_date::timestamp AT TIME ZONE p_timezone)<=edge AND ((v.end_date+1)::timestamp AT TIME ZONE p_timezone)>edge);
   IF staff<m.min_staff THEN RAISE EXCEPTION 'HR_COVERAGE_CHANGED'; END IF;
   FOREACH skill IN ARRAY m.required_skill_ids LOOP
    IF NOT EXISTS(SELECT 1 FROM public.hr_schedules r JOIN public.hr_employee_skills es ON es.employee_id=r.employee_id AND es.skill_id=skill AND es.validation_status='validated'
      AND es.valid_from<=(edge AT TIME ZONE p_timezone)::date AND coalesce(es.valid_until,'infinity'::date)>=(edge AT TIME ZONE p_timezone)::date
      WHERE r.cell_id=m.cell_id AND r.shift=m.shift AND r.employee_id<>p_employee AND r.starts_at<=edge AND r.ends_at>edge
       AND (m.machine_id IS NULL OR EXISTS(SELECT 1 FROM public.hr_allocations a WHERE a.id=r.allocation_id AND a.employee_id=r.employee_id AND a.machine_id=m.machine_id AND a.valid_from<=r.work_date AND coalesce(a.valid_until,'infinity'::date)>=r.work_date))
       AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.break_intervals) b WHERE (b->>'starts_at')::timestamptz<=edge AND (b->>'ends_at')::timestamptz>edge)
       AND NOT EXISTS(SELECT 1 FROM public.hr_absences a WHERE a.employee_id=r.employee_id AND a.status IN('confirmed','closed') AND a.starts_at<=edge AND coalesce(a.ends_at,'infinity'::timestamptz)>edge)
       AND NOT EXISTS(SELECT 1 FROM public.hr_vacation_requests v WHERE v.employee_id=r.employee_id AND v.id<>(p_body->>'id')::uuid AND v.status IN('approved','in_progress','completed') AND (v.start_date::timestamp AT TIME ZONE p_timezone)<=edge AND ((v.end_date+1)::timestamp AT TIME ZONE p_timezone)>edge)) THEN RAISE EXCEPTION 'HR_CRITICAL_SKILL_UNCOVERED'; END IF;
   END LOOP;
  END LOOP;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION private.hr_check_vacation_coverage(jsonb,uuid,text) FROM PUBLIC,anon,authenticated;

-- General individual CLT profile only. Special regimes, uncertain calendars,
-- projected rights and unreviewed rule versions remain pending RH validation.
CREATE FUNCTION private.hr_validate_vacation(p_body jsonb,p_employee uuid,p_sector uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE e public.hr_employments%ROWTYPE; p public.hr_vacation_periods%ROWTYPE; c public.hr_calendars%ROWTYPE;
 cfg public.hr_workspace_settings%ROWTYPE; employer public.hr_employers%ROWTYPE; d date; day_data jsonb;
 start_day date:=(p_body->>'start_date')::date; end_day date:=(p_body->>'end_date')::date;
 today date; duration integer; other_count integer; other_longest integer; other_abono numeric; cash numeric:=coalesce((p_body->>'abono_days')::numeric,0);
BEGIN
 SELECT * INTO cfg FROM public.hr_workspace_settings WHERE sector_id=p_sector;
 IF cfg.official_approvals_enabled IS DISTINCT FROM true OR cfg.rules_homologated IS DISTINCT FROM true OR cfg.calendar_homologated IS DISTINCT FROM true OR cfg.balances_homologated IS DISTINCT FROM true THEN RAISE EXCEPTION 'HR_OFFICIAL_APPROVAL_NOT_HOMOLOGATED'; END IF;
 SELECT * INTO e FROM public.hr_employments WHERE id=(p_body->>'employment_id')::uuid AND employee_id=p_employee;
 SELECT * INTO p FROM public.hr_vacation_periods WHERE id=(p_body->>'period_id')::uuid AND employment_id=e.id FOR UPDATE;
 SELECT * INTO employer FROM public.hr_employers WHERE id=e.employer_id;
 SELECT * INTO c FROM public.hr_calendars WHERE id=e.calendar_id;
 IF e.validation_status IS DISTINCT FROM 'validated' OR e.status<>'active' OR employer.validated IS DISTINCT FROM true OR c.validation_status IS DISTINCT FROM 'validated' OR c.timezone IS DISTINCT FROM employer.timezone OR nullif(btrim(e.collective_agreement),'') IS NULL THEN RAISE EXCEPTION 'HR_CONTRACT_OR_CALENDAR_PENDING'; END IF;
 IF upper(e.regime)<>'CLT' OR p.validation_status IS DISTINCT FROM 'validated' OR p.rules_version IS DISTINCT FROM e.rules_version OR p.entitlement_days NOT IN(0,12,18,24,30) THEN RAISE EXCEPTION 'HR_REGIME_OR_ENTITLEMENT_PENDING'; END IF;
 today:=(now() AT TIME ZONE c.timezone)::date;
 IF p_body->>'payment_date' IS NOT NULL AND (p_body->>'payment_date')::date>today THEN RAISE EXCEPTION 'HR_PAYMENT_NOT_YET_CONFIRMED'; END IF;
 IF p.acquisition_end>=today OR start_day<=p.acquisition_end OR end_day>p.concession_end THEN RAISE EXCEPTION 'HR_OUTSIDE_CONCESSION_WINDOW'; END IF;
 IF e.admission_date>start_day OR e.termination_date IS NOT NULL AND e.termination_date<end_day THEN RAISE EXCEPTION 'HR_OUTSIDE_EMPLOYMENT_WINDOW'; END IF;
 IF p_body->>'notice_date' IS NULL OR (p_body->>'notice_date')::date>start_day-30 OR (p_body->>'notice_date')::date>today THEN RAISE EXCEPTION 'HR_NOTICE_TOO_SHORT'; END IF;
 IF cash<>trunc(cash) OR cash>floor(p.entitlement_days/3) OR cash>0 AND (p_body->>'abono_request_date' IS NULL OR (p_body->>'abono_request_date')::date>p.acquisition_end-15 OR (p_body->>'abono_request_date')::date>today) THEN RAISE EXCEPTION 'HR_ABONO_INVALID'; END IF;
 FOR d IN SELECT generate_series(start_day,start_day+2,interval '1 day')::date LOOP
  SELECT x INTO day_data FROM jsonb_array_elements(c.days) x WHERE x->>'date'=d::text;
  IF day_data IS NULL OR NOT (day_data ?& ARRAY['is_workday','holiday','weekly_rest','compensatory_rest']) THEN RAISE EXCEPTION 'HR_CALENDAR_DATE_PENDING'; END IF;
  IF day_data->'holiday'='true'::jsonb OR day_data->'weekly_rest'='true'::jsonb OR day_data->'compensatory_rest'='true'::jsonb OR d=start_day AND day_data->'is_workday'<>'true'::jsonb THEN RAISE EXCEPTION 'HR_VACATION_START_RESTRICTED'; END IF;
 END LOOP;
 duration:=end_day-start_day+1;
 SELECT count(*)::integer,max(CASE WHEN r.status='cancelled' THEN (SELECT coalesce(sum(days),0)::integer FROM public.hr_vacation_ledger WHERE request_id=r.id AND movement='consume') ELSE r.end_date-r.start_date+1 END),coalesce(sum(r.abono_days),0)
  INTO other_count,other_longest,other_abono FROM public.hr_vacation_requests r WHERE r.period_id=p.id AND r.id<>(p_body->>'id')::uuid
   AND (r.status IN('approved','in_progress','completed') OR EXISTS(SELECT 1 FROM public.hr_vacation_ledger WHERE request_id=r.id AND movement='consume'));
 IF cash+other_abono>floor(p.entitlement_days/3) THEN RAISE EXCEPTION 'HR_ABONO_INVALID'; END IF;
 IF other_count>=3 OR (other_count>0 OR duration<p.entitlement_days-cash-other_abono) AND (p_body->>'consent_split')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'HR_SPLIT_CONSENT_REQUIRED'; END IF;
 IF NOT (other_count=0 AND duration=p.entitlement_days-cash) AND (duration<5 OR greatest(duration,coalesce(other_longest,0))<14) THEN RAISE EXCEPTION 'HR_INVALID_SPLIT'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_vacation_requests r WHERE r.employee_id=p_employee AND r.id<>(p_body->>'id')::uuid AND r.status IN('approved','in_progress','completed') AND daterange(r.start_date,r.end_date+1,'[)')&&daterange(start_day,end_day+1,'[)')) THEN RAISE EXCEPTION 'HR_VACATION_OVERLAP'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_absences a WHERE a.employee_id=p_employee AND a.status IN('confirmed','closed') AND tstzrange(a.starts_at,coalesce(a.ends_at,'infinity'::timestamptz),'[)')&&tstzrange(start_day::timestamp AT TIME ZONE c.timezone,(end_day+1)::timestamp AT TIME ZONE c.timezone,'[)')) THEN RAISE EXCEPTION 'HR_VACATION_ABSENCE_OVERLAP'; END IF;
 PERFORM private.hr_check_vacation_coverage(p_body,p_employee,c.timezone);
 RETURN jsonb_build_object('legal_validation',jsonb_build_object('profile','CLT individual','rule_version',p.rules_version,'checked_at',now(),'calendar_id',c.id),
  'decision_versions',jsonb_build_object('employment',e.revision,'period',p.revision,'calendar',c.revision,'workspace',cfg.revision),
  'financial_status',CASE WHEN p_body->>'payment_date' IS NULL THEN CASE WHEN today>=start_day-2 THEN 'late' ELSE 'pending' END WHEN (p_body->>'payment_date')::date>start_day-2 THEN 'late' ELSE 'paid' END,
  'projected',false);
END $$;
REVOKE ALL ON FUNCTION private.hr_validate_vacation(jsonb,uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.hr_reconcile_vacation_ledger(p_before jsonb,p_after jsonb,p_request uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_variable
DECLARE id uuid:=(p_after->>'id')::uuid; p uuid:=(p_after->>'period_id')::uuid; s uuid:=(p_after->>'sector_id')::uuid;
 reserve numeric; consumed numeric; cash numeric; wanted_reserve numeric; wanted_consumed numeric; wanted_cash numeric; elapsed integer; duration integer; today date;
BEGIN
 SELECT (now() AT TIME ZONE coalesce(e.timezone,'America/Sao_Paulo'))::date INTO today FROM public.hr_employments m LEFT JOIN public.hr_employers e ON e.id=m.employer_id WHERE m.id=(p_after->>'employment_id')::uuid;
 SELECT coalesce(sum(CASE WHEN movement='reserve' THEN days WHEN movement IN('release','consume') THEN -days ELSE 0 END),0),coalesce(sum(days) FILTER(WHERE movement='consume'),0),coalesce(sum(days) FILTER(WHERE movement='abono'),0)
  INTO reserve,consumed,cash FROM public.hr_vacation_ledger l WHERE l.request_id=id;
 elapsed:=CASE WHEN p_before->>'status' IN('approved','in_progress','completed') THEN greatest(0,least(today,(p_before->>'end_date')::date)-(p_before->>'start_date')::date+1) ELSE 0 END;
 wanted_consumed:=greatest(consumed,elapsed);
 duration:=(p_after->>'end_date')::date-(p_after->>'start_date')::date+1;
 IF p_after->>'status'='completed' THEN wanted_consumed:=greatest(wanted_consumed,duration); END IF;
 IF p_after->>'status' IN('approved','in_progress','completed') AND duration<wanted_consumed THEN RAISE EXCEPTION 'HR_CANNOT_RETURN_CONSUMED_DAYS'; END IF;
 wanted_reserve:=CASE WHEN p_after->>'status' IN('approved','in_progress','completed') THEN duration-wanted_consumed ELSE 0 END;
 wanted_cash:=CASE WHEN p_before->>'payment_date' IS NOT NULL THEN greatest(cash,coalesce((p_before->>'abono_days')::numeric,0)) ELSE 0 END;
 IF p_after->>'status' IN('approved','in_progress','completed') THEN wanted_cash:=greatest(wanted_cash,coalesce((p_after->>'abono_days')::numeric,0)); END IF;
 IF p IS NULL THEN IF reserve<>0 OR consumed<>0 OR cash<>0 THEN RAISE EXCEPTION 'HR_PERIOD_MISMATCH'; END IF; RETURN; END IF;
 IF wanted_consumed>consumed THEN INSERT INTO public.hr_vacation_ledger(sector_id,period_id,request_id,operation_key,movement,days,created_by) VALUES(s,p,id,p_request::text||'/consume','consume',wanted_consumed-consumed,auth.uid()); reserve:=reserve-(wanted_consumed-consumed); END IF;
 IF wanted_reserve<>reserve THEN INSERT INTO public.hr_vacation_ledger(sector_id,period_id,request_id,operation_key,movement,days,created_by) VALUES(s,p,id,p_request::text||'/reserve',CASE WHEN wanted_reserve>reserve THEN 'reserve' ELSE 'release' END,abs(wanted_reserve-reserve),auth.uid()); END IF;
 IF wanted_cash<>cash THEN INSERT INTO public.hr_vacation_ledger(sector_id,period_id,request_id,operation_key,movement,days,created_by) VALUES(s,p,id,p_request::text||'/abono','abono',wanted_cash-cash,auth.uid()); END IF;
 IF (SELECT coalesce(sum(CASE WHEN movement IN('credit','adjustment') THEN days WHEN movement IN('reserve','abono') THEN -days WHEN movement='release' THEN days ELSE 0 END),0) FROM public.hr_vacation_ledger WHERE period_id=p)<0 THEN RAISE EXCEPTION 'HR_BALANCE_CHANGED' USING ERRCODE='40001'; END IF;
END $$;
REVOKE ALL ON FUNCTION private.hr_reconcile_vacation_ledger(jsonb,jsonb,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.hr_command(p_request_id uuid,p_entity text,p_operation text,p_payload jsonb,p_expected_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_variable
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb; spec jsonb; t text; allowed text[];
 body jsonb; old_body jsonb; result jsonb; payload_hash text; receipt record; id uuid; employee uuid; employment public.hr_employments%ROWTYPE;
parent record; cfg record; columns_sql text; n integer; row_revision integer; key text; calendar_day jsonb; total_break numeric; interval_row jsonb; employer_timezone text; has_receipt boolean:=false; receipt_body jsonb;
BEGIN
 perms:=private.hr_permissions(s);
 IF p_request_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR length(p_payload::text)>(CASE WHEN p_entity='import_batch' AND p_operation='apply' THEN 524288 ELSE 131072 END) THEN RAISE EXCEPTION 'HR_INVALID_COMMAND'; END IF;
 IF p_entity='import_batch' AND p_operation='apply' THEN RETURN private.hr_import_apply(p_request_id,p_payload); END IF;
 IF p_entity='employee_sector' AND p_operation='save' THEN RETURN private.hr_link_employee_sector(p_request_id,p_payload,p_expected_revision); END IF;
 IF p_operation NOT IN('save','transition','cancel','close','archive') THEN RAISE EXCEPTION 'HR_INVALID_OPERATION'; END IF;
 IF p_operation='transition' AND p_entity<>'vacation' OR p_operation='cancel' AND p_entity NOT IN('vacation','absence') OR p_operation='close' AND p_entity<>'absence' OR p_operation='archive' AND p_entity<>'scenario' THEN RAISE EXCEPTION 'HR_INVALID_OPERATION'; END IF;
 payload_hash:=encode(sha256(convert_to(jsonb_build_array(s,p_entity,p_operation,p_payload,p_expected_revision)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor::text||'/'||p_request_id::text,0));
 SELECT * INTO receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN
  IF receipt.payload_hash<>payload_hash OR receipt.sector_id<>s THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT' USING ERRCODE='40001'; END IF;
  has_receipt:=true;
 END IF;
 perms:=private.hr_permissions(s); -- Recheck revocation after request-key wait.
 spec:=CASE p_entity
  WHEN 'employee' THEN jsonb_build_object('table','hr_employees','permission','manage_hr_records','fields','id,name,corporate_id,employer_id,operator_id,profile_id,active,source,source_key','defaults',jsonb_build_object('active',true,'source','manual'))
  WHEN 'employer' THEN jsonb_build_object('table','hr_employers','permission','manage_hr_records','fields','id,name,establishment_name,corporate_registration,timezone,calendar_id,collective_agreement,validated','defaults',jsonb_build_object('timezone','America/Sao_Paulo','validated',false))
  WHEN 'calendar' THEN jsonb_build_object('table','hr_calendars','permission','manage_hr_records','fields','id,name,timezone,days,validation_status,source','defaults',jsonb_build_object('timezone','America/Sao_Paulo','days','[]'::jsonb,'validation_status','pending'))
  WHEN 'employment' THEN jsonb_build_object('table','hr_employments','permission','manage_hr_records','fields','id,employee_id,employer_id,admission_date,termination_date,status,regime,calendar_id,collective_agreement,rules_version,source,validation_status','defaults',jsonb_build_object('status','pending','regime','pending','source','manual','validation_status','pending'))
  WHEN 'allocation' THEN jsonb_build_object('table','hr_allocations','permission','manage_schedules','fields','id,employee_id,employment_id,cell_id,cell_name,shift,machine_id,valid_from,valid_until,allocation_fraction','defaults',jsonb_build_object('allocation_fraction',1))
  WHEN 'schedule' THEN jsonb_build_object('table','hr_schedules','permission','manage_schedules','fields','id,employee_id,employment_id,allocation_id,cell_id,cell_name,shift,work_date,starts_at,ends_at,break_minutes,break_intervals,source','defaults',jsonb_build_object('break_minutes',0,'break_intervals','[]'::jsonb,'source','declared'))
  WHEN 'skill' THEN jsonb_build_object('table','hr_skills','permission','manage_schedules','fields','id,name,critical','defaults',jsonb_build_object('critical',false))
  WHEN 'employee_skill' THEN jsonb_build_object('table','hr_employee_skills','permission','manage_schedules','fields','id,employee_id,skill_id,valid_from,valid_until,validated_by,validation_status,source','defaults',jsonb_build_object('validation_status','pending'))
  WHEN 'vacation_period' THEN jsonb_build_object('table','hr_vacation_periods','permission','manage_hr_records','fields','id,employment_id,employee_id,acquisition_start,acquisition_end,concession_end,entitlement_days,validation_status,source,rules_version','defaults',jsonb_build_object('validation_status','pending'))
 WHEN 'vacation' THEN jsonb_build_object('table','hr_vacation_requests','permission','manage_hr_records','fields','id,employee_id,employment_id,period_id,start_date,end_date,status,abono_days,abono_request_date,consent_split,notice_date,payment_date,expected_return_at,actual_return_at,source,projected,historical_status,historical_fact,compliance_status','defaults',jsonb_build_object('status','draft','abono_days',0,'consent_split',false,'source','manual','projected',true,'financial_status','pending','legal_validation','{}'::jsonb,'decision_versions','{}'::jsonb,'historical_fact',false,'compliance_status','pending'))
  WHEN 'absence' THEN jsonb_build_object('table','hr_absences','permission','manage_schedules','fields','id,employee_id,employment_id,allocation_id,cell_id,cell_name,starts_at,ends_at,type,status,expected_return_at,actual_return_at,source','defaults',jsonb_build_object('status','confirmed','source','declared'))
 WHEN 'capacity_model' THEN jsonb_build_object('table','hr_capacity_models','permission','manage_schedules','fields','id,cell_id,cell_name,shift,machine_id,product_family,metric_unit,model_type,rate_per_labor_hour,nominal_capacity,resource_capacity,material_capacity,blocking_coverage,min_staff,required_skill_ids,team_curve,calibration_source,calibration_sample,calibration_date,valid_from,valid_until,validation_status','defaults',jsonb_build_object('min_staff',1,'required_skill_ids','[]'::jsonb,'team_curve','[]'::jsonb,'validation_status','pending','blocking_coverage',false))
  WHEN 'scenario' THEN jsonb_build_object('table','hr_capacity_scenarios','permission','manage_schedules','fields','id,name,assumptions,results,input_versions,justification,status','defaults',jsonb_build_object('assumptions','{}'::jsonb,'results','{}'::jsonb,'input_versions','{}'::jsonb,'status','draft'))
 WHEN 'import_batch' THEN jsonb_build_object('table','hr_import_batches','permission','manage_hr_records','fields','id,file_hash,source,importer_version,mapping','defaults',jsonb_build_object('mapping','{}'::jsonb,'imported_count',0,'pending_count',0,'rejected_count',0,'status','preview'))
 WHEN 'config' THEN jsonb_build_object('table','hr_workspace_settings','permission','manage_configuration','fields','id,pilot_enabled,official_approvals_enabled,rules_homologated,calendar_homologated,balances_homologated','defaults',jsonb_build_object('pilot_enabled',true,'official_approvals_enabled',false,'rules_homologated',false,'calendar_homologated',false,'balances_homologated',false))
  ELSE NULL END;
 IF spec IS NULL THEN RAISE EXCEPTION 'HR_INVALID_ENTITY'; END IF;
 IF NOT coalesce((perms->>(spec->>'permission'))::boolean,false)
  AND NOT (p_entity IN('allocation','schedule','skill','employee_skill','absence','capacity_model','scenario') AND (perms->>'manage_hr_records')::boolean) THEN
  RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501';
 END IF;
 IF p_entity<>'config' AND EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 allowed:=string_to_array(spec->>'fields',',');
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) x WHERE NOT x=ANY(allowed)) THEN RAISE EXCEPTION 'HR_FORBIDDEN_FIELD'; END IF;
 IF has_receipt THEN
  -- Replay is idempotent only while the actor still has its current purpose and
  -- resource scope. A stored receipt must never restore revoked RH access.
  receipt_body:=receipt.result->'record';
  employee:=CASE WHEN p_entity='employee' THEN (receipt_body->>'id')::uuid ELSE (receipt_body->>'employee_id')::uuid END;
  IF employee IS NOT NULL AND NOT private.hr_employee_in_sector(employee,s) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
  IF receipt_body->>'sector_id'<>s::text AND NOT (p_entity IN('employee','employment','vacation_period') AND private.hr_employee_in_sector(employee,s)) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
  IF receipt_body->>'cell_id' IS NOT NULL AND NOT private.hr_cell_visible(s,(receipt_body->>'cell_id')::uuid) THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
  IF employee IS NOT NULL AND NOT (perms->>'manage_hr_records')::boolean AND p_entity IN('allocation','schedule','employee_skill','absence') AND NOT private.hr_operational_person_visible(employee,s,receipt_body) THEN RAISE EXCEPTION 'HR_PERSON_OUTSIDE_CELL_SCOPE' USING ERRCODE='42501'; END IF;
  IF p_entity='vacation' AND (receipt_body->>'status' IN('approved','in_progress','completed') OR coalesce(receipt_body->'legal_validation','{}'::jsonb)<>'{}'::jsonb) AND NOT (perms->>'approve_vacations')::boolean THEN RAISE EXCEPTION 'HR_APPROVAL_PERMISSION_REQUIRED' USING ERRCODE='42501'; END IF;
  RETURN receipt.result;
 END IF;
 t:=spec->>'table'; id:=coalesce(nullif(p_payload->>'id','')::uuid,gen_random_uuid());
 IF p_entity='config' THEN id:=s; END IF;
 EXECUTE format('SELECT to_jsonb(r) FROM public.%I r WHERE %I=$1',t,CASE WHEN p_entity='config' THEN 'sector_id' ELSE 'id' END) INTO old_body USING id;
 IF old_body IS NOT NULL AND old_body->>'sector_id'<>s::text AND NOT (p_entity IN('employee','employment','vacation_period') AND private.hr_employee_in_sector(coalesce((old_body->>'employee_id')::uuid,id),s)) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 employee:=coalesce(nullif(p_payload->>'employee_id','')::uuid,nullif(old_body->>'employee_id','')::uuid,CASE WHEN p_entity='employee' THEN id END);
 IF employee IS NULL AND p_payload->>'employment_id' IS NOT NULL THEN SELECT r.employee_id INTO employee FROM public.hr_employments r WHERE r.id=(p_payload->>'employment_id')::uuid; END IF;
 IF p_entity NOT IN('employee','config') AND employee IS NOT NULL AND NOT private.hr_employee_in_sector(employee,s) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 -- Lock the same person across every sector before sector revision/coverage locks.
 IF employee IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('hr/person/'||employee::text,0)); END IF;
 FOR key IN SELECT DISTINCT sector_id::text FROM (SELECT sector_id FROM public.hr_employee_sectors WHERE employee_id=employee UNION SELECT s) affected ORDER BY 1 LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||key,0));
 END LOOP;
 -- Re-read after waiting: versions must be checked against canonical current data.
 EXECUTE format('SELECT to_jsonb(r) FROM public.%I r WHERE %I=$1 FOR UPDATE',t,CASE WHEN p_entity='config' THEN 'sector_id' ELSE 'id' END) INTO old_body USING id;
 perms:=private.hr_permissions(s); -- Person/workspace wait is another auth boundary.
 IF NOT coalesce((perms->>(spec->>'permission'))::boolean,false) AND NOT (p_entity IN('allocation','schedule','skill','employee_skill','absence','capacity_model','scenario') AND (perms->>'manage_hr_records')::boolean) THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF p_entity<>'config' AND EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 IF old_body IS NULL THEN
  IF coalesce(p_expected_revision,0)<>0 OR p_operation<>'save' THEN RAISE EXCEPTION 'HR_STALE_REVISION' USING ERRCODE='40001'; END IF;
  body:=coalesce(spec->'defaults','{}')||jsonb_build_object('id',id,'sector_id',s,'revision',1,'created_at',now(),'updated_at',now(),'created_by',actor)||p_payload;
 ELSE
  IF p_expected_revision IS NULL OR p_expected_revision<>(old_body->>'revision')::integer THEN RAISE EXCEPTION 'HR_STALE_REVISION' USING ERRCODE='40001'; END IF;
  IF p_entity='vacation' AND (old_body->>'status' IN('approved','in_progress','completed') OR coalesce(old_body->'legal_validation','{}'::jsonb)<>'{}'::jsonb) AND NOT (perms->>'approve_vacations')::boolean THEN RAISE EXCEPTION 'HR_APPROVAL_PERMISSION_REQUIRED' USING ERRCODE='42501'; END IF;
  body:=old_body||p_payload||jsonb_build_object('revision',(old_body->>'revision')::integer+1,'updated_at',now());
  IF EXISTS(SELECT 1 FROM unnest(ARRAY['employee_id','employment_id','period_id','operator_id','profile_id','employer_id']) x WHERE old_body->>x IS NOT NULL AND body->>x IS DISTINCT FROM old_body->>x) THEN RAISE EXCEPTION 'HR_IDENTITY_LOCKED'; END IF;
 END IF;
 body:=body||jsonb_build_object('id',id,'sector_id',coalesce(old_body->'sector_id',to_jsonb(s)));
 FOREACH key IN ARRAY ARRAY['corporate_id','employer_id','operator_id','profile_id','calendar_id','machine_id','allocation_id','period_id','notice_date','payment_date','abono_request_date','valid_until','ends_at','termination_date','admission_date','collective_agreement','rules_version'] LOOP
  IF body->>key='' THEN body:=body||jsonb_build_object(key,NULL); END IF;
 END LOOP;
 IF employee IS NOT NULL AND p_entity<>'employee' THEN body:=body||jsonb_build_object('employee_id',employee); END IF;
 IF body->>'shift' IN('1','2','3') THEN body:=body||jsonb_build_object('shift',(body->>'shift')||'º Turno'); END IF;
 IF p_entity='vacation' AND body->>'status'='under_review' THEN body:=body||jsonb_build_object('status','in_review'); END IF;
 IF p_entity='absence' AND body->>'status'='open' THEN body:=body||jsonb_build_object('status','confirmed'); END IF;
 IF p_entity='schedule' AND body ? 'break_intervals' THEN
  body:=body||jsonb_build_object('break_intervals',(SELECT coalesce(jsonb_agg(CASE WHEN b ? 'start' AND b ? 'end' THEN jsonb_build_object('starts_at',b->'start','ends_at',b->'end') ELSE b END),'[]'::jsonb) FROM jsonb_array_elements(body->'break_intervals') b));
 END IF;
 IF p_operation='cancel' THEN body:=body||jsonb_build_object('status','cancelled'); END IF;
 IF p_operation='archive' THEN body:=body||jsonb_build_object('status','archived'); END IF;
 IF p_operation='close' AND p_entity='absence' THEN body:=body||jsonb_build_object('status','closed'); END IF;
 IF body ? 'employee_id' AND old_body IS NULL AND (body->>'employee_id')::uuid<>employee THEN RAISE EXCEPTION 'HR_IDENTITY_LOCKED'; END IF;
 IF p_entity='config' THEN
  IF coalesce((body->>'official_approvals_enabled')::boolean,false) AND NOT ((perms->>'manage_hr_records')::boolean AND (perms->>'approve_vacations')::boolean AND coalesce((body->>'rules_homologated')::boolean,false) AND coalesce((body->>'calendar_homologated')::boolean,false) AND coalesce((body->>'balances_homologated')::boolean,false)) THEN RAISE EXCEPTION 'HR_OFFICIAL_APPROVAL_NOT_HOMOLOGATED'; END IF;
  IF NOT (perms->>'manage_hr_records')::boolean AND EXISTS(SELECT 1 FROM unnest(ARRAY['rules_homologated','calendar_homologated','balances_homologated']) x WHERE body->x='true'::jsonb AND old_body->x IS DISTINCT FROM body->x) THEN RAISE EXCEPTION 'HR_HOMOLOGATION_REQUIRES_RH'; END IF;
  body:=body-'id'||jsonb_build_object('updated_by',actor);
 END IF;
 IF p_entity='employee' THEN
  IF body->>'operator_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.sector_operators WHERE sector_id=s AND operator_id=(body->>'operator_id')::uuid) THEN RAISE EXCEPTION 'HR_OPERATOR_OUTSIDE_SECTOR'; END IF;
  IF body->>'profile_id' IS NOT NULL AND (body->>'profile_id')::uuid<>actor AND NOT EXISTS(SELECT 1 FROM public.sector_profiles WHERE sector_id=s AND profile_id=(body->>'profile_id')::uuid) THEN RAISE EXCEPTION 'HR_PROFILE_OUTSIDE_SECTOR'; END IF;
 END IF;
 IF body->>'timezone' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=body->>'timezone') THEN RAISE EXCEPTION 'HR_INVALID_TIMEZONE'; END IF;
 IF body->>'employer_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.hr_employers r WHERE r.id=(body->>'employer_id')::uuid AND r.sector_id=s) THEN RAISE EXCEPTION 'HR_EMPLOYER_OUTSIDE_SECTOR'; END IF;
 IF body->>'calendar_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.hr_calendars r WHERE r.id=(body->>'calendar_id')::uuid AND r.sector_id=s) THEN RAISE EXCEPTION 'HR_CALENDAR_OUTSIDE_SECTOR'; END IF;
 IF body->>'employment_id' IS NOT NULL THEN
  SELECT r.* INTO employment FROM public.hr_employments r WHERE r.id=(body->>'employment_id')::uuid AND r.employee_id=employee;
  IF NOT FOUND OR NOT private.hr_employee_in_sector(employment.employee_id,s) THEN RAISE EXCEPTION 'HR_EMPLOYMENT_MISMATCH'; END IF;
  SELECT coalesce(e.timezone,'America/Sao_Paulo') INTO employer_timezone FROM public.hr_employers e WHERE e.id=employment.employer_id;
  employer_timezone:=coalesce(employer_timezone,'America/Sao_Paulo');
  IF p_entity IN('schedule','absence','vacation','allocation') AND employment.admission_date IS NOT NULL AND coalesce(nullif(body->>'work_date','')::date,nullif(body->>'start_date','')::date,(nullif(body->>'starts_at','')::timestamptz AT TIME ZONE employer_timezone)::date,nullif(body->>'valid_from','')::date)<employment.admission_date THEN RAISE EXCEPTION 'HR_OUTSIDE_EMPLOYMENT_WINDOW'; END IF;
  IF p_entity IN('schedule','absence','vacation','allocation') AND employment.termination_date IS NOT NULL AND coalesce(nullif(body->>'end_date','')::date,(nullif(body->>'ends_at','')::timestamptz AT TIME ZONE employer_timezone)::date,nullif(body->>'valid_until','')::date,'infinity'::date)>employment.termination_date THEN RAISE EXCEPTION 'HR_OUTSIDE_EMPLOYMENT_WINDOW'; END IF;
 END IF;
 IF employee IS NOT NULL AND NOT (perms->>'manage_hr_records')::boolean AND p_entity IN('allocation','schedule','employee_skill','absence') AND NOT private.hr_operational_person_visible(employee,s,body) THEN RAISE EXCEPTION 'HR_PERSON_OUTSIDE_CELL_SCOPE' USING ERRCODE='42501'; END IF;
 IF body->>'cell_id' IS NOT NULL THEN
  SELECT c.id,c.name INTO parent FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE c.id=(body->>'cell_id')::uuid AND sc.sector_id=s;
  IF NOT FOUND OR NOT private.hr_cell_visible(s,parent.id) THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
  IF body->>'cell_name' IS NOT NULL AND body->>'cell_name'<>parent.name THEN RAISE EXCEPTION 'HR_CELL_IDENTITY_MISMATCH'; END IF;
  body:=body||jsonb_build_object('cell_name',parent.name);
 END IF;
 IF body->>'machine_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.production_machines m WHERE m.id=(body->>'machine_id')::uuid AND m.cell_name=body->>'cell_name' AND private.ws_matches_in_sector(s,'production_machines',to_jsonb(m))) THEN RAISE EXCEPTION 'HR_MACHINE_OUTSIDE_SCOPE'; END IF;
 IF body->>'allocation_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.hr_allocations a WHERE a.id=(body->>'allocation_id')::uuid AND a.employee_id=employee AND a.employment_id=employment.id AND a.sector_id=s AND (body->>'cell_id' IS NULL OR a.cell_id=(body->>'cell_id')::uuid)
  AND a.valid_from<=coalesce((body->>'work_date')::date,((body->>'starts_at')::timestamptz AT TIME ZONE coalesce((SELECT e.timezone FROM public.hr_employers e WHERE e.id=employment.employer_id),'America/Sao_Paulo'))::date)
  AND coalesce(a.valid_until,'infinity'::date)>=coalesce((body->>'work_date')::date,((body->>'starts_at')::timestamptz AT TIME ZONE coalesce((SELECT e.timezone FROM public.hr_employers e WHERE e.id=employment.employer_id),'America/Sao_Paulo'))::date)) THEN RAISE EXCEPTION 'HR_ALLOCATION_MISMATCH'; END IF;
 IF p_entity='calendar' THEN
  IF jsonb_typeof(body->'days')<>'array' OR jsonb_array_length(body->'days')>3660 THEN RAISE EXCEPTION 'HR_INVALID_CALENDAR'; END IF;
  FOR calendar_day IN SELECT * FROM jsonb_array_elements(body->'days') LOOP
   IF calendar_day->>'date' IS NULL OR EXISTS(SELECT 1 FROM jsonb_object_keys(calendar_day) x WHERE x NOT IN('date','is_workday','holiday','weekly_rest','compensatory_rest','label')) THEN RAISE EXCEPTION 'HR_INVALID_CALENDAR'; END IF;
   PERFORM (calendar_day->>'date')::date;
   IF EXISTS(SELECT 1 FROM unnest(ARRAY['is_workday','holiday','weekly_rest','compensatory_rest']) x WHERE calendar_day ? x AND jsonb_typeof(calendar_day->x)<>'boolean') THEN RAISE EXCEPTION 'HR_INVALID_CALENDAR'; END IF;
  END LOOP;
  IF (SELECT count(*)<>count(DISTINCT x->>'date') FROM jsonb_array_elements(body->'days') x) THEN RAISE EXCEPTION 'HR_DUPLICATE_CALENDAR_DATE'; END IF;
 END IF;
 IF p_entity='schedule' THEN
  IF ((body->>'starts_at')::timestamptz AT TIME ZONE employer_timezone)::date<>(body->>'work_date')::date THEN RAISE EXCEPTION 'HR_SCHEDULE_CIVIL_DATE_MISMATCH'; END IF;
  IF EXISTS(SELECT 1 FROM public.hr_schedules r WHERE r.employee_id=employee AND r.id<>id AND tstzrange(r.starts_at,r.ends_at,'[)')&&tstzrange((body->>'starts_at')::timestamptz,(body->>'ends_at')::timestamptz,'[)')) THEN RAISE EXCEPTION 'HR_PERSON_DOUBLE_BOOKED'; END IF;
  IF coalesce((body->>'break_minutes')::integer,0)>0 AND jsonb_array_length(body->'break_intervals')=0 THEN RAISE EXCEPTION 'HR_BREAK_INTERVALS_REQUIRED'; END IF;
  total_break:=0;
  FOR interval_row IN SELECT * FROM jsonb_array_elements(body->'break_intervals') LOOP
   IF interval_row->>'starts_at' IS NULL OR interval_row->>'ends_at' IS NULL OR (interval_row->>'starts_at')::timestamptz<(body->>'starts_at')::timestamptz OR (interval_row->>'ends_at')::timestamptz>(body->>'ends_at')::timestamptz OR (interval_row->>'ends_at')::timestamptz<=(interval_row->>'starts_at')::timestamptz THEN RAISE EXCEPTION 'HR_INVALID_BREAK_INTERVAL'; END IF;
   total_break:=total_break+extract(epoch FROM (interval_row->>'ends_at')::timestamptz-(interval_row->>'starts_at')::timestamptz)/60;
  END LOOP;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(body->'break_intervals') WITH ORDINALITY a(x,n) JOIN jsonb_array_elements(body->'break_intervals') WITH ORDINALITY b(x,n) ON a.n<b.n WHERE tstzrange((a.x->>'starts_at')::timestamptz,(a.x->>'ends_at')::timestamptz,'[)')&&tstzrange((b.x->>'starts_at')::timestamptz,(b.x->>'ends_at')::timestamptz,'[)')) OR total_break<>coalesce((body->>'break_minutes')::numeric,0) THEN RAISE EXCEPTION 'HR_BREAK_DURATION_MISMATCH'; END IF;
 END IF;
 IF p_entity='allocation' THEN
  IF EXISTS(WITH windows AS (
    SELECT r.valid_from,r.valid_until,r.allocation_fraction FROM public.hr_allocations r WHERE r.employee_id=employee AND r.id<>id AND r.shift=body->>'shift'
    UNION ALL SELECT (body->>'valid_from')::date,nullif(body->>'valid_until','')::date,(body->>'allocation_fraction')::numeric
   ), edges AS (SELECT valid_from d FROM windows UNION SELECT valid_until+1 FROM windows WHERE valid_until IS NOT NULL)
   SELECT 1 FROM edges e WHERE e.d>=(body->>'valid_from')::date AND e.d<=coalesce(nullif(body->>'valid_until','')::date,'infinity'::date)
    AND (SELECT sum(allocation_fraction) FROM windows w WHERE w.valid_from<=e.d AND coalesce(w.valid_until,'infinity'::date)>=e.d)>1) THEN RAISE EXCEPTION 'HR_PERSON_OVERALLOCATED'; END IF;
 END IF;
 IF p_entity='employee_skill' THEN
  IF NOT EXISTS(SELECT 1 FROM public.hr_skills r WHERE r.id=(body->>'skill_id')::uuid AND r.sector_id=s) THEN RAISE EXCEPTION 'HR_SKILL_OUTSIDE_SECTOR'; END IF;
  IF body->>'validation_status'='validated' THEN body:=body||jsonb_build_object('validated_by',actor); END IF;
 END IF;
 IF p_entity='capacity_model' THEN
  IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(body->'required_skill_ids') x WHERE NOT EXISTS(SELECT 1 FROM public.hr_skills r WHERE r.id=x::uuid AND r.sector_id=s)) THEN RAISE EXCEPTION 'HR_SKILL_OUTSIDE_SECTOR'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(body->'team_curve') x WHERE jsonb_typeof(x->'staff')<>'number' OR jsonb_typeof(x->'capacity')<>'number' OR (x->>'staff')::integer<0 OR (x->>'capacity')::numeric<0 OR EXISTS(SELECT 1 FROM jsonb_object_keys(x) k WHERE k NOT IN('staff','capacity'))) THEN RAISE EXCEPTION 'HR_INVALID_TEAM_CURVE'; END IF;
 END IF;
 IF p_entity='absence' THEN
  IF body->>'actual_return_at' IS NOT NULL AND (body->>'actual_return_at')::timestamptz>now() THEN RAISE EXCEPTION 'HR_RETURN_NOT_YET_CONFIRMED'; END IF;
  IF body->>'type'='afastamento' AND NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_RESTRICTED_ABSENCE_TYPE' USING ERRCODE='42501'; END IF;
  IF body->>'status' NOT IN('draft','cancelled') AND EXISTS(SELECT 1 FROM public.hr_absences r WHERE r.employee_id=employee AND r.id<>id AND r.status IN('confirmed','closed') AND tstzrange(r.starts_at,coalesce(r.ends_at,'infinity'::timestamptz),'[)')&&tstzrange((body->>'starts_at')::timestamptz,coalesce(nullif(body->>'ends_at','')::timestamptz,'infinity'::timestamptz),'[)')) THEN RAISE EXCEPTION 'HR_DUPLICATE_ABSENCE'; END IF;
 END IF;
 IF p_entity='vacation' THEN
  IF body->>'period_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.hr_vacation_periods r WHERE r.id=(body->>'period_id')::uuid AND r.employment_id=employment.id AND r.employee_id=employee) THEN RAISE EXCEPTION 'HR_PERIOD_MISMATCH'; END IF;
  IF body->>'status' IN('approved','in_progress','completed') THEN
   IF NOT (perms->>'approve_vacations')::boolean THEN RAISE EXCEPTION 'HR_APPROVAL_PERMISSION_REQUIRED' USING ERRCODE='42501'; END IF;
   body:=body||private.hr_validate_vacation(body,employee,s);
   IF old_body->>'status' NOT IN('approved','in_progress','completed') AND (body->>'start_date')::date<(now() AT TIME ZONE employer_timezone)::date THEN RAISE EXCEPTION 'HR_HISTORICAL_REVIEW_REQUIRED'; END IF;
   IF old_body->>'status' IN('approved','in_progress') AND (old_body->>'start_date')::date<=(now() AT TIME ZONE employer_timezone)::date AND body->>'start_date' IS DISTINCT FROM old_body->>'start_date' THEN RAISE EXCEPTION 'HR_CANNOT_RETURN_CONSUMED_DAYS'; END IF;
   IF body->>'status'='completed' AND ((body->>'end_date')::date>=(now() AT TIME ZONE employer_timezone)::date OR body->>'actual_return_at' IS NULL OR (body->>'actual_return_at')::timestamptz>now() OR ((body->>'actual_return_at')::timestamptz AT TIME ZONE employer_timezone)::date<=(body->>'end_date')::date) THEN RAISE EXCEPTION 'HR_RETURN_CONFIRMATION_REQUIRED'; END IF;
  END IF;
  IF old_body IS NULL AND body->>'status'<>'draft' THEN RAISE EXCEPTION 'HR_INVALID_VACATION_TRANSITION'; END IF;
  IF old_body IS NOT NULL AND body->>'status' IS DISTINCT FROM old_body->>'status' AND NOT (
   (old_body->>'status'='draft' AND body->>'status' IN('requested','cancelled')) OR
   (old_body->>'status'='requested' AND body->>'status' IN('in_review','approved','rejected','cancelled')) OR
   (old_body->>'status'='in_review' AND body->>'status' IN('approved','rejected','cancelled')) OR
   (old_body->>'status'='approved' AND body->>'status' IN('in_progress','completed','cancelled')) OR
   (old_body->>'status'='in_progress' AND body->>'status' IN('completed','cancelled'))) THEN RAISE EXCEPTION 'HR_INVALID_VACATION_TRANSITION'; END IF;
  IF old_body->>'status' IN('cancelled','rejected') AND body IS DISTINCT FROM old_body THEN RAISE EXCEPTION 'HR_TERMINAL_REQUEST'; END IF;
  IF old_body->>'payment_date' IS NOT NULL AND (body->>'abono_days')::numeric<(old_body->>'abono_days')::numeric THEN RAISE EXCEPTION 'HR_PAID_ABONO_LOCKED'; END IF;
 END IF;
 IF p_entity='scenario' THEN
  IF body->'input_versions'->>'workspace_revision' IS NOT NULL AND (body->'input_versions'->>'workspace_revision')::integer<>(SELECT revision FROM public.hr_workspace_settings WHERE sector_id=s) THEN RAISE EXCEPTION 'HR_SCENARIO_INPUT_CHANGED' USING ERRCODE='40001'; END IF;
 END IF;
 IF old_body IS NULL THEN
  EXECUTE format('INSERT INTO public.%I SELECT * FROM jsonb_populate_record(NULL::public.%I,$1) RETURNING to_jsonb(%I)',t,t,t) INTO result USING body;
 ELSE
  SELECT string_agg(format('%I',attname),',' ORDER BY attnum) INTO columns_sql FROM pg_attribute WHERE attrelid=format('public.%I',t)::regclass AND attnum>0 AND NOT attisdropped;
  EXECUTE format('UPDATE public.%I r SET (%s)=(SELECT %s FROM jsonb_populate_record(NULL::public.%I,$1)) WHERE %I=$2 RETURNING to_jsonb(r)',t,columns_sql,columns_sql,t,CASE WHEN p_entity='config' THEN 'sector_id' ELSE 'id' END) INTO result USING body,id;
 END IF;
 IF p_entity='employee' AND old_body IS NULL THEN INSERT INTO public.hr_employee_sectors(employee_id,sector_id) VALUES(id,s); END IF;
 IF p_entity='vacation' THEN
  PERFORM private.hr_reconcile_vacation_ledger(old_body,result,p_request_id);
  DELETE FROM public.hr_vacation_segments WHERE request_id=id;
  INSERT INTO public.hr_vacation_segments(request_id,period_id,start_date,end_date) VALUES(id,(body->>'period_id')::uuid,(body->>'start_date')::date,(body->>'end_date')::date);
 END IF;
 IF p_entity='vacation_period' AND body->>'entitlement_days' IS NOT NULL AND body->>'validation_status'='validated' THEN
  -- Credits are explicit imported/entered evidence, including legitimate zero.
  -- Plans never reserve or consume. Homologated official grants use the ledger.
  total_break:=(body->>'entitlement_days')::numeric-coalesce((SELECT sum(days) FROM public.hr_vacation_ledger WHERE period_id=id AND movement IN('credit','adjustment')),0);
  IF total_break<>0 THEN INSERT INTO public.hr_vacation_ledger(sector_id,period_id,operation_key,movement,days,created_by) VALUES(s,id,p_request_id::text||'/entitlement',CASE WHEN old_body IS NULL THEN 'credit' ELSE 'adjustment' END,total_break,actor); END IF;
  IF (SELECT coalesce(sum(CASE WHEN movement IN('credit','adjustment') THEN days WHEN movement IN('reserve','abono') THEN -days WHEN movement='release' THEN days ELSE 0 END),0) FROM public.hr_vacation_ledger WHERE period_id=id)<0 THEN RAISE EXCEPTION 'HR_BALANCE_CHANGED' USING ERRCODE='40001'; END IF;
 END IF;
 FOR key IN SELECT DISTINCT sector_id::text FROM (SELECT sector_id FROM public.hr_employee_sectors WHERE employee_id=employee UNION SELECT s) affected ORDER BY 1 LOOP
  IF p_entity='config' AND key=s::text THEN n:=(result->>'revision')::integer;
  ELSE INSERT INTO public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) VALUES(key::uuid,1,now(),actor) ON CONFLICT(sector_id) DO UPDATE SET revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor RETURNING revision INTO n; END IF;
  IF key=s::text THEN row_revision:=n; END IF;
  INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(key::uuid,n,p_entity,id,(result->>'revision')::integer);
 END LOOP;
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,p_entity,id,(result->>'revision')::integer,actor,p_operation,old_body,result);
 result:=jsonb_build_object('entity',p_entity,'record',result,'revision',row_revision,'request_id',p_request_id);
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request_id,s,payload_hash,result,now());
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION private.hr_command(uuid,text,text,jsonb,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.hr_command(uuid,text,text,jsonb,integer) TO authenticated;
CREATE FUNCTION public.hr_command_v1(p_request_id uuid,p_entity text,p_operation text,p_payload jsonb,p_expected_revision integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$ SELECT private.hr_command(p_request_id,p_entity,p_operation,p_payload,p_expected_revision) $$;
REVOKE ALL ON FUNCTION public.hr_command_v1(uuid,text,text,jsonb,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hr_command_v1(uuid,text,text,jsonb,integer) TO authenticated;

-- Assistive import uses the same typed command path. Each row is a subtransaction,
-- with a deterministic receipt, so errors are visible and successful rows remain
-- auditable. File/mapping replay never overwrites a current approval or HR record.
CREATE FUNCTION private.hr_import_apply(p_request uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb:=private.hr_permissions(s);
 content_hash text; batch public.hr_import_batches%ROWTYPE; parent_receipt private.hr_command_receipts%ROWTYPE; stored private.hr_import_contents%ROWTYPE;
 row_input jsonb; row_body jsonb; row_result jsonb; results jsonb:='[]'; refs jsonb:='{}'; entity text; v_source_key text; dep text; rid uuid;
 imported integer:=0; pending integer:=0; rejected integer:=0; outcome text; error_code text; metadata jsonb; old_batch jsonb; revision integer; full_result jsonb;
 lock_people uuid[]:='{}'; person_refs jsonb:='{}'; candidate uuid; lock_key text; lock_table text; pass integer;
BEGIN
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_IMPORT_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) x WHERE x NOT IN('file_hash','source','importer_version','mapping','rows','employer_id','sector_id'))
  OR p_input->>'file_hash' !~ '^[a-f0-9]{64}$' OR nullif(p_input->>'source','') IS NULL OR nullif(p_input->>'importer_version','') IS NULL OR jsonb_typeof(p_input->'rows')<>'array' OR jsonb_array_length(p_input->'rows') NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'HR_INVALID_IMPORT_BATCH'; END IF;
 IF p_input->>'sector_id' IS NOT NULL AND p_input->>'sector_id'<>s::text THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR'; END IF;
 content_hash:=encode(sha256(convert_to(jsonb_build_array(s,p_input)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor::text||'/'||p_request::text,0));
 perms:=private.hr_permissions(s);
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_IMPORT_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 SELECT * INTO parent_receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request;
 IF FOUND THEN IF parent_receipt.payload_hash<>content_hash OR parent_receipt.sector_id<>s THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT' USING ERRCODE='40001'; END IF; RETURN parent_receipt.result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/import/'||s::text||'/'||(p_input->>'file_hash')||'/'||(p_input->>'source')||'/'||(p_input->>'importer_version'),0));
 perms:=private.hr_permissions(s);
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_IMPORT_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 SELECT * INTO batch FROM public.hr_import_batches WHERE sector_id=s AND file_hash=p_input->>'file_hash' AND source=p_input->>'source' AND importer_version=p_input->>'importer_version';
 IF FOUND THEN
  SELECT * INTO stored FROM private.hr_import_contents WHERE batch_id=batch.id;
  IF stored.content_hash IS DISTINCT FROM content_hash THEN RAISE EXCEPTION 'HR_IMPORT_CONTENT_CONFLICT' USING ERRCODE='40001'; END IF;
  RETURN stored.result||jsonb_build_object('request_id',p_request,'replayed',true);
 END IF;
 IF (SELECT count(*)<>count(DISTINCT (x->>'entity')||'/'||(x->>'source_key')) FROM jsonb_array_elements(p_input->'rows') x) THEN RAISE EXCEPTION 'HR_DUPLICATE_IMPORT_SOURCE_KEY'; END IF;
 -- Reserve child receipt keys first, then every existing person, then every
 -- affected workspace. Metadata must not take a workspace lock before a person
 -- edited in this batch: ordinary commands take those in the opposite order.
 FOR lock_key IN SELECT DISTINCT key FROM (
  SELECT substring(encode(sha256(convert_to(p_request::text||'/metadata','UTF8')),'hex'),1,32)::uuid::text key
  UNION ALL SELECT substring(encode(sha256(convert_to(p_request::text||'/'||(x->>'entity')||'/'||(x->>'source_key'),'UTF8')),'hex'),1,32)::uuid::text FROM jsonb_array_elements(p_input->'rows') x
 ) keys WHERE key IS NOT NULL ORDER BY key LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor::text||'/'||lock_key,0));
 END LOOP;
 -- Resolve employee -> employment -> period dependencies before locks without
 -- creating records. Newly generated identities are not visible to competing
 -- transactions; explicit existing identities are locked globally here.
 FOR pass IN 1..4 LOOP
  FOR row_input IN SELECT * FROM jsonb_array_elements(p_input->'rows') LOOP
   BEGIN
    entity:=row_input->>'entity'; row_body:=row_input->'payload'; candidate:=nullif(row_body->>'employee_id','')::uuid;
    IF candidate IS NULL AND entity='employee' THEN candidate:=nullif(row_body->>'id','')::uuid; END IF;
    IF candidate IS NULL AND row_body->>'employment_id' IS NOT NULL THEN SELECT employee_id INTO candidate FROM public.hr_employments WHERE id=(row_body->>'employment_id')::uuid; END IF;
    IF candidate IS NULL AND row_body->>'id' IS NOT NULL THEN
     lock_table:=CASE entity WHEN 'employment' THEN 'hr_employments' WHEN 'allocation' THEN 'hr_allocations' WHEN 'schedule' THEN 'hr_schedules' WHEN 'employee_skill' THEN 'hr_employee_skills' WHEN 'vacation_period' THEN 'hr_vacation_periods' WHEN 'vacation' THEN 'hr_vacation_requests' WHEN 'absence' THEN 'hr_absences' END;
     IF lock_table IS NOT NULL THEN EXECUTE format('SELECT employee_id FROM public.%I WHERE id=$1',lock_table) INTO candidate USING (row_body->>'id')::uuid; END IF;
    END IF;
    FOREACH dep IN ARRAY ARRAY['employee','employment','period'] LOOP
     IF candidate IS NULL THEN candidate:=nullif(person_refs->>(CASE WHEN dep='period' THEN 'vacation_period' ELSE dep END||'/'||coalesce(row_input->>(dep||'_source_key'),row_body->>(dep||'_source_key'))),'')::uuid; END IF;
    END LOOP;
    IF candidate IS NOT NULL AND (private.hr_employee_in_sector(candidate,s) OR NOT EXISTS(SELECT 1 FROM public.hr_employees WHERE id=candidate)) THEN
     lock_people:=array_append(lock_people,candidate);
     person_refs:=person_refs||jsonb_build_object(entity||'/'||(row_input->>'source_key'),candidate);
    END IF;
   EXCEPTION WHEN OTHERS THEN NULL; -- Invalid data is reported by its row below.
   END;
  END LOOP;
 END LOOP;
 FOR lock_key IN SELECT DISTINCT x::text FROM unnest(lock_people) x ORDER BY 1 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('hr/person/'||lock_key,0)); END LOOP;
 FOR lock_key IN SELECT DISTINCT sector_id::text FROM (SELECT sector_id FROM public.hr_employee_sectors WHERE employee_id=ANY(lock_people) UNION SELECT s) affected ORDER BY 1 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||lock_key,0)); END LOOP;
 perms:=private.hr_permissions(s);
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_IMPORT_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 metadata:=p_input-'rows'-'employer_id'-'sector_id';
 rid:=substring(encode(sha256(convert_to(p_request::text||'/metadata','UTF8')),'hex'),1,32)::uuid;
 row_result:=private.hr_command(rid,'import_batch','save',metadata,0);
 SELECT * INTO batch FROM public.hr_import_batches WHERE id=(row_result->'record'->>'id')::uuid;
 old_batch:=to_jsonb(batch);
 FOR row_input IN SELECT * FROM jsonb_array_elements(p_input->'rows') LOOP
  entity:=row_input->>'entity'; v_source_key:=row_input->>'source_key'; error_code:=NULL;
  BEGIN
   IF entity NOT IN('employee','employment','allocation','schedule','skill','employee_skill','vacation_period','vacation','absence','capacity_model','employer','calendar') OR nullif(v_source_key,'') IS NULL OR length(v_source_key)>256
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(row_input) x WHERE x NOT IN('entity','source_key','source_row','payload','expected_revision','employee_source_key','employment_source_key','period_source_key')) OR jsonb_typeof(row_input->'payload')<>'object' THEN RAISE EXCEPTION 'HR_INVALID_IMPORT_ROW'; END IF;
   row_body:=row_input->'payload';
   FOREACH dep IN ARRAY ARRAY['employee','employment','period'] LOOP
    IF row_input->>(dep||'_source_key') IS NOT NULL OR row_body->>(dep||'_source_key') IS NOT NULL THEN
     IF refs->>(CASE WHEN dep='period' THEN 'vacation_period' ELSE dep END||'/'||coalesce(row_input->>(dep||'_source_key'),row_body->>(dep||'_source_key'))) IS NULL THEN RAISE EXCEPTION 'HR_IMPORT_DEPENDENCY_PENDING'; END IF;
     row_body:=(row_body-(dep||'_source_key'))||jsonb_build_object(dep||'_id',refs->>(CASE WHEN dep='period' THEN 'vacation_period' ELSE dep END||'/'||coalesce(row_input->>(dep||'_source_key'),row_body->>(dep||'_source_key'))));
    END IF;
   END LOOP;
   IF entity='employee' THEN
    row_body:=row_body||jsonb_build_object('source',p_input->>'source','source_key',v_source_key);
    IF row_body->>'corporate_id' IS NOT NULL AND row_body->>'employer_id' IS NULL AND p_input->>'employer_id' IS NOT NULL THEN row_body:=row_body||jsonb_build_object('employer_id',p_input->>'employer_id'); END IF;
    IF row_body->>'id' IS NULL AND EXISTS(SELECT 1 FROM public.hr_employees e WHERE e.source=p_input->>'source' AND e.source_key=v_source_key) THEN RAISE EXCEPTION 'HR_IMPORT_EXISTING_EMPLOYEE_REVIEW'; END IF;
   END IF;
   IF entity IN('employment','vacation_period','employee_skill','calendar','capacity_model') THEN row_body:=row_body||jsonb_build_object('validation_status','pending'); END IF;
   IF entity='employer' THEN row_body:=row_body||jsonb_build_object('validated',false); END IF;
   IF entity='vacation' AND row_body->>'status' IS NOT NULL AND row_body->>'status'<>'draft' THEN
    row_body:=row_body||jsonb_build_object('historical_status',row_body->>'status','historical_fact',true,'compliance_status','pending','status','draft','projected',true);
   END IF;
   rid:=substring(encode(sha256(convert_to(p_request::text||'/'||entity||'/'||v_source_key,'UTF8')),'hex'),1,32)::uuid;
   row_result:=private.hr_command(rid,entity,'save',row_body,coalesce((row_input->>'expected_revision')::integer,0));
   refs:=refs||jsonb_build_object(entity||'/'||v_source_key,row_result->'record'->>'id');
   outcome:=CASE WHEN entity='vacation' AND row_result->'record'->'historical_fact'='true'::jsonb THEN 'pending' ELSE 'imported' END;
   IF outcome='pending' THEN pending:=pending+1; ELSE imported:=imported+1; END IF;
   results:=results||jsonb_build_array(jsonb_build_object('source_key',v_source_key,'entity',entity,'status',outcome,'record_id',row_result->'record'->>'id','revision',row_result->'record'->'revision'));
  EXCEPTION WHEN OTHERS THEN
   error_code:=CASE WHEN SQLERRM LIKE 'HR\_%' ESCAPE '\' THEN split_part(SQLERRM,E'\n',1) ELSE 'HR_IMPORT_ROW_INVALID' END;
   outcome:=CASE WHEN error_code IN('HR_IMPORT_DEPENDENCY_PENDING','HR_IMPORT_EXISTING_EMPLOYEE_REVIEW','HR_STALE_REVISION') THEN 'pending' ELSE 'rejected' END;
   IF outcome='pending' THEN pending:=pending+1; ELSE rejected:=rejected+1; END IF;
   results:=results||jsonb_build_array(jsonb_build_object('source_key',v_source_key,'entity',entity,'status',outcome,'error_code',error_code));
  END;
 END LOOP;
 perms:=private.hr_permissions(s);
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_IMPORT_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 UPDATE public.hr_import_batches SET imported_count=imported,pending_count=pending,rejected_count=rejected,status=CASE WHEN pending+rejected=0 THEN 'confirmed' ELSE 'partial' END,revision=batch.revision+1,updated_at=now() WHERE id=batch.id RETURNING * INTO batch;
 INSERT INTO public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) VALUES(s,1,now(),actor) ON CONFLICT(sector_id) DO UPDATE SET revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor RETURNING public.hr_workspace_settings.revision INTO revision;
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'import_batch',batch.id,batch.revision,actor,'apply',old_batch,to_jsonb(batch));
 INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(s,revision,'import_batch',batch.id,batch.revision);
 full_result:=jsonb_build_object('entity','import_batch','record',to_jsonb(batch),'rows',results,'counts',jsonb_build_object('imported',imported,'pending',pending,'rejected',rejected),'revision',revision,'request_id',p_request);
 INSERT INTO private.hr_import_contents VALUES(batch.id,content_hash,full_result);
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request,s,content_hash,full_result,now());
 RETURN full_result;
END $$;
ALTER TABLE private.hr_import_contents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.hr_import_contents FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.hr_import_apply(uuid,jsonb) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.hr_link_employee_sector(p_request uuid,p_input jsonb,p_expected_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb:=private.hr_permissions(s);
 e public.hr_employees%ROWTYPE; membership public.hr_employee_sectors%ROWTYPE; receipt private.hr_command_receipts%ROWTYPE;
 h text; key text; n integer; selected_revision integer; previous jsonb; result jsonb;
BEGIN
 IF NOT (perms->>'manage_hr_records')::boolean OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) x WHERE x<>'employee_id') THEN RAISE EXCEPTION 'HR_LINK_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 SELECT * INTO e FROM public.hr_employees WHERE id=(p_input->>'employee_id')::uuid;
 IF e.id IS NULL OR NOT private.sector_can_read(e.sector_id) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 h:=encode(sha256(convert_to(jsonb_build_array(s,'employee_sector',p_input,p_expected_revision)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor::text||'/'||p_request::text,0));
 perms:=private.hr_permissions(s);
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_LINK_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT private.sector_can_read(e.sector_id) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 SELECT * INTO receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request;
 IF FOUND THEN IF receipt.sector_id<>s OR receipt.payload_hash<>h THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT'; END IF; RETURN receipt.result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/person/'||e.id::text,0));
 FOR key IN SELECT DISTINCT sector_id::text FROM (SELECT sector_id FROM public.hr_employee_sectors WHERE employee_id=e.id UNION SELECT s) affected ORDER BY 1 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||key,0)); END LOOP;
 perms:=private.hr_permissions(s);
 IF NOT (perms->>'manage_hr_records')::boolean THEN RAISE EXCEPTION 'HR_LINK_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT private.sector_can_read(e.sector_id) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 SELECT * INTO membership FROM public.hr_employee_sectors WHERE employee_id=e.id AND sector_id=s FOR UPDATE;
 IF membership.id IS NULL THEN
  IF coalesce(p_expected_revision,0)<>0 THEN RAISE EXCEPTION 'HR_STALE_REVISION'; END IF;
  INSERT INTO public.hr_employee_sectors(employee_id,sector_id) VALUES(e.id,s) RETURNING * INTO membership;
 ELSE
  IF p_expected_revision IS DISTINCT FROM membership.revision THEN RAISE EXCEPTION 'HR_STALE_REVISION'; END IF;
  previous:=to_jsonb(membership);
  UPDATE public.hr_employee_sectors SET revision=membership.revision+1 WHERE id=membership.id RETURNING * INTO membership;
 END IF;
 FOR key IN SELECT DISTINCT sector_id::text FROM public.hr_employee_sectors WHERE employee_id=e.id ORDER BY 1 LOOP
  INSERT INTO public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) VALUES(key::uuid,1,now(),actor) ON CONFLICT(sector_id) DO UPDATE SET revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor RETURNING revision INTO n;
  IF key=s::text THEN selected_revision:=n; END IF;
  INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(key::uuid,n,'employee_sector',membership.id,membership.revision);
 END LOOP;
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'employee_sector',membership.id,membership.revision,actor,'save',previous,to_jsonb(membership));
 result:=jsonb_build_object('entity','employee_sector','record',to_jsonb(membership),'revision',selected_revision,'request_id',p_request);
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request,s,h,result,now());
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION private.hr_link_employee_sector(uuid,jsonb,integer) FROM PUBLIC,anon,authenticated;

-- Public release gate reveals only additive schema/ACL readiness, never a
-- sector, permission, person, calendar, balance or other business record.
CREATE FUNCTION public.get_people_capacity_release_state() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('migration_version','20261012043208','release_version','20261012_people_capacity_v1',
  'schema_ready',
   (SELECT count(*)=19 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity
     AND c.relname=ANY(ARRAY['hr_workspace_settings','hr_employers','hr_calendars','hr_employees','hr_employee_sectors','hr_employments','hr_allocations','hr_schedules','hr_skills','hr_employee_skills','hr_vacation_periods','hr_vacation_requests','hr_vacation_segments','hr_vacation_ledger','hr_absences','hr_capacity_models','hr_capacity_scenarios','hr_import_batches','hr_absence_occurrences']))
   AND (SELECT count(*)=4 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE has_function_privilege('authenticated',p.oid,'EXECUTE') AND (
     n.nspname='public' AND p.proname='get_hr_workspace_v1' AND p.proargtypes=ARRAY['date'::regtype::oid,'date'::regtype::oid]::oidvector
     OR n.nspname='private' AND p.proname='hr_workspace_snapshot' AND p.proargtypes=ARRAY['date'::regtype::oid,'date'::regtype::oid]::oidvector
     OR n.nspname='public' AND p.proname='hr_command_v1' AND p.proargtypes=ARRAY['uuid'::regtype::oid,'text'::regtype::oid,'text'::regtype::oid,'jsonb'::regtype::oid,'integer'::regtype::oid]::oidvector
     OR n.nspname='private' AND p.proname='hr_command' AND p.proargtypes=ARRAY['uuid'::regtype::oid,'text'::regtype::oid,'text'::regtype::oid,'jsonb'::regtype::oid,'integer'::regtype::oid]::oidvector)));
$$;
REVOKE ALL ON FUNCTION public.get_people_capacity_release_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_people_capacity_release_state() TO anon,authenticated;
