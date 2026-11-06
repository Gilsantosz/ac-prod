-- Busca de peças no celular: índice de texto normalizado por peça (pg_trgm).
-- A busca por texto fazia RLS e normalização em todas as ~46 mil peças a cada chamada
-- (6,8–8,8 s em produção). Esta tabela guarda exatamente o mesmo texto que a função usava
-- no filtro amplo, mantida por gatilho só quando os campos de busca mudam.
SET LOCAL lock_timeout='3s';
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

CREATE TABLE private.piece_search_index_v1 (
  piece_id uuid PRIMARY KEY REFERENCES public.production_pieces(id) ON DELETE CASCADE,
  search_text text NOT NULL
);
ALTER TABLE private.piece_search_index_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.piece_search_index_v1 FROM PUBLIC, anon, authenticated;

-- Mesma expressão do filtro amplo de public.search_mobile_pieces_v1.
CREATE FUNCTION private.piece_search_text_v1(p public.production_pieces) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT private.mobile_piece_search_normalize_v1(concat_ws(' ',
    p.piece_uid,p.traceability_code,p.piece_code,p.piece_name,p.description,p.environment,p.material,p.color,
    p.machining_side_a,p.machining_side_b,p.machining_code,p.general_lot_code,p.order_number,p.customer_name,
    p.length::text,p.width::text,p.height::text,p.thickness::text))
$$;

CREATE FUNCTION private.piece_search_index_sync_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  INSERT INTO private.piece_search_index_v1(piece_id, search_text)
  SELECT n.id, private.piece_search_text_v1(n) FROM new_rows n
  ON CONFLICT (piece_id) DO UPDATE SET search_text = excluded.search_text
  WHERE private.piece_search_index_v1.search_text IS DISTINCT FROM excluded.search_text;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.piece_search_index_sync_v1() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER piece_search_index_insert_v1 AFTER INSERT ON public.production_pieces
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION private.piece_search_index_sync_v1();
-- Atualizações da coleta (etapas, situação) não tocam estas colunas e não disparam o gatilho.
CREATE FUNCTION private.piece_search_index_row_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  INSERT INTO private.piece_search_index_v1(piece_id, search_text) VALUES (NEW.id, private.piece_search_text_v1(NEW))
  ON CONFLICT (piece_id) DO UPDATE SET search_text = excluded.search_text
  WHERE private.piece_search_index_v1.search_text IS DISTINCT FROM excluded.search_text;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.piece_search_index_row_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER piece_search_index_update_v1 AFTER UPDATE OF
  piece_uid,traceability_code,piece_code,piece_name,description,environment,material,color,
  machining_side_a,machining_side_b,machining_code,general_lot_code,order_number,customer_name,
  length,width,height,thickness ON public.production_pieces
  FOR EACH ROW EXECUTE FUNCTION private.piece_search_index_row_v1();

INSERT INTO private.piece_search_index_v1(piece_id, search_text)
SELECT p.id, private.piece_search_text_v1(p) FROM public.production_pieces p;

CREATE INDEX piece_search_index_trgm_v1 ON private.piece_search_index_v1 USING gin (search_text extensions.gin_trgm_ops);

-- Superconjunto de peças candidatas para um termo já normalizado. Só ids: a busca continua
-- lendo public.production_pieces com a RLS do usuário e conferindo todos os termos.
-- NULL (sem restrição) quando o termo é amplo demais para ganhar algo.
CREATE FUNCTION private.mobile_piece_search_candidates_v1(p_needle text) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE pattern text; ids uuid[];
BEGIN
  IF p_needle IS NULL OR p_needle = '' THEN RETURN NULL; END IF;
  pattern := '%' || replace(replace(replace(p_needle, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  WITH lots AS (
    SELECT l.id FROM public.production_lots l
    WHERE strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',l.lot_code,l.general_lot_code,l.order_number,l.customer_name)),p_needle)>0
  ), batches AS (
    SELECT b.id FROM public.promob_import_batches b
    WHERE strpos(private.mobile_piece_search_normalize_v1(b.general_lot_code),p_needle)>0
  ), orders AS (
    SELECT o.id FROM public.production_orders o
    WHERE strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',o.order_number,o.order_code,o.customer_order_number,
      o.system_order_number,o.customer_name,o.customer_legal_name,o.customer_trade_name)),p_needle)>0
  ), candidates AS (
    SELECT s.piece_id AS id FROM private.piece_search_index_v1 s WHERE s.search_text LIKE pattern
    UNION SELECT p.id FROM public.production_pieces p
      WHERE p.lot_id IN (SELECT l.id FROM public.production_lots l
        WHERE l.id IN (SELECT id FROM lots) OR l.pcp_import_batch_id IN (SELECT id FROM batches)
           OR coalesce(l.production_order_id, l.order_id) IN (SELECT id FROM orders))
    UNION SELECT p.id FROM public.production_pieces p WHERE p.production_order_id IN (SELECT id FROM orders)
    UNION SELECT p.id FROM public.production_pieces p WHERE p.pcp_import_batch_id IN (SELECT id FROM batches)
  )
  SELECT array_agg(id) INTO ids FROM (SELECT id FROM candidates LIMIT 20001) c;
  IF coalesce(cardinality(ids), 0) > 20000 THEN RETURN NULL; END IF;
  RETURN coalesce(ids, '{}'::uuid[]);
END $$;
REVOKE ALL ON FUNCTION private.mobile_piece_search_candidates_v1(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.mobile_piece_search_candidates_v1(text) TO authenticated;
