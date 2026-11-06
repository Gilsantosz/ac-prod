ALTER POLICY production_realtime_counters_select ON public.production_realtime_counters TO anon, authenticated;
ALTER POLICY production_machines_select ON public.production_machines TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.production_realtime_counters TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.production_machines TO anon;
GRANT EXECUTE ON FUNCTION private.piece_search_text_v1(public.production_pieces) TO PUBLIC;
