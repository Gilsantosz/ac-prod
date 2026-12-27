-- Reverte supabase/migrations/20261222213000_consultation_borda_curva_marcenaria_v1.sql:
-- tira a marca "borda_curva" da regra, devolve as mesmas peças a "sem destaque" e
-- invalida a revisão global da consulta. Idempotente.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
DO $patch$
DECLARE item record; def text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ($a$
 IF (txt~'(^|[^a-z0-9])paine(l|is)[^a-z0-9]+porta[^a-z0-9]*joias?([^a-z0-9]|$)'
   OR regexp_replace(txt,'(^|[^a-z0-9])cn[^a-z0-9]*curv[oa]s?([^a-z0-9]|$)',' ','g')~'(^|[^a-z0-9])curv[oa]s?([^a-z0-9]|$)'
   OR (txt~'(^|[^a-z0-9])cn[^a-z0-9]*curv[oa]s?([^a-z0-9]|$)'
    AND regexp_replace(txt,'(^|[^a-z0-9])cn[^a-z0-9]*curv[oa]s?([^a-z0-9]|$)',' ','g')~'(^|[^a-z0-9])(arredondad[oa]s?|arr)([^a-z0-9]|$)'))
  AND (EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(nullif(p->'route_steps','null'),'[]')) s WHERE private.consultation_step_v2(s)='edge')
   OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(nullif(p->'completed_steps','null'),'[]')) s WHERE private.consultation_step_v2(s)='edge')
   OR private.consultation_step_v2(p->>'current_stage')='edge')
 THEN categories:=array_append(categories,'borda_curva'); END IF;$a$, ''),
    ($a$OR categories && ARRAY['tamburato','sorrento','pivotante','mao_francesa','gallardo','maranello','regua','paileo','painel_edi','borda_curva']$a$,
     $b$OR categories && ARRAY['tamburato','sorrento','pivotante','mao_francesa','gallardo','maranello','regua','paileo','painel_edi']$b$)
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
  AND private.consultation_fold_v2(coalesce(p.piece_name,'') || ' ' || coalesce(p.description,'')) ~ 'curv|porta[^a-z0-9]*joia'
  AND c.categories IS DISTINCT FROM f.categories;

UPDATE private.consultation_source_features_v2 s
SET categories = (SELECT f.categories FROM private.consultation_features_v2(s.body) f)
WHERE private.consultation_fold_v2(coalesce(s.body->>'piece_name','') || ' ' || coalesce(s.body->>'description','')) ~ 'curv|porta[^a-z0-9]*joia'
  AND s.categories IS DISTINCT FROM (SELECT f.categories FROM private.consultation_features_v2(s.body) f);

SELECT private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');
NOTIFY pgrst, 'reload schema';
COMMIT;
