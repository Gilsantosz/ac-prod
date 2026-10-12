-- The sector reader rewrite changes p to a view's composite type. Convert its
-- already-authorized row by field name before passing it to the pure helper.
-- No additional reads, privilege changes, production writes, or RLS bypass.
DO $migration$
DECLARE
  fn oid := to_regprocedure('public.get_gamification_production_v1(date,date)');
  definition text;
  original_call constant text := 'public.gamification_quantity_v1(p)';
  repaired_call constant text := 'public.gamification_quantity_v1(jsonb_populate_record(NULL::public.production_entries, to_jsonb(p)))';
BEGIN
  IF fn IS NULL THEN RAISE EXCEPTION 'Gamification ranking function missing'; END IF;
  SELECT pg_get_functiondef(fn) INTO definition;
  IF (SELECT prosecdef FROM pg_proc WHERE oid=fn) THEN
    RAISE EXCEPTION 'Ranking must retain SECURITY INVOKER';
  END IF;
  IF strpos(definition, repaired_call)>0 THEN RETURN; END IF;
  IF strpos(definition, 'FROM sector_workspace.production_entries p')=0
    OR (length(definition)-length(replace(definition,original_call,'')))/length(original_call)<>1 THEN
    RAISE EXCEPTION 'Unexpected ranking definition; inspect before applying';
  END IF;
  EXECUTE replace(definition,original_call,repaired_call);
END;
$migration$;
