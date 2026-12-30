-- Reversão de 20261230130000. As células com a marca do setor ("Corte ‹CS›") continuam como estão: tirar a
-- marca repetiria o nome do outro setor. As telas anteriores mostram o nome com a marca.
DROP TRIGGER IF EXISTS aa_cell_sector_name_v1 ON public.cells;
DROP FUNCTION IF EXISTS private.cell_sector_name_v1();

CREATE OR REPLACE FUNCTION public.canonical_production_stage_name(p_value text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
declare
  v_normalized text := public.normalize_production_name(p_value);
begin
  return case
    when v_normalized in ('corte', 'cut', 'cutting') then 'cut'
    when v_normalized in ('borda', 'bordo', 'edge', 'edging') then 'edge'
    when v_normalized in ('fura', 'furacao', 'furadeira', 'drill', 'drilling') then 'drill'
    when v_normalized in ('usinagem', 'usinagemcnc', 'cnc') then 'cnc'
    when v_normalized in ('marcenaria', 'joinery') then 'joinery'
    when v_normalized in ('separacao', 'separation') then 'separation'
    when v_normalized in ('embalagem', 'packaging') then 'packaging'
    when v_normalized in ('expedicao', 'shipping') then 'shipping'
    else null
  end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.canonical_stage_label(p_stage text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_str text := LOWER(TRIM(COALESCE(p_stage, '')));
BEGIN
  IF v_str IN ('cut', 'corte') THEN RETURN 'Corte'; END IF;
  IF v_str IN ('edge', 'borda', 'bordo') THEN RETURN 'Borda'; END IF;
  IF v_str IN ('drill', 'furacao', 'furação') THEN RETURN 'Furação'; END IF;
  IF v_str IN ('cnc', 'usinagem cnc', 'usinagem') THEN RETURN 'Usinagem CNC'; END IF;
  IF v_str IN ('joinery', 'marcenaria') THEN RETURN 'Marcenaria'; END IF;
  IF v_str IN ('separation', 'separacao', 'separação') THEN RETURN 'Separação'; END IF;
  IF v_str IN ('packaging', 'embalagem') THEN RETURN 'Embalagem'; END IF;
  IF v_str IN ('shipping', 'expedicao', 'expedição') THEN RETURN 'Expedição'; END IF;
  IF v_str IN ('created', 'criada') THEN RETURN 'Criada'; END IF;
  IF v_str IN ('completed', 'concluida', 'concluída') THEN RETURN 'Concluída'; END IF;
  RETURN INITCAP(v_str);
END;
$function$;

CREATE OR REPLACE FUNCTION private.consultation_step_v2(value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT CASE replace(replace(regexp_replace(btrim(private.consultation_fold_v2(value)),'\s+','_','g'),'_',''),'-','')
 WHEN 'corte' THEN 'cut' WHEN 'cutting' THEN 'cut' WHEN 'borda' THEN 'edge' WHEN 'bordo' THEN 'edge' WHEN 'edging' THEN 'edge'
 WHEN 'drilling' THEN 'drill' WHEN 'fura' THEN 'drill' WHEN 'furacao' THEN 'drill' WHEN 'furadeira' THEN 'drill'
 WHEN 'usinagem' THEN 'cnc' WHEN 'usinagemcnc' THEN 'cnc' WHEN 'marcenaria' THEN 'joinery'
 WHEN 'separacao' THEN 'separation' WHEN 'packing' THEN 'packaging' WHEN 'embalagem' THEN 'packaging'
 WHEN 'dispatch' THEN 'shipping' WHEN 'expedition' THEN 'shipping' WHEN 'expedicao' THEN 'shipping'
 ELSE regexp_replace(btrim(private.consultation_fold_v2(value)),'\s+','_','g') END
$function$;

CREATE OR REPLACE FUNCTION public.normalize_replacement_step_code(p_value text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_value text := lower(trim(COALESCE(p_value, '')));
  v_code text;
BEGIN
  IF v_value = '' THEN RETURN NULL; END IF;

  SELECT rs.code
  INTO v_code
  FROM public.routing_steps rs
  WHERE lower(rs.code) = v_value OR lower(rs.name) = v_value
  ORDER BY rs.sequence NULLS LAST
  LIMIT 1;

  IF v_code IS NOT NULL THEN RETURN v_code; END IF;

  RETURN CASE
    WHEN v_value IN ('corte', 'cut') THEN 'cut'
    WHEN v_value IN ('borda', 'bordo', 'edge') THEN 'edge'
    WHEN v_value IN ('usinagem', 'cnc') THEN 'cnc'
    WHEN v_value IN ('furação', 'furacao', 'drill') THEN 'drill'
    WHEN v_value IN ('marcenaria', 'joinery') THEN 'joinery'
    WHEN v_value IN ('separação', 'separacao', 'separation') THEN 'separation'
    WHEN v_value IN ('embalagem', 'packaging') THEN 'packaging'
    WHEN v_value IN ('expedição', 'expedicao', 'shipping') THEN 'shipping'
    ELSE regexp_replace(v_value, '[^a-z0-9_]+', '_', 'g')
  END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.normalize_route_step_code(p_value text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_value text := lower(btrim(COALESCE(p_value, ''))); v_code text;
BEGIN
  IF v_value = '' THEN RETURN NULL; END IF;
  SELECT step.code INTO v_code FROM public.routing_steps step
  WHERE step.active IS DISTINCT FROM false AND (lower(btrim(step.code)) = v_value OR lower(btrim(step.name)) = v_value)
  ORDER BY step.sequence NULLS LAST, step.created_at LIMIT 1;
  RETURN COALESCE(v_code, CASE
      WHEN v_value IN ('borda', 'bordo') THEN 'edge'
      WHEN v_value IN ('usinagem', 'usinagem cnc') THEN 'cnc'
      WHEN v_value IN ('furacao', 'furação') THEN 'drill'
      WHEN v_value = 'corte' THEN 'cut'
      WHEN v_value = 'marcenaria' THEN 'joinery'
      WHEN v_value IN ('separacao', 'separação') THEN 'separation'
      WHEN v_value = 'embalagem' THEN 'packaging'
      ELSE v_value END);
END; $function$;

CREATE OR REPLACE FUNCTION public.piece_requires_step(p_source_lot_item_id uuid, p_step_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_item record;
  v_clean_step text := lower(p_step_name);
BEGIN
  SELECT * INTO v_item FROM sector_workspace.lot_items WHERE id = p_source_lot_item_id;
  IF NOT FOUND THEN
    RETURN true; -- fallback
  END IF;

  IF v_clean_step = 'corte' THEN
    RETURN COALESCE(v_item.requires_cut, true);
  ELSIF v_clean_step = 'bordo' OR v_clean_step = 'bordeamento' THEN
    RETURN COALESCE(v_item.requires_edge, false);
  ELSIF v_clean_step = 'usinagem' THEN
    RETURN COALESCE(v_item.requires_cnc, false);
  ELSIF v_clean_step = 'marcenaria' THEN
    RETURN COALESCE(v_item.requires_joinery, false);
  ELSIF v_clean_step = 'separação' OR v_clean_step = 'separacao' THEN
    RETURN COALESCE(v_item.requires_separation, true);
  ELSIF v_clean_step = 'embalagem' THEN
    RETURN COALESCE(v_item.requires_packaging, true);
  ELSIF v_clean_step = 'expedição' OR v_clean_step = 'expedicao' THEN
    RETURN COALESCE(v_item.requires_shipping, true);
  ELSE
    RETURN true; -- Qualquer outra etapa é considerada requerida por padrão
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.replacement_cell_matches_step(p_cell_name text, p_step_code text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN p_cell_name IS NULL OR p_step_code IS NULL THEN false
    WHEN p_step_code = 'cut' THEN lower(trim(p_cell_name)) = 'corte'
    WHEN p_step_code = 'edge' THEN lower(trim(p_cell_name)) IN ('borda', 'bordo')
    WHEN p_step_code IN ('cnc', 'drill', 'canal', 'maranello', 'portajoias', 'sorrento', 'usi_especial', 'rasgo_freggio')
      THEN lower(trim(p_cell_name)) = 'usinagem'
    WHEN p_step_code = 'joinery' THEN lower(trim(p_cell_name)) = 'marcenaria'
    WHEN p_step_code = 'packaging' THEN lower(trim(p_cell_name)) = 'embalagem'
    WHEN p_step_code = 'shipping' THEN lower(trim(p_cell_name)) = 'expedição'
    ELSE EXISTS (
      SELECT 1
      FROM public.routing_steps rs
      WHERE rs.code = p_step_code
        AND lower(trim(rs.name)) = lower(trim(p_cell_name))
    )
  END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_collection_step_code(p_cell_id uuid, p_cell_name text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_code text; v_name text := btrim(COALESCE(p_cell_name, ''));
BEGIN
  SELECT step.code INTO v_code FROM public.routing_steps step
  WHERE step.active IS DISTINCT FROM false AND ((p_cell_id IS NOT NULL AND step.cell_id = p_cell_id) OR lower(btrim(step.code)) = lower(v_name) OR lower(btrim(step.name)) = lower(v_name))
  ORDER BY CASE WHEN p_cell_id IS NOT NULL AND step.cell_id = p_cell_id THEN 0 ELSE 1 END, step.sequence NULLS LAST LIMIT 1;
  RETURN COALESCE(v_code, public.normalize_route_step_code(v_name));
END; $function$;

CREATE OR REPLACE FUNCTION public.resolve_production_stage_for_cell(p_cell_id uuid DEFAULT NULL::uuid, p_cell_name text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_normalized text := public.normalize_production_name(p_cell_name);
  v_step_code text;
begin
  if p_cell_id is not null then
    select step.code
      into v_step_code
    from public.routing_steps step
    where step.cell_id = p_cell_id
      and coalesce(step.active, true)
    order by step.sequence nulls last
    limit 1;

    if v_step_code is not null then
      return v_step_code;
    end if;
  end if;

  select step.code
    into v_step_code
  from public.routing_steps step
  where coalesce(step.active, true)
    and (
      public.normalize_production_name(step.code) = v_normalized
      or public.normalize_production_name(step.name) = v_normalized
    )
  order by step.sequence nulls last
  limit 1;

  return coalesce(v_step_code, public.canonical_production_stage_name(p_cell_name));
end;
$function$;

CREATE OR REPLACE FUNCTION private.manual_report_supervisor_defaults(p_sector uuid, p_date date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 WITH options AS (
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'shift',NULL) ORDER BY p.name,p.id),'[]'::jsonb) value
  FROM public.profiles p JOIN public.sector_profiles sp ON sp.profile_id=p.id AND sp.sector_id=p_sector
  WHERE p.active AND p.role IN ('admin','manager','supervisor') AND nullif(btrim(p.name),'') IS NOT NULL
 ), defaults AS (
  SELECT shift_name,last_report.productive_date,last_report.supervisor FROM unnest(ARRAY['1º Turno','2º Turno','3º Turno']) shift_name
  JOIN LATERAL (
   SELECT r.productive_date,r.body->'supervisors'->>shift_name supervisor FROM private.manual_daily_reports r
   WHERE r.sector_id=p_sector AND r.productive_date<=p_date AND nullif(btrim(r.body->'supervisors'->>shift_name),'') IS NOT NULL
    AND (EXISTS(SELECT 1 FROM jsonb_array_elements(r.body->'rows') row_body
      WHERE row_body->'values'->>shift_name IS NOT NULL AND row_body->'values'->>shift_name<>'')
     OR EXISTS(SELECT 1 FROM jsonb_array_elements(r.body->'absences') absence WHERE absence->>'shift'=shift_name))
   ORDER BY r.productive_date DESC LIMIT 1
  ) last_report ON true
 )
 SELECT jsonb_build_object('supervisors',(SELECT value FROM options),
  'supervisor_defaults',coalesce((SELECT jsonb_object_agg(shift_name,supervisor) FROM defaults),'{}'::jsonb),
  'supervisor_default_dates',coalesce((SELECT jsonb_object_agg(shift_name,productive_date) FROM defaults),'{}'::jsonb))
$function$;
DROP TABLE IF EXISTS private.manual_daily_report_fixed_sectors;

CREATE OR REPLACE FUNCTION private.report_person_cell_key(value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
 select case private.report_person_text_key(value)
 when 'seccionadora' then 'corte' when 'seccionadoras' then 'corte'
 when 'coladeira' then 'bordo' when 'coladeiras' then 'bordo' when 'borda' then 'bordo'
 when 'usinagem' then 'usinagemcnc' when 'cnc' then 'usinagemcnc' when 'furadeira' then 'furacao'
 else private.report_person_text_key(value) end
$function$;

DO $do$
DECLARE target regprocedure := to_regprocedure('private.registered_absence_projection_v1(uuid,date,boolean)'); current_sql text;
BEGIN
  IF target IS NULL THEN RETURN; END IF;
  current_sql := pg_get_functiondef(target);
  IF position($new$lower(cc.name)=lower(v.cell_label)$new$ IN current_sql) > 0 THEN RETURN; END IF;
  IF position($old$lower(regexp_replace(cc.name,'\s*‹[^‹›]*›','','g'))=lower(regexp_replace(v.cell_label,'\s*‹[^‹›]*›','','g'))$old$ IN current_sql) = 0 THEN RAISE EXCEPTION 'ABSENCE_PROJECTION_CHANGED'; END IF;
  EXECUTE replace(current_sql, $old$lower(regexp_replace(cc.name,'\s*‹[^‹›]*›','','g'))=lower(regexp_replace(v.cell_label,'\s*‹[^‹›]*›','','g'))$old$, $new$lower(cc.name)=lower(v.cell_label)$new$);
END $do$;
