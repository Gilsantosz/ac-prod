-- Monthly industrial references remain estimates. No source override grants
-- vacation rights, creates a roster, changes observed production or disables
-- a homologated legal coverage blocker. Original workbook/archive are immutable.
ALTER TABLE public.hr_capacity_models ADD COLUMN planning_active boolean NOT NULL DEFAULT true;
ALTER TABLE public.hr_capacity_models ADD COLUMN goal_distribution text NOT NULL DEFAULT 'collective'
 CHECK(goal_distribution IN('collective','equal'));
ALTER TABLE public.hr_capacity_scenarios ADD COLUMN planning_active boolean NOT NULL DEFAULT true;
ALTER TABLE private.hr_source_workbooks ADD COLUMN planning_active boolean NOT NULL DEFAULT true;
ALTER TABLE private.hr_source_workbooks ADD COLUMN planning_overrides jsonb NOT NULL DEFAULT '{}'
 CHECK(jsonb_typeof(planning_overrides)='object');

CREATE FUNCTION private.hr_planning_controls_ready() RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER
 SET search_path=pg_catalog AS $$ SELECT true $$;
REVOKE ALL ON FUNCTION private.hr_planning_controls_ready() FROM PUBLIC,anon,authenticated;

-- Pure projection; no formulas or spreadsheet strings are evaluated.
CREATE FUNCTION private.hr_lsm_effective(p_data jsonb,p_overrides jsonb,p_active boolean)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE result jsonb:=p_data; category text; rows jsonb; r jsonb; patch jsonb; BEGIN
 FOREACH category IN ARRAY ARRAY['capacity','demand','scenarios','routes','costs','parameters'] LOOP
  IF jsonb_typeof(p_data->category)='array' THEN
   rows:='[]'::jsonb;
   FOR r IN SELECT value FROM jsonb_array_elements(p_data->category) LOOP
    patch:=coalesce(p_overrides #> ARRAY[category,r->>'source_index'],'{}'::jsonb);
    IF category='capacity' THEN patch:=jsonb_build_object('goal_distribution','collective')||patch; END IF;
    rows:=rows||jsonb_build_array(r||patch||jsonb_build_object('active',coalesce((patch->>'active')::boolean,true),
      'planning_active',p_active AND coalesce((patch->>'active')::boolean,true)));
   END LOOP;
   result:=jsonb_set(result,ARRAY[category],rows);
  END IF;
 END LOOP;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION private.hr_lsm_effective(jsonb,jsonb,boolean) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION private.hr_lsm_source(p_archive boolean) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); p jsonb; r private.hr_source_workbooks%ROWTYPE; original_rows jsonb; BEGIN
 p:=private.hr_permissions(s);
 IF p->>'manage_hr_records' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('sector_id',s,'available',false); END IF;
 SELECT * INTO r FROM private.hr_source_workbooks WHERE sector_id=s ORDER BY confirmed_at DESC,id LIMIT 1;
 IF r.id IS NULL THEN RETURN jsonb_build_object('sector_id',s,'available',false,'planning_controls_enabled',private.hr_planning_controls_ready()); END IF;
 SELECT coalesce(jsonb_object_agg(category,rows),'{}'::jsonb) INTO original_rows FROM (
  SELECT c.key category,(SELECT coalesce(jsonb_object_agg(v->>'source_index',v),'{}'::jsonb)
    FROM jsonb_array_elements(coalesce(r.normalized->c.key,'[]'::jsonb)) v WHERE c.value ? (v->>'source_index')) rows
  FROM jsonb_each(r.planning_overrides) c) originals;
 RETURN jsonb_build_object('sector_id',s,'available',true,'id',r.id,'metadata',r.metadata,
  'data',private.hr_lsm_effective(r.normalized,r.planning_overrides,r.planning_active),
  'planning_active',r.planning_active,'planning_overrides',r.planning_overrides,'original_rows',original_rows,
  'planning_controls_enabled',private.hr_planning_controls_ready(),
  'confirmed_at',r.confirmed_at,'confirmed_by',r.confirmed_by,'revision',r.revision,'excluded_intentions',r.excluded_intentions,
  'archive',CASE WHEN p_archive THEN r.archive ELSE NULL END);
END $$;

