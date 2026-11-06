DROP TRIGGER IF EXISTS piece_search_index_insert_v1 ON public.production_pieces;
DROP TRIGGER IF EXISTS piece_search_index_update_v1 ON public.production_pieces;
DROP FUNCTION IF EXISTS private.mobile_piece_search_candidates_v1(text);
DROP FUNCTION IF EXISTS private.piece_search_index_row_v1();
DROP FUNCTION IF EXISTS private.piece_search_index_sync_v1();
DROP TABLE IF EXISTS private.piece_search_index_v1;
DROP FUNCTION IF EXISTS private.piece_search_text_v1(public.production_pieces);
