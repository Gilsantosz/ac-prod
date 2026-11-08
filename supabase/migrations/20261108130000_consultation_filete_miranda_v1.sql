-- Card "Filete Miranda" na Consulta de Lotes e Pedidos.
-- Acrescenta a categoria às mesmas regras textuais das demais (nome/descrição
-- da peça), aos totais do resumo e ao filtro por categoria, e recalcula só as
-- peças já classificadas que mencionam filete + Miranda. Não altera roteiro,
-- contagem ou registro produtivo.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
DO $patch$
DECLARE
  item record; def text; patched text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('private.consultation_features_v2(jsonb)'::regprocedure,
     $a$('painel_edi','\mpaine(l|is)[\s_-]+edi\M')) rules(code,pattern)$a$,
     $b$('painel_edi','\mpaine(l|is)[\s_-]+edi\M'),('filete_miranda','\mfiletes?\M.*\mmiranda\M')) rules(code,pattern)$b$),
    ('private.consultation_summary_v2(text,uuid,boolean)'::regprocedure,
     $a$'mao_amiga','large','joinery'$a$, $b$'mao_amiga','filete_miranda','large','joinery'$b$),
    ('private.consultation_initial_all_v2(text,uuid,integer)'::regprocedure,
     $a$'mao_amiga','large','joinery'$a$, $b$'mao_amiga','filete_miranda','large','joinery'$b$),
    ('private.consultation_matches_v2(jsonb,text[],text,boolean,jsonb)'::regprocedure,
     $a$'mao_amiga','gallardo'$a$, $b$'mao_amiga','filete_miranda','gallardo'$b$)
  ) AS v(fn, before_text, after_text) LOOP
    def := pg_get_functiondef(item.fn);
    IF strpos(def, item.after_text) > 0 THEN CONTINUE; END IF; -- já aplicado
    IF (length(def) - length(replace(def, item.before_text, ''))) / length(item.before_text) <> 1 THEN
      RAISE EXCEPTION 'CONSULTATION_FILETE_MIRANDA_DRIFT: %', item.fn;
    END IF;
    patched := replace(def, item.before_text, item.after_text);
    EXECUTE patched;
  END LOOP;
END $patch$;

UPDATE private.consultation_piece_features_v2 c
SET categories = array_append(c.categories, 'filete_miranda')
FROM public.production_pieces p
WHERE p.id = c.piece_id
  AND NOT ('filete_miranda' = ANY(c.categories))
  AND private.consultation_fold_v2(coalesce(p.piece_name,'') || ' ' || coalesce(p.description,'')) ~ '\mfiletes?\M.*\mmiranda\M';
NOTIFY pgrst, 'reload schema';
COMMIT;
