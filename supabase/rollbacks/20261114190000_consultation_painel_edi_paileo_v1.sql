-- Reverte supabase/migrations/20261114190000_consultation_painel_edi_paileo_v1.sql:
-- volta a regra antiga de Painel Edi, devolve PaiLeo às mesmas peças e invalida
-- a revisão global da consulta. Idempotente.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
DO $patch$
DECLARE item record; def text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ($a$('painel_edi','(^|[^a-z0-9])(paine(l|is)|paileos?)([^a-z0-9].*)?[^a-z0-9]edi(t|tave(l|is))?([^a-z0-9]|$)')$a$,
     $b$('painel_edi','\mpaine(l|is)[\s_-]+edi\M')$b$),
    ($a$
 IF 'painel_edi'=ANY(categories) THEN categories:=array_remove(categories,'paileo'); END IF;$a$, '')
  ) AS v(before_text, after_text) LOOP
    def := pg_get_functiondef('private.consultation_features_v2(jsonb)'::regprocedure);
    IF strpos(def, item.before_text) > 0 THEN EXECUTE replace(def, item.before_text, item.after_text); END IF;
  END LOOP;
END $patch$;

UPDATE private.consultation_piece_features_v2 c
SET categories = f.categories
FROM public.production_pieces p
CROSS JOIN LATERAL private.consultation_features_v2(to_jsonb(p)) f
WHERE p.id = c.piece_id
  AND private.consultation_fold_v2(coalesce(p.piece_name,'') || ' ' || coalesce(p.description,'')) ~ '(paine|paile).*edi'
  AND c.categories IS DISTINCT FROM f.categories;

UPDATE private.consultation_source_features_v2 s
SET categories = (SELECT f.categories FROM private.consultation_features_v2(s.body) f)
WHERE private.consultation_fold_v2(coalesce(s.body->>'piece_name','') || ' ' || coalesce(s.body->>'description','')) ~ '(paine|paile).*edi'
  AND s.categories IS DISTINCT FROM (SELECT f.categories FROM private.consultation_features_v2(s.body) f);

SELECT private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');
NOTIFY pgrst, 'reload schema';
COMMIT;
