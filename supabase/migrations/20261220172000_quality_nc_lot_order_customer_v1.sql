-- NC da coleta sem lote, pedido e cliente (teste de usabilidade de 20/12/2026, P-06).
--
-- Sintoma: a NC criada ao reprovar uma peça na coleta ficava com lot_code, order_number e
-- customer_name vazios, e a busca em Qualidade -> Não Conformidades não a achava pelo lote,
-- pedido ou cliente. A reprovação copia esses campos da peça, mas a peça importada pelo PCP
-- guarda só lot_id e production_order_id.
--
-- Correção: um gatilho na NC completa lote, pedido, cliente e ambiente a partir da peça, do lote
-- e do pedido, do mesmo jeito que enrich_replacement_order_context já faz na ordem de reposição.
-- Só preenche o que está vazio. As NCs antigas com esses campos vazios são completadas uma vez.

CREATE OR REPLACE FUNCTION public.enrich_quality_nonconformity_context()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_piece public.production_pieces%ROWTYPE;
  v_lot public.production_lots%ROWTYPE;
  v_order public.production_orders%ROWTYPE;
BEGIN
  IF NEW.piece_id IS NULL AND NEW.lot_id IS NULL AND NEW.production_order_id IS NULL THEN RETURN NEW; END IF;
  IF NULLIF(NEW.lot_code, '') IS NOT NULL AND NULLIF(NEW.order_number, '') IS NOT NULL
     AND NULLIF(NEW.customer_name, '') IS NOT NULL THEN RETURN NEW; END IF;

  IF NEW.piece_id IS NOT NULL THEN
    SELECT * INTO v_piece FROM sector_workspace.production_pieces WHERE id = NEW.piece_id;
  END IF;
  SELECT * INTO v_lot FROM sector_workspace.production_lots WHERE id = COALESCE(NEW.lot_id, v_piece.lot_id);
  SELECT * INTO v_order FROM sector_workspace.production_orders
  WHERE id = COALESCE(NEW.production_order_id, v_piece.production_order_id, v_lot.production_order_id, v_lot.order_id);

  NEW.lot_id := COALESCE(NEW.lot_id, v_piece.lot_id);
  NEW.production_order_id := COALESCE(NEW.production_order_id, v_piece.production_order_id,
                                      v_lot.production_order_id, v_lot.order_id);
  NEW.lot_code := COALESCE(NULLIF(NEW.lot_code, ''), NULLIF(v_piece.lot_code, ''), v_lot.lot_code);
  NEW.order_number := COALESCE(NULLIF(NEW.order_number, ''), NULLIF(v_piece.order_number, ''),
                               NULLIF(v_order.order_number, ''), v_order.order_code, NULLIF(v_lot.order_number, ''));
  NEW.customer_name := COALESCE(NULLIF(NEW.customer_name, ''), NULLIF(v_piece.customer_name, ''),
                                NULLIF(v_order.customer_name, ''), NULLIF(v_lot.customer_name, ''));
  NEW.environment_name := COALESCE(NULLIF(NEW.environment_name, ''), NULLIF(v_piece.environment_name, ''),
                                   NULLIF(v_piece.environment, ''));
  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.enrich_quality_nonconformity_context() IS
  'Completa lote, pedido, cliente e ambiente da NC a partir da peça, do lote e do pedido. Só preenche o que está vazio.';
REVOKE ALL ON FUNCTION public.enrich_quality_nonconformity_context() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enrich_quality_nonconformity_context ON public.quality_nonconformities;
CREATE TRIGGER trg_enrich_quality_nonconformity_context
  BEFORE INSERT OR UPDATE OF piece_id, lot_id, production_order_id ON public.quality_nonconformities
  FOR EACH ROW EXECUTE FUNCTION public.enrich_quality_nonconformity_context();

-- NCs que já existem: completa só os campos vazios. Uma NC que outra regra não deixa alterar
-- (por exemplo, de lote encerrado administrativamente) é pulada, sem interromper as demais.
DO $backfill$
DECLARE
  nc record;
  filled integer := 0;
  skipped integer := 0;
BEGIN
  FOR nc IN
    SELECT q.id,
      COALESCE(NULLIF(q.lot_code, ''), NULLIF(p.lot_code, ''), l.lot_code) AS lot_code,
      COALESCE(NULLIF(q.order_number, ''), NULLIF(p.order_number, ''), NULLIF(o.order_number, ''), o.order_code,
               NULLIF(l.order_number, '')) AS order_number,
      COALESCE(NULLIF(q.customer_name, ''), NULLIF(p.customer_name, ''), NULLIF(o.customer_name, ''),
               NULLIF(l.customer_name, '')) AS customer_name,
      COALESCE(NULLIF(q.environment_name, ''), NULLIF(p.environment_name, ''), NULLIF(p.environment, '')) AS environment_name
    FROM public.quality_nonconformities q
    LEFT JOIN public.production_pieces p ON p.id = q.piece_id
    LEFT JOIN public.production_lots l ON l.id = COALESCE(q.lot_id, p.lot_id)
    LEFT JOIN public.production_orders o
      ON o.id = COALESCE(q.production_order_id, p.production_order_id, l.production_order_id, l.order_id)
    WHERE NULLIF(q.lot_code, '') IS NULL OR NULLIF(q.order_number, '') IS NULL OR NULLIF(q.customer_name, '') IS NULL
  LOOP
    CONTINUE WHEN nc.lot_code IS NULL AND nc.order_number IS NULL AND nc.customer_name IS NULL;
    BEGIN
      UPDATE public.quality_nonconformities q
      SET lot_code = COALESCE(NULLIF(q.lot_code, ''), nc.lot_code),
          order_number = COALESCE(NULLIF(q.order_number, ''), nc.order_number),
          customer_name = COALESCE(NULLIF(q.customer_name, ''), nc.customer_name),
          environment_name = COALESCE(NULLIF(q.environment_name, ''), nc.environment_name)
      WHERE q.id = nc.id;
      filled := filled + 1;
    EXCEPTION WHEN OTHERS THEN
      skipped := skipped + 1;
    END;
  END LOOP;
  RAISE NOTICE 'NCs completadas com lote/pedido/cliente: %, puladas: %', filled, skipped;
END $backfill$;
