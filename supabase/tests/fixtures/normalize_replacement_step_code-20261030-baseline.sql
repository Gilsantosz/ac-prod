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
$function$

