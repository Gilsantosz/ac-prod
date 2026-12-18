-- Coleta: aceita o código impresso na etiqueta de peça sem etiqueta física.
--
-- O PCP gera para essas peças um código próprio, gravado em production_pieces
-- (piece_uid / traceability_code) e em production_tags (tag_value), e o
-- imprime em Code128, por exemplo MARCENARIA-16033-147418-TAMP18-00002704.
-- A entrada da coleta só aceitava 8 dígitos, então a leitura desse código era
-- recusada com INVALID_CODE_LENGTH.
--
-- Muda só public.normalize_collection_scan_code:
--   * código que começa com MARCENARIA- ou PCP-SEM-ETIQUETA- é aceito inteiro,
--     em maiúsculas, sem espaços e caracteres de controle do leitor, se tiver
--     o formato que o PCP grava (A-Z, 0-9 e hífens, ao menos lote geral, lote
--     do cliente e código da peça depois do prefixo) e no máximo 64
--     caracteres. Com esse prefixo e fora do formato, é recusado: não cai na
--     regra de dígitos.
--   * qualquer outra leitura segue exatamente a regra de 8 dígitos de antes.
--
-- private.ingest_collection_batch_core_v4 e process_production_reading_v2 já
-- chamam esta função e a decisão já casa upper(tag_value / piece_uid /
-- traceability_code) = upper(tag_lida) por índice. O corpo do core v4 não
-- muda, então o selo md5 de private.audit_collection_immediate_release_v1 e
-- as verificações de get_public_collection_release continuam valendo.
-- Mesmo contrato de src/lib/productionScanCode.js.

DO $guard$
BEGIN
  IF to_regprocedure('public.normalize_collection_scan_code(text)') IS NULL THEN
    RAISE EXCEPTION 'normalize_collection_scan_code(text) ausente';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.normalize_collection_scan_code(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE STRICT
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  WITH normalized AS (
    SELECT
      upper(regexp_replace(p_value, '[[:space:][:cntrl:]]', '', 'g')) AS label,
      regexp_replace(p_value, '[^0-9]', '', 'g') AS digits
  )
  SELECT CASE
    WHEN label ~ '^(MARCENARIA|PCP-SEM-ETIQUETA)-' THEN
      CASE
        WHEN length(label) <= 64
         AND label ~ '^(MARCENARIA|PCP-SEM-ETIQUETA)(-[A-Z0-9]+){3,}$'
          THEN label
        ELSE NULL
      END
    WHEN digits ~ '^[0-9]{8}$' THEN digits
    ELSE NULL
  END
  FROM normalized;
$function$;

COMMENT ON FUNCTION public.normalize_collection_scan_code(text) IS
  'Extrai e preserva exatamente oito dígitos ASCII (0-9), ignorando o enquadramento do scanner; rejeita menos ou mais de oito dígitos. Exceção: o código gerado pelo PCP para peça sem etiqueta física (MARCENARIA-... / PCP-SEM-ETIQUETA-...) é aceito inteiro, em maiúsculas, no formato gravado pelo PCP e com até 64 caracteres.';

DO $verify$
BEGIN
  IF public.normalize_collection_scan_code('09950001') IS DISTINCT FROM '09950001'
     OR public.normalize_collection_scan_code(E'\u0002ABC-09906655\r\n') IS DISTINCT FROM '09906655'
     OR public.normalize_collection_scan_code('099500011') IS NOT NULL
     OR public.normalize_collection_scan_code(E' marcenaria-16033-147418-tamp18-00002704\r\n')
        IS DISTINCT FROM 'MARCENARIA-16033-147418-TAMP18-00002704'
     OR public.normalize_collection_scan_code('PCP-SEM-ETIQUETA-15921-146381-REGL-534-1620')
        IS DISTINCT FROM 'PCP-SEM-ETIQUETA-15921-146381-REGL-534-1620'
     OR public.normalize_collection_scan_code('MARCENARIA-16033-147418') IS NOT NULL
     OR public.normalize_collection_scan_code('MARCENARIA-12345678') IS NOT NULL
     OR public.normalize_collection_scan_code('MOVEL-16033-147418-TAMP18-00002704') IS NOT NULL THEN
    RAISE EXCEPTION 'normalize_collection_scan_code: contrato da leitura não confere';
  END IF;
END
$verify$;
