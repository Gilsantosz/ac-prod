-- Mesmas entradas nas duas versões do gatilho; o resultado precisa ser idêntico.
CREATE TABLE public.entries_old (LIKE public.production_entries INCLUDING ALL);
CREATE TABLE public.entries_new (LIKE public.production_entries INCLUDING ALL);
CREATE TRIGGER trg_old BEFORE INSERT OR UPDATE ON public.entries_old FOR EACH ROW EXECUTE FUNCTION public.enrich_production_entry_metric_old();
CREATE TRIGGER trg_new BEFORE INSERT OR UPDATE ON public.entries_new FOR EACH ROW EXECUTE FUNCTION public.enrich_production_entry_metric();
CREATE TABLE public.entry_cases AS
SELECT pg_temp.u(7, g) AS id,
  (ARRAY['Corte', 'Borda', 'Coladeira 2', 'Usinagem CNC', 'Marcenaria', 'Expedição', 'Furação'])[g % 7 + 1] AS cell,
  (g % 11)::int AS produced, (g % 4) * 10 AS target, 'caso ' || g AS notes,
  CASE WHEN g % 9 = 0 THEN 'Seccionadora' END AS process_step,
  CASE WHEN g % 3 = 0 THEN pg_temp.u(2, g % 500 + 1) END AS order_item_id,
  CASE WHEN g % 5 = 4 THEN NULL WHEN g % 5 = 3 THEN 'inexistente-' || g ELSE 'evt-' || (g % 2000 + 1) END AS client_event_id,
  CASE WHEN g % 8 = 0 THEN 'bordo reto' END AS operation_name,
  (ARRAY[NULL, 'pieces', 'meters', 'sheets', 'covers'])[g % 5 + 1] AS metric_unit,
  CASE WHEN g % 6 = 0 THEN 12 END::numeric AS planned_target,
  CASE WHEN g % 10 = 0 THEN 3 END::numeric AS realized_quantity,
  CASE WHEN g % 12 = 0 THEN 7.5 END::numeric AS edge_meters
FROM generate_series(1, __ENTRIES__) g;

CREATE TABLE public.timings(label text, ms numeric);
DO $$ DECLARE t0 timestamptz; BEGIN
  t0 := clock_timestamp();
  INSERT INTO public.entries_old(id, cell, produced, target, notes, process_step, order_item_id, client_event_id, operation_name, metric_unit, planned_target, realized_quantity, edge_meters)
    SELECT id, cell, produced, target, notes, process_step, order_item_id, client_event_id, operation_name, metric_unit, planned_target, realized_quantity, edge_meters FROM public.entry_cases;
  INSERT INTO public.timings VALUES ('insert_old', extract(epoch FROM clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  INSERT INTO public.entries_new(id, cell, produced, target, notes, process_step, order_item_id, client_event_id, operation_name, metric_unit, planned_target, realized_quantity, edge_meters)
    SELECT id, cell, produced, target, notes, process_step, order_item_id, client_event_id, operation_name, metric_unit, planned_target, realized_quantity, edge_meters FROM public.entry_cases;
  INSERT INTO public.timings VALUES ('insert_new', extract(epoch FROM clock_timestamp() - t0) * 1000);
  -- Atualização: caminho OLD.metric_unit='meters' com borda zerada.
  t0 := clock_timestamp();
  UPDATE public.entries_old SET notes = notes || ' upd', realized_quantity = CASE WHEN metric_unit = 'meters' THEN 0 ELSE realized_quantity END,
    edge_meters = CASE WHEN metric_unit = 'meters' AND id::text < '00000007-0000-4000-8000-000000000100' THEN 0 ELSE edge_meters END;
  INSERT INTO public.timings VALUES ('update_old', extract(epoch FROM clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  UPDATE public.entries_new SET notes = notes || ' upd', realized_quantity = CASE WHEN metric_unit = 'meters' THEN 0 ELSE realized_quantity END,
    edge_meters = CASE WHEN metric_unit = 'meters' AND id::text < '00000007-0000-4000-8000-000000000100' THEN 0 ELSE edge_meters END;
  INSERT INTO public.timings VALUES ('update_new', extract(epoch FROM clock_timestamp() - t0) * 1000);
END $$;

CREATE VIEW public.entry_diff AS
  (SELECT 'so_antigo' AS side, o.* FROM public.entries_old o EXCEPT SELECT 'so_antigo', n.* FROM public.entries_new n)
  UNION ALL
  (SELECT 'so_novo', n.* FROM public.entries_new n EXCEPT SELECT 'so_novo', o.* FROM public.entries_old o);
