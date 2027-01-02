-- Remove os índices de busca por código. Execute cada comando separadamente
-- (DROP INDEX CONCURRENTLY não roda dentro de transação).
DROP INDEX CONCURRENTLY IF EXISTS public.idx_production_pieces_machining_b_trgm_v1;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_production_pieces_machining_a_trgm_v1;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_production_pieces_piece_code_v1;
DROP INDEX CONCURRENTLY IF EXISTS public.idx_production_tags_tag_value_any_v1;
