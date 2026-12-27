-- Borda curva na Consulta de Lotes e Pedidos: peça que leva fita na borda curva aparece
-- como Marcenaria especial.
--
-- A coladeira não borda a curva. No painel curvo, no canto curvo e no painel porta-joias
-- a fita (B1) da borda curva é aplicada na Marcenaria, mesmo sem Marcenaria no roteiro
-- (os roteiros reais são corte > bordo > usinagem especial / porta-joias / furação).
-- Essas peças apareciam "Sem destaque especial". Agora recebem a marca "borda_curva",
-- que entra no agrupamento de Marcenaria como os demais produtos especiais.
--
-- Regra (mesma de src/lib/orderConsultationModel.mjs; casos compartilhados em
-- src/lib/consultationCategoryCases.fixture.mjs, CURVED_EDGE_CATEGORY_CASES):
--   * nome com "painel porta joias", ou com a palavra curvo/curva;
--   * em "CN- CURVO ..." a palavra é o nome do módulo: só conta a peça que também diz
--     arredondada/arr/curva (a travessa vertical do módulo é reta);
--   * e o roteiro tem Bordo. O arquivo do Promob não traz a fita por lado, então
--     "a peça leva fita" é lido pelo Bordo no roteiro.
-- Só agrupamento de consulta: não altera roteiro, contagem, baixa nem registro produtivo.
-- Recalcula só as peças e linhas de arquivo cujo texto cita curv/porta joia (centenas)
-- e invalida a revisão global da consulta para os clientes recarregarem.
-- Revertível por supabase/rollbacks/20261222213000_consultation_borda_curva_marcenaria_v1.sql
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
DO $patch$
DECLARE
  item record; def text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ($a$ IF 'painel_edi'=ANY(categories) THEN categories:=array_remove(categories,'paileo'); END IF;$a$,
     $b$ IF 'painel_edi'=ANY(categories) THEN categories:=array_remove(categories,'paileo'); END IF;
 IF (txt~'(^|[^a-z0-9])paine(l|is)[^a-z0-9]+porta[^a-z0-9]*joias?([^a-z0-9]|$)'
   OR regexp_replace(txt,'(^|[^a-z0-9])cn[^a-z0-9]*curv[oa]s?([^a-z0-9]|$)',' ','g')~'(^|[^a-z0-9])curv[oa]s?([^a-z0-9]|$)'
   OR (txt~'(^|[^a-z0-9])cn[^a-z0-9]*curv[oa]s?([^a-z0-9]|$)'
    AND regexp_replace(txt,'(^|[^a-z0-9])cn[^a-z0-9]*curv[oa]s?([^a-z0-9]|$)',' ','g')~'(^|[^a-z0-9])(arredondad[oa]s?|arr)([^a-z0-9]|$)'))
  AND (EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(nullif(p->'route_steps','null'),'[]')) s WHERE private.consultation_step_v2(s)='edge')
   OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(nullif(p->'completed_steps','null'),'[]')) s WHERE private.consultation_step_v2(s)='edge')
   OR private.consultation_step_v2(p->>'current_stage')='edge')
 THEN categories:=array_append(categories,'borda_curva'); END IF;$b$),
    ($a$OR categories && ARRAY['tamburato','sorrento','pivotante','mao_francesa','gallardo','maranello','regua','paileo','painel_edi']$a$,
     $b$OR categories && ARRAY['tamburato','sorrento','pivotante','mao_francesa','gallardo','maranello','regua','paileo','painel_edi','borda_curva']$b$)
  ) AS v(before_text, after_text) LOOP
    def := pg_get_functiondef('private.consultation_features_v2(jsonb)'::regprocedure);
    IF strpos(def, item.after_text) > 0 THEN CONTINUE; END IF; -- já aplicado
    IF (length(def) - length(replace(def, item.before_text, ''))) / length(item.before_text) <> 1 THEN
      RAISE EXCEPTION 'CONSULTATION_BORDA_CURVA_DRIFT: %', item.before_text;
    END IF;
    EXECUTE replace(def, item.before_text, item.after_text);
  END LOOP;
END $patch$;

-- Peças físicas: mesma entrada do gatilho (linha inteira de production_pieces).
UPDATE private.consultation_piece_features_v2 c
SET categories = f.categories
FROM public.production_pieces p
CROSS JOIN LATERAL private.consultation_features_v2(to_jsonb(p)) f
WHERE p.id = c.piece_id
  AND private.consultation_fold_v2(coalesce(p.piece_name,'') || ' ' || coalesce(p.description,'')) ~ 'curv|porta[^a-z0-9]*joia'
  AND c.categories IS DISTINCT FROM f.categories;

-- Linhas do arquivo oficial (peças faltantes): mesma entrada da preparação.
UPDATE private.consultation_source_features_v2 s
SET categories = (SELECT f.categories FROM private.consultation_features_v2(s.body) f)
WHERE private.consultation_fold_v2(coalesce(s.body->>'piece_name','') || ' ' || coalesce(s.body->>'description','')) ~ 'curv|porta[^a-z0-9]*joia'
  AND s.categories IS DISTINCT FROM (SELECT f.categories FROM private.consultation_features_v2(s.body) f);

SELECT private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');
NOTIFY pgrst, 'reload schema';
COMMIT;
