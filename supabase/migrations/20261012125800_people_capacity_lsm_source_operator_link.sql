-- Verified external facts are reconciled separately from native approvals.
-- No credentials, daily calendars or critical qualifications are inferred.
ALTER TABLE public.hr_employees ADD COLUMN source_details jsonb DEFAULT '{}';
CREATE TABLE private.hr_source_workbooks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 employer_id uuid NOT NULL REFERENCES public.hr_employers(id), sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 metadata jsonb NOT NULL, normalized jsonb NOT NULL, archive jsonb NOT NULL,
 confirmed_by uuid NOT NULL REFERENCES public.profiles(id), confirmed_at timestamptz NOT NULL DEFAULT now(),
 revision integer NOT NULL DEFAULT 1, excluded_intentions jsonb NOT NULL DEFAULT '[]', UNIQUE(sector_id,sha256)
);
ALTER TABLE private.hr_source_workbooks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.hr_source_workbooks FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.hr_lsm_source(p_archive boolean) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); p jsonb; r private.hr_source_workbooks%ROWTYPE; BEGIN
 p:=private.hr_permissions(s);
 IF p->>'manage_hr_records'<>'true' THEN RETURN jsonb_build_object('sector_id',s,'available',false); END IF;
 SELECT * INTO r FROM private.hr_source_workbooks WHERE sector_id=s ORDER BY confirmed_at DESC,id LIMIT 1;
 IF r.id IS NULL THEN RETURN jsonb_build_object('sector_id',s,'available',false); END IF;
 RETURN jsonb_build_object('sector_id',s,'available',true,'id',r.id,'metadata',r.metadata,'data',r.normalized,
  'confirmed_at',r.confirmed_at,'confirmed_by',r.confirmed_by,'revision',r.revision,'excluded_intentions',r.excluded_intentions,'archive',CASE WHEN p_archive THEN r.archive ELSE NULL END);
END $$;
CREATE FUNCTION public.get_hr_lsm_source_v1(p_archive boolean DEFAULT false) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$SELECT private.hr_lsm_source(p_archive)$$;

CREATE FUNCTION private.hr_operator_candidates() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); p jsonb; BEGIN
 p:=private.hr_permissions(s);
 IF p->>'manage_hr_records'<>'true' OR NOT public.can_manage_operators() THEN
  RETURN jsonb_build_object('sector_id',s,'available',false,'candidates','[]'::jsonb); END IF;
 RETURN jsonb_build_object('sector_id',s,'available',true,'candidates',(
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'corporate_id',e.corporate_id,'revision',e.revision,
   'active',e.active,'operator_id',e.operator_id,'job_title',e.source_details->>'job_title',
   'contact_phone',e.source_details->>'contact_phone','contact_email',e.source_details->>'contact_email',
   'source_shift',e.source_details->>'shift','cell_id',a.cell_id) ORDER BY e.name),'[]'::jsonb)
  FROM public.hr_employees e LEFT JOIN LATERAL(SELECT x.cell_id FROM public.hr_allocations x
   WHERE x.employee_id=e.id AND x.sector_id=s AND x.valid_from<=(now() AT TIME ZONE 'America/Sao_Paulo')::date
    AND coalesce(x.valid_until,'infinity'::date)>=(now() AT TIME ZONE 'America/Sao_Paulo')::date AND private.hr_cell_visible(s,x.cell_id)
   ORDER BY x.valid_from DESC,x.id LIMIT 1) a ON true
  WHERE private.hr_employee_in_sector(e.id,s) AND e.active));
END $$;
CREATE FUNCTION public.get_operator_employee_candidates_v1() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$SELECT private.hr_operator_candidates()$$;

