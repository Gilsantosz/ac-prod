-- Reverte supabase/migrations/20261115040000_manual_report_machine_cell_match_v1.sql
-- (volta à comparação exata do nome da célula). Idempotente.
SET lock_timeout='5s';
DO $patch$
DECLARE item record; def text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ($t$lower(btrim(regexp_replace(c.name,'\s+',' ','g')))=lower(btrim(regexp_replace(m.cell_name,'\s+',' ','g')))$t$, $t$c.name=m.cell_name$t$),
    ($t$m.active and lower(btrim(regexp_replace(m.cell_name,'\s+',' ','g')))=lower(btrim(regexp_replace(cell_name,'\s+',' ','g')))$t$, $t$m.active and m.cell_name=cell_name$t$)
  ) AS v(before_text, after_text) LOOP
    def := pg_get_functiondef('private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure);
    IF strpos(def, item.before_text) > 0 THEN EXECUTE replace(def, item.before_text, item.after_text); END IF;
  END LOOP;
END
$patch$;
NOTIFY pgrst, 'reload schema';
