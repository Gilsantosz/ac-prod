-- Desfaz 20261106190000: volta a varrer todas as etiquetas ativas pela view protegida.
DO $rollback$
DECLARE
  fn regprocedure := 'public.get_public_collection_release()'::regprocedure;
  d text := pg_get_functiondef(fn);
BEGIN
  IF position('probe.active IS TRUE' in d) = 0 THEN
    RETURN;
  END IF;
  d := regexp_replace(d,
    E'          -- Candidatos pela tabela base \\(só ids\\); a view protegida decide a visibilidade\\.\\n          AND tag\\.id = ANY\\(.*?\\) candidate\\)\\)::uuid\\[\\]\\)\\n',
    '', 's');
  IF position('probe.active IS TRUE' in d) > 0 THEN
    RAISE EXCEPTION 'PUBLIC_MARKER_ROLLBACK_INCOMPLETE';
  END IF;
  EXECUTE d;
END
$rollback$;
