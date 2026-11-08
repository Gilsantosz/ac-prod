BEGIN;
DO $patch$
DECLARE item record; def text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('private.consultation_features_v2(jsonb)'::regprocedure, $a$,('filete_miranda','\mfiletes?\M.*\mmiranda\M')$a$, ''),
    ('private.consultation_summary_v2(text,uuid,boolean)'::regprocedure, $a$'filete_miranda',$a$, ''),
    ('private.consultation_initial_all_v2(text,uuid,integer)'::regprocedure, $a$'filete_miranda',$a$, ''),
    ('private.consultation_matches_v2(jsonb,text[],text,boolean,jsonb)'::regprocedure, $a$'filete_miranda',$a$, '')
  ) AS v(fn, before_text, after_text) LOOP
    def := pg_get_functiondef(item.fn);
    IF strpos(def, item.before_text) > 0 THEN EXECUTE replace(def, item.before_text, item.after_text); END IF;
  END LOOP;
END $patch$;
UPDATE private.consultation_piece_features_v2 SET categories = array_remove(categories, 'filete_miranda') WHERE 'filete_miranda' = ANY(categories);
NOTIFY pgrst, 'reload schema';
COMMIT;
