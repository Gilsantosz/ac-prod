-- Marcador público da coleta: a conferência "etiquetas ativas com 8 dígitos" passava
-- todas as ~46 mil etiquetas pela view protegida por setor (verificação por linha),
-- uma vez por minuto no cron de saúde (~5,5 s, a maior parte do tempo do banco).
-- Agora a tabela base pré-seleciona só as etiquetas que violam a regra, mais uma
-- etiqueta ativa de sonda para manter os erros de contexto (cabeçalho inválido,
-- perfil inativo) exatamente como antes. A view protegida continua decidindo o que
-- o chamador enxerga e o predicado original continua inteiro.
SET LOCAL lock_timeout='3s';
DO $migration$
DECLARE
  fn regprocedure := 'public.get_public_collection_release()'::regprocedure;
  d text := pg_get_functiondef(fn);
  before_meta jsonb;
  marker constant text := E'        WHERE tag.active IS TRUE\n          AND (SELECT CASE';
BEGIN
  IF position('probe.active IS TRUE' in d) > 0 THEN
    RETURN; -- já aplicada
  END IF;
  IF (length(d) - length(replace(d, marker, ''))) / length(marker) <> 1 THEN
    RAISE EXCEPTION 'PUBLIC_MARKER_SOURCE_CHANGED';
  END IF;
  SELECT to_jsonb(p) - 'prosrc' INTO before_meta FROM pg_proc p WHERE p.oid = fn;
  d := replace(d, marker, E'        WHERE tag.active IS TRUE\n'
    || E'          -- Candidatos pela tabela base (só ids); a view protegida decide a visibilidade.\n'
    || E'          AND tag.id = ANY(((SELECT array_agg(candidate.id) FROM (\n'
    || E'            (SELECT probe.id FROM public.production_tags probe\n'
    || E'              WHERE probe.active IS TRUE ORDER BY probe.id LIMIT 1)\n'
    || E'            UNION\n'
    || E'            SELECT raw.id FROM public.production_tags raw\n'
    || E'            WHERE raw.active IS TRUE\n'
    || E'              AND (\n'
    || E'                nullif(btrim(coalesce(raw.barcode_value, \'\')), \'\') IS NOT NULL\n'
    || E'                OR nullif(btrim(coalesce(raw.qr_value, \'\')), \'\') IS NOT NULL\n'
    || E'                OR (\n'
    || E'                  lower(coalesce(raw.tag_type, \'\')) IN (\'barcode\', \'qr\', \'qrcode\')\n'
    || E'                  AND lower(coalesce(raw.tag_format, \'\')) <> \'custom\'\n'
    || E'                )\n'
    || E'              )\n'
    || E'              AND coalesce(\n'
    || E'                nullif(btrim(coalesce(raw.barcode_value, \'\')), \'\'),\n'
    || E'                nullif(btrim(coalesce(raw.qr_value, \'\')), \'\'),\n'
    || E'                btrim(raw.tag_value)\n'
    || E'              ) !~ \'^[0-9]{8}$\'\n'
    || E'          ) candidate))::uuid[])\n'
    || E'          AND (SELECT CASE');
  EXECUTE d;
  IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = fn) IS DISTINCT FROM before_meta THEN
    RAISE EXCEPTION 'PUBLIC_MARKER_METADATA_CHANGED';
  END IF;
END
$migration$;