CREATE FUNCTION private.hr_update_lsm_planning(p_request_id uuid,p_workbook_id uuid,p_expected_revision integer,
 p_category text,p_source_index integer,p_patch jsonb,p_planning_active boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); perms jsonb; wb private.hr_source_workbooks%ROWTYPE;
 receipt private.hr_command_receipts%ROWTYPE; h text; previous jsonb; result jsonb; n integer;
 allowed text[]; numeric_fields text[]; integer_fields text[]; k text; v jsonb; quantity numeric;
 source_row jsonb; old_patch jsonb; patch jsonb; effective jsonb; cell public.cells%ROWTYPE; category_overrides jsonb;
BEGIN
 perms:=private.hr_permissions(s);
 IF perms->>'manage_hr_records' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT private.hr_planning_controls_ready() THEN RAISE EXCEPTION 'HR_PLANNING_CONTROLS_DISABLED'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 IF p_request_id IS NULL OR p_workbook_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision<1
  OR p_patch IS NULL OR jsonb_typeof(p_patch)<>'object' OR octet_length(p_patch::text)>16384
  OR (p_category IS NULL) IS DISTINCT FROM (p_source_index IS NULL)
  OR p_category IS NULL AND (p_planning_active IS NULL OR p_patch<>'{}'::jsonb)
  OR p_category IS NOT NULL AND (p_category NOT IN('capacity','demand','scenarios','routes','costs','parameters') OR p_source_index<1)
 THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_PATCH'; END IF;
 h:=encode(sha256(convert_to(jsonb_build_array('lsm-planning-v1',s,p_workbook_id,p_expected_revision,p_category,p_source_index,p_patch,p_planning_active)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/request/'||actor||'/'||p_request_id,0));
 perms:=private.hr_permissions(s);
 IF perms->>'manage_hr_records' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT private.hr_planning_controls_ready() THEN RAISE EXCEPTION 'HR_PLANNING_CONTROLS_DISABLED'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM private.hr_source_workbooks WHERE id=p_workbook_id AND sector_id=s) THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 SELECT * INTO receipt FROM private.hr_command_receipts WHERE actor_id=actor AND request_id=p_request_id;
 IF FOUND THEN
  IF receipt.payload_hash<>h OR receipt.sector_id<>s THEN RAISE EXCEPTION 'HR_IDEMPOTENCY_CONFLICT' USING ERRCODE='40001'; END IF;
  -- Cell mappings must remain authorized even when replaying an old receipt.
  IF p_patch->>'cell_id' IS NOT NULL AND NOT private.hr_cell_visible(s,(p_patch->>'cell_id')::uuid) THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
  RETURN receipt.result;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hr/workspace/'||s,0));
 SELECT * INTO wb FROM private.hr_source_workbooks WHERE id=p_workbook_id AND sector_id=s FOR UPDATE;
 perms:=private.hr_permissions(s);
 IF perms->>'manage_hr_records' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_workspace_settings WHERE sector_id=s AND NOT pilot_enabled) THEN RAISE EXCEPTION 'HR_PILOT_DISABLED'; END IF;
 IF NOT private.hr_planning_controls_ready() THEN RAISE EXCEPTION 'HR_PLANNING_CONTROLS_DISABLED'; END IF;
 IF wb.id IS NULL THEN RAISE EXCEPTION 'HR_RESOURCE_OUTSIDE_SECTOR' USING ERRCODE='42501'; END IF;
 IF wb.revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'HR_STALE_REVISION' USING ERRCODE='40001'; END IF;
 previous:=jsonb_build_object('id',wb.id,'sector_id',s,'revision',wb.revision,'planning_active',wb.planning_active,'planning_overrides',wb.planning_overrides);
 IF p_category IS NOT NULL THEN
  allowed:=ARRAY['active','cell_id','metric_unit','valid_from','valid_until']||CASE p_category
   WHEN 'capacity' THEN ARRAY['equipeminima','equipeideal','equipemaxima','horasliquidasmes','oee','produtividadepadraounidh','limitesimultaneoferias','coberturaminima','limiteocupacaoseguro','permitirferias','production_basis','team_rate_per_hour','reference_team_size','goal_distribution']
   WHEN 'demand' THEN ARRAY['ano','mes','previsaodemanda','demandaconfirmada','fonte','observacao','considerar']
   WHEN 'scenarios' THEN ARRAY['cenario','ano','mes','disponiveisbase','afastamentosadicionais','temporarios','transferenciasrecebidas','horasextradisponiveis','aumentodemanda']
   WHEN 'routes' THEN ARRAY['produto','familia','operacao','turnopreferencial','tempopadraominunid','produtividadeunidh','perdapadrao','custoopcionalrunid','observacao']
   WHEN 'costs' THEN ARRAY['customediorh','adicionalhe','fonte','custoaplicadorh','custoindividualrh','usarindividual']
   WHEN 'parameters' THEN ARRAY['parametro','valor','unidade','observacao'] END;
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch) x WHERE NOT x=ANY(allowed)) THEN RAISE EXCEPTION 'HR_FORBIDDEN_FIELD'; END IF;
  IF jsonb_typeof(wb.normalized->p_category) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'HR_SOURCE_ROW_NOT_FOUND'; END IF;
  SELECT value INTO source_row FROM jsonb_array_elements(wb.normalized->p_category) WHERE value->>'source_index'=p_source_index::text;
  IF source_row IS NULL OR (SELECT count(*) FROM jsonb_array_elements(wb.normalized->p_category) WHERE value->>'source_index'=p_source_index::text)<>1 THEN RAISE EXCEPTION 'HR_SOURCE_ROW_NOT_FOUND'; END IF;
  old_patch:=coalesce(wb.planning_overrides #> ARRAY[p_category,p_source_index::text],'{}'::jsonb);
  numeric_fields:=ARRAY['equipeminima','equipeideal','equipemaxima','horasliquidasmes','oee','produtividadepadraounidh','limitesimultaneoferias','coberturaminima','limiteocupacaoseguro','ano','previsaodemanda','demandaconfirmada','disponiveisbase','afastamentosadicionais','temporarios','transferenciasrecebidas','horasextradisponiveis','aumentodemanda','tempopadraominunid','produtividadeunidh','perdapadrao','custoopcionalrunid','customediorh','adicionalhe','custoaplicadorh','custoindividualrh','team_rate_per_hour','reference_team_size'];
  integer_fields:=ARRAY['equipeminima','equipeideal','equipemaxima','limitesimultaneoferias','ano','disponiveisbase','afastamentosadicionais','temporarios','transferenciasrecebidas','reference_team_size'];
  FOR k,v IN SELECT key,value FROM jsonb_each(p_patch) LOOP
   -- Null clears a previous override and restores that immutable input.
   IF v='null'::jsonb THEN
    IF k IN('active','goal_distribution') THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
    CONTINUE;
   END IF;
   IF k=ANY(numeric_fields) THEN
    IF jsonb_typeof(v)<>'number' THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
    quantity:=(v #>> '{}')::numeric;
    IF quantity<0 OR quantity>1000000000 OR k=ANY(integer_fields) AND quantity<>trunc(quantity)
     OR k IN('oee','coberturaminima','perdapadrao') AND quantity>1 OR k='ano' AND quantity NOT BETWEEN 1900 AND 2200
     OR k='reference_team_size' AND quantity<1 THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSIF k='active' THEN
    IF jsonb_typeof(v)<>'boolean' THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSIF k='cell_id' THEN
    IF jsonb_typeof(v)<>'string' THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
    SELECT * INTO cell FROM public.cells WHERE id=(v #>> '{}')::uuid AND EXISTS(SELECT 1 FROM public.sector_cells c WHERE c.cell_id=public.cells.id AND c.sector_id=s);
    IF cell.id IS NULL OR NOT private.hr_cell_visible(s,cell.id) THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
   ELSIF k='metric_unit' THEN
    IF jsonb_typeof(v)<>'string' OR v #>> '{}' NOT IN('pieces','sheets','meters','covers','peças','chapas','metros','capas') THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSIF k='production_basis' THEN
    IF jsonb_typeof(v)<>'string' OR v #>> '{}' NOT IN('labor','team') THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSIF k='goal_distribution' THEN
    IF jsonb_typeof(v)<>'string' OR v #>> '{}' NOT IN('collective','equal') THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSIF k IN('valid_from','valid_until') THEN
    IF jsonb_typeof(v)<>'string' OR v #>> '{}' !~ '^\d{4}-\d{2}-\d{2}$' OR ((v #>> '{}')::date)::text IS DISTINCT FROM v #>> '{}' THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSIF k='valor' THEN
    IF jsonb_typeof(v) NOT IN('number','string','boolean') OR length(v::text)>2000 THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   ELSE
    IF jsonb_typeof(v)<>'string' OR length(v #>> '{}')>2000 THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_VALUE'; END IF;
   END IF;
  END LOOP;
  patch:=jsonb_strip_nulls(old_patch||p_patch);
  IF patch->>'metric_unit' IS NOT NULL THEN patch:=patch||jsonb_build_object('metric_unit',CASE patch->>'metric_unit'
   WHEN 'peças' THEN 'pieces' WHEN 'chapas' THEN 'sheets' WHEN 'metros' THEN 'meters' WHEN 'capas' THEN 'covers' ELSE patch->>'metric_unit' END); END IF;
  effective:=source_row||patch;
  IF p_category='capacity' AND effective->>'production_basis'='team' AND (effective->>'team_rate_per_hour' IS NULL
   OR effective->>'reference_team_size' IS NULL OR (effective->>'reference_team_size')::numeric<1) THEN RAISE EXCEPTION 'HR_TEAM_REFERENCE_REQUIRED'; END IF;
  IF effective->>'cell_id' IS NOT NULL AND NOT private.hr_cell_visible(s,(effective->>'cell_id')::uuid) THEN RAISE EXCEPTION 'HR_CELL_OUTSIDE_SCOPE' USING ERRCODE='42501'; END IF;
  IF effective->>'valid_from' IS NOT NULL AND effective->>'valid_until' IS NOT NULL AND (effective->>'valid_until')::date<(effective->>'valid_from')::date THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_WINDOW'; END IF;
  IF p_category='capacity' AND (effective->>'equipeminima')::numeric IS NOT NULL AND (effective->>'equipeideal')::numeric IS NOT NULL AND (effective->>'equipeminima')::numeric>(effective->>'equipeideal')::numeric
   OR p_category='capacity' AND (effective->>'equipemaxima')::numeric IS NOT NULL AND (effective->>'equipeideal')::numeric IS NOT NULL AND (effective->>'equipeideal')::numeric>(effective->>'equipemaxima')::numeric THEN RAISE EXCEPTION 'HR_INVALID_PLANNING_STAFF'; END IF;
  category_overrides:=coalesce(wb.planning_overrides->p_category,'{}'::jsonb)||jsonb_build_object(p_source_index::text,patch);
  wb.planning_overrides:=jsonb_set(wb.planning_overrides,ARRAY[p_category],category_overrides);
 END IF;
 UPDATE private.hr_source_workbooks SET planning_active=coalesce(p_planning_active,wb.planning_active),planning_overrides=wb.planning_overrides,revision=revision+1 WHERE id=wb.id RETURNING * INTO wb;
 INSERT INTO public.hr_workspace_settings(sector_id,revision,updated_at,updated_by) VALUES(s,1,now(),actor)
  ON CONFLICT(sector_id) DO UPDATE SET revision=public.hr_workspace_settings.revision+1,updated_at=now(),updated_by=actor RETURNING revision INTO n;
 result:=jsonb_build_object('id',wb.id,'sector_id',s,'revision',wb.revision,'planning_active',wb.planning_active,'planning_overrides',wb.planning_overrides);
 INSERT INTO private.hr_record_revisions(sector_id,entity,entity_id,revision,actor_id,operation,previous_data,current_data) VALUES(s,'source_workbook',wb.id,wb.revision,actor,'planning_override',previous,result);
 INSERT INTO private.hr_outbox(sector_id,workspace_revision,entity,entity_id,record_revision) VALUES(s,n,'source_workbook',wb.id,wb.revision);
 result:=jsonb_build_object('entity','source_workbook','record',result,'revision',n,'request_id',p_request_id);
 INSERT INTO private.hr_command_receipts VALUES(actor,p_request_id,s,h,result,now());
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION private.hr_update_lsm_planning(uuid,uuid,integer,text,integer,jsonb,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.hr_update_lsm_planning(uuid,uuid,integer,text,integer,jsonb,boolean) TO authenticated;
CREATE FUNCTION public.update_hr_lsm_planning_v1(p_request_id uuid,p_workbook_id uuid,p_expected_revision integer,
 p_category text DEFAULT NULL,p_source_index integer DEFAULT NULL,p_patch jsonb DEFAULT '{}',p_planning_active boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT private.hr_update_lsm_planning(p_request_id,p_workbook_id,p_expected_revision,p_category,p_source_index,p_patch,p_planning_active) $$;
REVOKE ALL ON FUNCTION public.update_hr_lsm_planning_v1(uuid,uuid,integer,text,integer,jsonb,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.update_hr_lsm_planning_v1(uuid,uuid,integer,text,integer,jsonb,boolean) TO authenticated;

-- Extend only verified fragments of the canonical command. Retain all current
-- locks, receipt-purpose checks, legal guards and private projections. Fail the
-- deployment if a prior function changed instead of silently replacing it.
DO $planning$ DECLARE definition text; needle text; replacement text; BEGIN
 SELECT pg_get_functiondef('private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure) INTO definition;
 needle:='calibration_date,valid_from,valid_until,validation_status''';
 replacement:='calibration_date,valid_from,valid_until,validation_status,planning_active,goal_distribution''';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'HR_PLANNING_COMMAND_LINEAGE_CHANGED'; END IF;
 definition:=replace(definition,needle,replacement);
 needle:='''blocking_coverage'',false))'; replacement:='''blocking_coverage'',false,''planning_active'',true,''goal_distribution'',''collective''))';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'HR_PLANNING_COMMAND_LINEAGE_CHANGED'; END IF;
 definition:=replace(definition,needle,replacement);
 needle:='id,name,assumptions,results,input_versions,justification,status'''; replacement:='id,name,assumptions,results,input_versions,justification,status,planning_active''';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'HR_PLANNING_COMMAND_LINEAGE_CHANGED'; END IF;
 definition:=replace(definition,needle,replacement);
 needle:='''input_versions'',''{}''::jsonb,''status'',''draft''))'; replacement:='''input_versions'',''{}''::jsonb,''status'',''draft'',''planning_active'',true))';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'HR_PLANNING_COMMAND_LINEAGE_CHANGED'; END IF;
 definition:=replace(definition,needle,replacement);
 needle:=' allowed:=string_to_array(spec->>''fields'','','');';
 replacement:=needle||E'\n IF p_entity IN(''capacity_model'',''scenario'') AND p_payload ? ''planning_active'' THEN\n  IF NOT private.hr_planning_controls_ready() THEN RAISE EXCEPTION ''HR_PLANNING_CONTROLS_DISABLED''; END IF;\n  IF jsonb_typeof(p_payload->''planning_active'')<>''boolean'' THEN RAISE EXCEPTION ''HR_INVALID_PLANNING_VALUE''; END IF;\n END IF;';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'HR_PLANNING_COMMAND_LINEAGE_CHANGED'; END IF;
 definition:=replace(definition,needle,replacement);
 needle:=' allowed:=string_to_array(spec->>''fields'','','');';
 replacement:=needle||E'\n IF p_entity=''capacity_model'' AND p_payload ? ''goal_distribution'' THEN\n  IF NOT private.hr_planning_controls_ready() THEN RAISE EXCEPTION ''HR_PLANNING_CONTROLS_DISABLED''; END IF;\n  IF jsonb_typeof(p_payload->''goal_distribution'')<>''string'' OR p_payload->>''goal_distribution'' NOT IN(''collective'',''equal'') THEN RAISE EXCEPTION ''HR_INVALID_PLANNING_VALUE''; END IF;\n END IF;';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'HR_PLANNING_COMMAND_LINEAGE_CHANGED'; END IF;
 definition:=replace(definition,needle,replacement);
 needle:=' perms:=private.hr_permissions(s); -- Person/workspace wait is another auth boundary.';
 replacement:=needle||E'\n IF (p_entity IN(''capacity_model'',''scenario'') AND p_payload ? ''planning_active'' OR p_entity=''capacity_model'' AND p_payload ? ''goal_distribution'') AND NOT private.hr_planning_controls_ready() THEN RAISE EXCEPTION ''HR_PLANNING_CONTROLS_DISABLED''; END IF;';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'HR_PLANNING_COMMAND_LINEAGE_CHANGED'; END IF;
 definition:=replace(definition,needle,replacement);
 needle:=' IF p_entity=''scenario'' THEN';
 replacement:=' IF p_entity=''scenario'' AND NOT (old_body IS NOT NULL AND p_operation=''save'' AND p_payload ? ''planning_active'' AND NOT EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) x WHERE x NOT IN(''id'',''planning_active''))) THEN';
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'HR_PLANNING_COMMAND_LINEAGE_CHANGED'; END IF;
 definition:=replace(definition,needle,replacement);
 EXECUTE definition;
 SELECT pg_get_functiondef('private.hr_workspace_snapshot(date,date)'::regprocedure) INTO definition;
 needle:=' IF NOT (perms->>''view_capacity'')::boolean THEN';
 replacement:=E' cfg:=cfg||jsonb_build_object(''planning_controls_enabled'',private.hr_planning_controls_ready());\n'||needle;
 IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'HR_PLANNING_SNAPSHOT_LINEAGE_CHANGED'; END IF;
 definition:=replace(definition,needle,replacement);
 EXECUTE definition;
END $planning$;
