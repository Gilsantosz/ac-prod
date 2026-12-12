-- Volta a entrada da coleta a aceitar somente 8 dígitos (definição de
-- 20260906150000). Leituras MARCENARIA- já gravadas continuam no histórico;
-- novas passam a ser recusadas com INVALID_CODE_LENGTH.
CREATE OR REPLACE FUNCTION public.normalize_collection_scan_code(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE STRICT
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  WITH normalized AS (
    SELECT regexp_replace(p_value, '[^0-9]', '', 'g') AS digits
  )
  SELECT CASE
    WHEN digits ~ '^[0-9]{8}$' THEN digits
    ELSE NULL
  END
  FROM normalized;
$function$;

COMMENT ON FUNCTION public.normalize_collection_scan_code(text) IS
  'Extrai e preserva exatamente oito dígitos ASCII (0-9), ignorando o enquadramento do scanner; rejeita menos ou mais de oito dígitos.';
