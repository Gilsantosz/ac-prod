CREATE OR REPLACE FUNCTION public.parse_pcp_route_tokens(p_route_text text)
 RETURNS text[]
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_route_clean text;
  v_tokens text[];
  v_token text;
  v_stages text[] := '{}'::text[];
  v_ordered text[] := ARRAY['cut', 'edge', 'drill', 'cnc', 'canal', 'maranello', 'portajoias', 'sorrento', 'usi_especial', 'rasgo_freggio', 'joinery', 'separation', 'packaging'];
  v_result text[] := '{}'::text[];
  v_stage text;
BEGIN
  -- Normaliza tokens compostos antes do split
  v_route_clean := UPPER(COALESCE(p_route_text, ''));
  v_route_clean := REPLACE(v_route_clean, 'USI ESPECIAL', 'USIESPECIAL');
  v_route_clean := REPLACE(v_route_clean, 'PORTA JOIAS', 'PORTAJOIAS');
  v_route_clean := REPLACE(v_route_clean, 'RASGO FREGGIO', 'RASGOFREGGIO');

  -- Divide o texto por delimitadores comuns
  v_tokens := regexp_split_to_array(v_route_clean, '[\s,;/+\-]+');
  
  FOREACH v_token IN ARRAY v_tokens LOOP
    v_token := TRIM(v_token);
    IF v_token = 'CORTAR' OR v_token = 'CORTE' THEN
      v_stages := array_append(v_stages, 'cut');
    ELSIF v_token = 'BORDEAR' OR v_token = 'BORDO' OR v_token = 'BORDA' OR v_token = 'EDGE' THEN
      v_stages := array_append(v_stages, 'edge');
    ELSIF v_token = 'FURAR' OR v_token = 'FURAÇÃO' OR v_token = 'DRILL' THEN
      v_stages := array_append(v_stages, 'drill');
    ELSIF v_token = 'USINAGEM' OR v_token = 'CNC' OR v_token = 'USINAR' THEN
      v_stages := array_append(v_stages, 'cnc');
    ELSIF v_token = 'CANAL' OR v_token = 'RASGO' THEN
      v_stages := array_append(v_stages, 'canal');
    ELSIF v_token = 'MARANELLO' THEN
      v_stages := array_append(v_stages, 'maranello');
    ELSIF v_token = 'PORTAJOIAS' THEN
      v_stages := array_append(v_stages, 'portajoias');
    ELSIF v_token = 'SORRENTO' THEN
      v_stages := array_append(v_stages, 'sorrento');
    ELSIF v_token = 'USIESPECIAL' THEN
      v_stages := array_append(v_stages, 'usi_especial');
    ELSIF v_token = 'RASGOFREGGIO' THEN
      v_stages := array_append(v_stages, 'rasgo_freggio');
    ELSIF v_token = 'MARCENARIA' OR v_token = 'JOINERY' THEN
      v_stages := array_append(v_stages, 'joinery');
    END IF;
  END LOOP;

  -- Garante Separação e Embalagem ao final de todas as rotas
  v_stages := array_append(v_stages, 'separation');
  v_stages := array_append(v_stages, 'packaging');

  -- Ordena de forma determinística canônica e remove duplicados
  FOREACH v_stage IN ARRAY v_ordered LOOP
    IF v_stage = ANY(v_stages) THEN
      v_result := array_append(v_result, v_stage);
    END IF;
  END LOOP;

  RETURN v_result;
END;
$function$

