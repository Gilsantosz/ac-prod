-- Índices para buscas por código que hoje leem a tabela inteira (14/11/2026).
--
-- Medido em produção (pg_stat_user_tables desde 04/11 e EXPLAIN das consultas reais):
--
-- 1) production_tags: 21.531 leituras completas da tabela (~48 mil linhas cada).
--    Consultas por "tag_value = código" sem o filtro "active" (por exemplo o
--    gatilho enrich_production_entry_context, que roda a cada lançamento de
--    produção) não podem usar os índices existentes, que são parciais
--    (WHERE active = true) ou por upper(tag_value). O plano atual é Seq Scan.
--    Continua acontecendo: +6 leituras completas em 7 minutos às 20:40 UTC.
--
-- 2) production_pieces: a busca por código exato da Consulta de Pedidos e da
--    Reposição (orderConsultationService / replacementCanonicalService) filtra
--    "traceability_code = x OR machining_side_a ILIKE x OR machining_side_b
--    ILIKE x OR piece_code = x". Para o banco usar índice num OR, todas as
--    quatro condições precisam de índice; hoje só traceability_code tem, então
--    cada busca lê as 62 mil peças (324 ms sem RLS; 4,2 s em média pelo app).
--    ILIKE sem curinga em códigos com letras não usa btree: precisa de trigramas.
--
-- Custo: ~3 MB por índice btree e ~2–4 MB por índice de trigramas; a escrita
-- extra acontece na importação do PCP (inserção das peças), não na coleta, que
-- não altera esses códigos.
--
-- IMPORTANTE: CREATE INDEX CONCURRENTLY não roda dentro de transação. Execute
-- cada comando separadamente (um por vez no editor SQL ou com psql em modo
-- autocommit). Não trava leituras nem escritas durante a criação.
-- Reversão: supabase/rollbacks/20261114210000_piece_code_tag_lookup_indexes_v1.sql

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_production_tags_tag_value_any_v1
  ON public.production_tags USING btree (tag_value);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_production_pieces_piece_code_v1
  ON public.production_pieces USING btree (piece_code)
  WHERE piece_code IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_production_pieces_machining_a_trgm_v1
  ON public.production_pieces USING gin (machining_side_a extensions.gin_trgm_ops)
  WHERE machining_side_a IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_production_pieces_machining_b_trgm_v1
  ON public.production_pieces USING gin (machining_side_b extensions.gin_trgm_ops)
  WHERE machining_side_b IS NOT NULL;
