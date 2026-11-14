-- Painel Edi × PaiLeo na Consulta de Lotes e Pedidos.
--
-- O card "Painel Edi" só reconhecia o texto exato "PAINEL EDI"; os painéis
-- editáveis chegam como "PAINEL PAILEO EDIT ..." e caíam em PaiLeo (embalagem
-- em caixa), deixando Painel Edi sempre em zero. A regra passa a reconhecer
-- PAINEL/PAINÉIS/PAILEO seguido de EDI, EDIT, EDITÁVEL ou EDITÁVEIS, e uma peça
-- reconhecida como Painel Edi deixa de contar como PaiLeo (produtos e
-- embalagens diferentes). As demais categorias não mudam.
--
-- Mesma regra em src/lib/orderConsultationModel.mjs (casos compartilhados em
-- src/lib/consultationCategoryCases.fixture.mjs). Recalcula só as peças e as
-- linhas de arquivo cujo texto cita painel/PaiLeo e "edi" (dezenas de linhas),
-- e invalida a revisão global da consulta para os clientes recarregarem.
-- Não altera roteiro, contagem ou registro produtivo.
-- Revertível por supabase/rollbacks/20261114190000_consultation_painel_edi_paileo_v1.sql
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
DO $patch$
DECLARE
  item record; def text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ($a$('painel_edi','\mpaine(l|is)[\s_-]+edi\M')$a$,
     $b$('painel_edi','(^|[^a-z0-9])(paine(l|is)|paileos?)([^a-z0-9].*)?[^a-z0-9]edi(t|tave(l|is))?([^a-z0-9]|$)')$b$),
    ($a$ END LOOP;$a$,
     $b$ END LOOP;
 IF 'painel_edi'=ANY(categories) THEN categories:=array_remove(categories,'paileo'); END IF;$b$)
  ) AS v(before_text, after_text) LOOP
    def := pg_get_functiondef('private.consultation_features_v2(jsonb)'::regprocedure);
    IF strpos(def, item.after_text) > 0 THEN CONTINUE; END IF; -- já aplicado
    IF (length(def) - length(replace(def, item.before_text, ''))) / length(item.before_text) <> 1 THEN
      RAISE EXCEPTION 'CONSULTATION_PAINEL_EDI_DRIFT: %', item.before_text;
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
  AND private.consultation_fold_v2(coalesce(p.piece_name,'') || ' ' || coalesce(p.description,'')) ~ '(paine|paile).*edi'
  AND c.categories IS DISTINCT FROM f.categories;

-- Linhas do arquivo oficial (peças faltantes): mesma entrada da preparação.
UPDATE private.consultation_source_features_v2 s
SET categories = (SELECT f.categories FROM private.consultation_features_v2(s.body) f)
WHERE private.consultation_fold_v2(coalesce(s.body->>'piece_name','') || ' ' || coalesce(s.body->>'description','')) ~ '(paine|paile).*edi'
  AND s.categories IS DISTINCT FROM (SELECT f.categories FROM private.consultation_features_v2(s.body) f);

SELECT private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');
NOTIFY pgrst, 'reload schema';
COMMIT;