CREATE FUNCTION private.hr_link_operator(p_operator_id uuid,p_data jsonb,p_employee_id uuid,p_employee_revision integer,p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); p jsonb; e public.hr_employees%ROWTYPE; old jsonb;
 result jsonb; receipt private.hr_command_receipts%ROWTYPE; h text; op uuid; n integer; k text; BEGIN
 p:=private.hr_permissions(s);
 IF p->>'manage_hr_records'<>'true' OR NOT public.can_manage_operators() THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_employee_id IS NULL THEN RAISE EXCEPTION 'HR_INVALID_REQUEST'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor||'/'||p_request_id,0));
 p:=private.hr_permissions(s);
 IF p->>'manage_hr_records'<>'true' OR NOT public.can_manage_operators() THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 h:=md5(jsonb_build_array(s,p_operator_id,p_data,p_employee_id,p_employee_revision)::text);
 IF NOT private.hr_employee_in_sector(p_employee_id,s) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 SELECT * INTO receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN
  IF receipt.payload_hash<>h OR receipt.sector_id<>s THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT'; END IF;
  IF NOT public.can_manage_operator_scope((receipt.result #>> '{operator,id}')::uuid,ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(coalesce(p_data->'cell_ids','[]')))) THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
  RETURN receipt.result;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/person/'||p_employee_id,0));
 FOR k IN SELECT sector_id::text FROM public.hr_employee_sectors WHERE employee_id=p_employee_id ORDER BY sector_id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||k,0)); END LOOP;
 SELECT * INTO e FROM public.hr_employees WHERE id=p_employee_id FOR UPDATE;
 p:=private.hr_permissions(s);
 IF p->>'manage_hr_records'<>'true' OR NOT public.can_manage_operators() THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT private.hr_employee_in_sector(e.id,s) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 IF NOT e.active OR e.revision IS DISTINCT FROM p_employee_revision THEN RAISE EXCEPTION 'HR_STALE_REVISION' USING ERRCODE='40001'; END IF;
 IF e.operator_id IS NOT NULL AND e.operator_id IS DISTINCT FROM p_operator_id THEN RAISE EXCEPTION 'HR_EMPLOYEE_ALREADY_LINKED'; END IF;
 IF p_operator_id IS NOT NULL AND (NOT EXISTS(SELECT 1 FROM public.sector_operators WHERE sector_id=s AND operator_id=p_operator_id)
  OR EXISTS(SELECT 1 FROM public.hr_employees WHERE operator_id=p_operator_id AND id<>e.id)) THEN RAISE EXCEPTION 'HR_OPERATOR_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 result:=public.admin_upsert_operator_v2(p_operator_id,p_data);
 IF coalesce((result->>'success')::boolean,false) IS NOT TRUE THEN RETURN result; END IF;
 op:=(result #>> '{operator,id}')::uuid;
 IF op IS NULL THEN RAISE EXCEPTION 'HR_INVALID_OPERATOR_RESPONSE'; END IF;
 old:=to_jsonb(e);
 UPDATE public.hr_employees SET operator_id=op,revision=revision+1,updated_at=now() WHERE id=e.id RETURNING * INTO e;
 FOR k IN SELECT sector_id::text FROM public.hr_employee_sectors WHERE employee_id=e.id ORDER BY sector_id LOOP
  INSERT INTO public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) VALUES(k::uuid,1,now(),actor)
   ON CONFLICT(sector_id) DO UPDATE SET revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor RETURNING revision INTO n;
  INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(k::uuid,n,'employee',e.id,e.revision);
 END LOOP;
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data)
  VALUES(s,'employee',e.id,e.revision,actor,'link_operator',old,to_jsonb(e));
 -- The underlying RPC already strips PIN/hash; enforce that boundary again.
 result:=jsonb_set(result,'{operator}',(result->'operator')-'registration'-'registration_normalized'-'credential_hash');
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request_id,s,h,result,now()); RETURN result;
END $$;
CREATE FUNCTION public.admin_upsert_operator_employee_v1(p_operator_id uuid,p_data jsonb,p_employee_id uuid,p_employee_revision integer,p_request_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$SELECT private.hr_link_operator(p_operator_id,p_data,p_employee_id,p_employee_revision,p_request_id)$$;

CREATE FUNCTION private.hr_reconcile_lsm(p_request_id uuid,p_employer_id uuid,p_workbook jsonb,p_expected_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb; h text; receipt private.hr_command_receipts%ROWTYPE;
 r jsonb; e public.hr_employees%ROWTYPE; em public.hr_employments%ROWTYPE; v public.hr_vacation_requests%ROWTYPE;
 old jsonb; a public.hr_allocations%ROWTYPE; c public.cells%ROWTYPE; wb uuid; n integer; p uuid; prior integer;
 employee_count integer:=0; event_count integer:=0; allocation_count integer:=0; result jsonb; BEGIN
 perms:=private.hr_permissions(s);
 IF perms->>'manage_hr_records'<>'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_workbook IS NULL OR octet_length(p_workbook::text)>8000000
  OR coalesce(p_workbook #>> '{metadata,sha256}','') !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_workbook->'archive') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_workbook->'employees') IS DISTINCT FROM 'array' OR jsonb_typeof(p_workbook->'events') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_workbook->'archive') IS DISTINCT FROM (p_workbook #>> '{metadata,sheet_count}')::integer
  OR p_workbook #>> '{metadata,parser_version}' IS DISTINCT FROM 'lsm-workbook-v1' THEN RAISE EXCEPTION 'HR_INVALID_SOURCE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.hr_employers WHERE id=p_employer_id AND sector_id=s) THEN RAISE EXCEPTION 'HR_EMPLOYER_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor||'/'||p_request_id,0));
 perms:=private.hr_permissions(s);
 IF perms->>'manage_hr_records'<>'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 h:=md5(jsonb_build_array(s,p_employer_id,p_workbook)::text);
 SELECT * INTO receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN IF receipt.payload_hash<>h OR receipt.sector_id<>s THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT'; END IF; RETURN receipt.result; END IF;
 -- Source verification never changes another sector or an identity already shared.
 FOR r IN SELECT value FROM jsonb_array_elements(p_workbook->'employees') ORDER BY value->>'corporate_id' LOOP
  SELECT * INTO e FROM public.hr_employees WHERE employer_id=p_employer_id AND corporate_id=r->>'corporate_id';
  IF e.id IS NULL OR NOT private.hr_employee_in_sector(e.id,s)
   OR EXISTS(SELECT 1 FROM public.hr_employee_sectors WHERE employee_id=e.id AND sector_id<>s) THEN RAISE EXCEPTION 'HR_SOURCE_IDENTITY_REVIEW_REQUIRED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('hr/person/'||e.id,0));
 END LOOP;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||s,0));
 SELECT revision INTO prior FROM public.hr_workspace_settings WHERE sector_id=s FOR UPDATE;
 perms:=private.hr_permissions(s);
 IF perms->>'manage_hr_records'<>'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF coalesce(prior,0) IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'HR_STALE_REVISION' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM private.hr_source_workbooks WHERE sector_id=s AND sha256=p_workbook #>> '{metadata,sha256}') THEN RAISE EXCEPTION 'HR_SOURCE_ALREADY_CONFIRMED'; END IF;
 INSERT INTO private.hr_source_workbooks(sector_id,employer_id,sha256,metadata,normalized,archive,confirmed_by)
  VALUES(s,p_employer_id,p_workbook #>> '{metadata,sha256}',p_workbook->'metadata',p_workbook-'archive',p_workbook->'archive',actor) RETURNING id INTO wb;
 FOR r IN SELECT value FROM jsonb_array_elements(p_workbook->'employees') LOOP
  SELECT * INTO e FROM public.hr_employees WHERE employer_id=p_employer_id AND corporate_id=r->>'corporate_id' FOR UPDATE;
  old:=to_jsonb(e);
  UPDATE public.hr_employees SET source_details=r||jsonb_build_object('verified_at',now(),'workbook_id',wb),revision=revision+1,updated_at=now() WHERE id=e.id RETURNING * INTO e;
  INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'employee',e.id,e.revision,actor,'verify_lsm_source',old,to_jsonb(e));
  SELECT * INTO em FROM public.hr_employments WHERE employee_id=e.id AND employer_id=p_employer_id ORDER BY admission_date LIMIT 1 FOR UPDATE;
  IF em.id IS NULL OR em.admission_date IS DISTINCT FROM (r->>'admission_date')::date THEN RAISE EXCEPTION 'HR_SOURCE_EMPLOYMENT_REVIEW_REQUIRED'; END IF;
  old:=to_jsonb(em);
  UPDATE public.hr_employments SET status=CASE WHEN e.active AND (r->>'active')::boolean THEN 'active' ELSE status END,revision=revision+1,updated_at=now() WHERE id=em.id RETURNING * INTO em;
  INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'employment',em.id,em.revision,actor,'verify_lsm_source',old,to_jsonb(em));
  employee_count:=employee_count+1;
  IF r->>'cell_name' NOT IN('ADM','Almoxarifado') AND r->>'shift' IN('1','2','3') AND e.active THEN
   SELECT x.* INTO c FROM public.cells x JOIN public.sector_cells sc ON sc.cell_id=x.id WHERE sc.sector_id=s AND btrim(x.name)=CASE r->>'cell_name' WHEN 'Expedição' THEN 'Expedição !' WHEN 'Borda' THEN 'Bordo' ELSE r->>'cell_name' END;
   IF c.id IS NULL OR NOT private.hr_cell_visible(s,c.id) THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.hr_allocations WHERE employee_id=e.id AND sector_id=s) THEN
    INSERT INTO public.hr_allocations(employee_id,employment_id,sector_id,cell_id,cell_name,shift,valid_from,created_by)
     VALUES(e.id,em.id,s,c.id,c.name,r->>'shift',(now() AT TIME ZONE 'America/Sao_Paulo')::date,actor) RETURNING * INTO a;
    INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,current_data) VALUES(s,'allocation',a.id,a.revision,actor,'verify_lsm_source',to_jsonb(a));
    allocation_count:=allocation_count+1;
   END IF;
  END IF;
 END LOOP;
 FOR r IN SELECT value FROM jsonb_array_elements(p_workbook->'events') LOOP
  SELECT * INTO e FROM public.hr_employees WHERE employer_id=p_employer_id AND corporate_id=r->>'corporate_id';
  IF e.id IS NULL OR NOT private.hr_employee_in_sector(e.id,s) THEN RAISE EXCEPTION 'HR_SOURCE_IDENTITY_REVIEW_REQUIRED'; END IF;
  SELECT * INTO v FROM public.hr_vacation_requests WHERE employee_id=e.id AND sector_id=s AND start_date=(r->>'start_date')::date AND end_date=(r->>'end_date')::date FOR UPDATE;
  IF v.id IS NULL OR v.status<>'draft' OR v.source NOT ILIKE '%LSM%' OR r->>'status' NOT IN('approved','in_progress','completed')
   OR (r->>'days')::integer<>((r->>'end_date')::date-(r->>'start_date')::date+1) THEN RAISE EXCEPTION 'HR_SOURCE_EVENT_REVIEW_REQUIRED'; END IF;
  old:=to_jsonb(v);
  UPDATE public.hr_vacation_requests SET status=r->>'status',projected=false,historical_fact=true,historical_status=r->>'original_status',
   legal_validation=legal_validation||jsonb_build_object('external_fact',true,'source_workbook',wb,'source_ids',r->'source_ids','verified_by',actor,'verified_at',now(),'native_legal_approval',false),
   revision=revision+1,updated_at=now() WHERE id=v.id RETURNING * INTO v;
  INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'vacation',v.id,v.revision,actor,'verify_external_fact',old,to_jsonb(v));
  event_count:=event_count+1;
 END LOOP;
 INSERT INTO public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) VALUES(s,1,now(),actor)
  ON CONFLICT(sector_id) DO UPDATE SET revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor RETURNING revision INTO n;
 INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(s,n,'source_workbook',wb,1);
 result:=jsonb_build_object('sector_id',s,'workbook_id',wb,'sha256',p_workbook #>> '{metadata,sha256}','employee_count',employee_count,'event_count',event_count,
  'allocation_count',allocation_count,'sheet_count',jsonb_array_length(p_workbook->'archive'),'revision',n,'request_id',p_request_id);
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,current_data) VALUES(s,'source_workbook',wb,1,actor,'confirm_verified_source',result);
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request_id,s,h,result,now()); RETURN result;
END $$;
CREATE FUNCTION public.reconcile_hr_lsm_source_v1(p_request_id uuid,p_employer_id uuid,p_workbook jsonb,p_expected_revision integer)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$SELECT private.hr_reconcile_lsm(p_request_id,p_employer_id,p_workbook,p_expected_revision)$$;
CREATE FUNCTION private.hr_exclude_lsm_intention(p_request_id uuid,p_workbook_id uuid,p_intention_key text,p_expected_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); wb private.hr_source_workbooks%ROWTYPE;
 perms jsonb; h text; old jsonb; result jsonb; n integer; receipt private.hr_command_receipts%ROWTYPE; BEGIN
 perms:=private.hr_permissions(s); IF perms->>'manage_hr_records'<>'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'HR_INVALID_REQUEST'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor||'/'||p_request_id,0));
 perms:=private.hr_permissions(s); IF perms->>'manage_hr_records'<>'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 h:=md5(jsonb_build_array(s,p_workbook_id,p_intention_key,p_expected_revision)::text);
 SELECT * INTO receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN IF receipt.payload_hash<>h OR receipt.sector_id<>s THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT'; END IF; RETURN receipt.result; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||s,0));
 SELECT * INTO wb FROM private.hr_source_workbooks WHERE id=p_workbook_id AND sector_id=s FOR UPDATE;
 perms:=private.hr_permissions(s); IF perms->>'manage_hr_records'<>'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF wb.id IS NULL THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 IF wb.revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'HR_STALE_REVISION' USING ERRCODE='40001'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(wb.normalized->'plans') p WHERE p->>'key'=p_intention_key AND p->>'start_date' IS NULL)
  OR wb.excluded_intentions ? p_intention_key THEN RAISE EXCEPTION 'HR_INVALID_SOURCE_INTENTION'; END IF;
 old:=jsonb_build_object('revision',wb.revision,'excluded_intentions',wb.excluded_intentions);
 UPDATE private.hr_source_workbooks SET excluded_intentions=excluded_intentions||jsonb_build_array(p_intention_key),revision=revision+1 WHERE id=wb.id RETURNING * INTO wb;
 UPDATE public.hr_workspace_settings SET revision=revision+1,updated_at=now(),updated_by=actor WHERE sector_id=s RETURNING revision INTO n;
 result:=jsonb_build_object('sector_id',s,'id',wb.id,'revision',wb.revision,'excluded_intentions',wb.excluded_intentions);
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'source_workbook',wb.id,wb.revision,actor,'exclude_undated_intention',old,result);
 INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(s,n,'source_workbook',wb.id,wb.revision);
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request_id,s,h,result,now());RETURN result;
END $$;
CREATE FUNCTION public.exclude_hr_lsm_intention_v1(p_request_id uuid,p_workbook_id uuid,p_intention_key text,p_expected_revision integer)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$SELECT private.hr_exclude_lsm_intention(p_request_id,p_workbook_id,p_intention_key,p_expected_revision)$$;
DO $$ DECLARE f text; BEGIN
 FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE
  n.nspname='private' AND p.proname IN('hr_lsm_source','hr_operator_candidates','hr_link_operator','hr_reconcile_lsm','hr_exclude_lsm_intention')
  OR n.nspname='public' AND p.proname IN('get_hr_lsm_source_v1','get_operator_employee_candidates_v1','admin_upsert_operator_employee_v1','reconcile_hr_lsm_source_v1','exclude_hr_lsm_intention_v1') LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM PUBLIC,anon'; EXECUTE 'GRANT EXECUTE ON FUNCTION '||f||' TO authenticated'; END LOOP;
END $$;
