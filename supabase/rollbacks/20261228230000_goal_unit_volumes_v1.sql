-- Reverte supabase/migrations/20261228230000_goal_unit_volumes_v1.sql: o banco volta a recusar
-- 'volumes'. Rode antes o rollback de 20261228230100. Com meta ou apontamento ainda em volumes, para
-- sem mudar nada: escolher a unidade desses registros é decisão de quem cadastrou.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $check$
DECLARE goals integer; machine_goals integer; entries integer;
BEGIN
 SELECT count(*) INTO goals FROM public.production_daily_goals WHERE metric_unit='volumes';
 SELECT count(*) INTO machine_goals FROM public.production_machine_goals WHERE metric_unit='volumes';
 SELECT count(*) INTO entries FROM public.production_entries WHERE metric_unit='volumes';
 IF goals+machine_goals+entries>0 THEN
  RAISE EXCEPTION 'GOAL_UNIT_VOLUMES_IN_USE: % metas de célula, % metas de máquina e % apontamentos em volumes',goals,machine_goals,entries;
 END IF;
END $check$;
ALTER TABLE public.production_daily_goals
  DROP CONSTRAINT IF EXISTS production_daily_goals_metric_unit_check,
  ADD CONSTRAINT production_daily_goals_metric_unit_check CHECK (metric_unit IN ('sheets','meters','pieces','covers')) NOT VALID;
ALTER TABLE public.production_machine_goals
  DROP CONSTRAINT IF EXISTS production_machine_goals_metric_unit_check,
  ADD CONSTRAINT production_machine_goals_metric_unit_check CHECK (metric_unit IN ('sheets','meters','pieces','covers')) NOT VALID;
ALTER TABLE public.production_entries
  DROP CONSTRAINT IF EXISTS production_entries_metric_unit_check,
  ADD CONSTRAINT production_entries_metric_unit_check CHECK (metric_unit IS NULL OR metric_unit IN ('sheets','meters','pieces','covers')) NOT VALID;
DO $patch$
DECLARE item record; source text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('public.production_metric_unit_label(text)', E'\n    WHEN ''volumes'' THEN ''volumes''', ''),
  ('public.production_metric_name_for_unit(text,text)', E'\n    WHEN ''volumes'' THEN ''Volumes fechados''', ''),
  ('public.enrich_production_entry_metric()', $a$('sheets','meters','covers','volumes')$a$, $a$('sheets','meters','covers')$a$),
  ('public.enrich_production_entry_metric()', $a$ELSIF v_unit IN ('covers','volumes') THEN$a$, $a$ELSIF v_unit = 'covers' THEN$a$),
  ('public.sync_realtime_counter_from_production_entry()', $a$('meters', 'sheets', 'covers', 'volumes')$a$, $a$('meters', 'sheets', 'covers')$a$),
  ('public.gamification_quantity_v1(public.production_entries)', $a$ WHEN 'volumes' THEN 'volumes' WHEN 'volume' THEN 'volumes'$a$, ''),
  ('public.gamification_quantity_v1(public.production_entries)', $a$ WHEN 'volumes' THEN p.covers_quantity$a$, ''),
  ('private.manual_daily_report(date,jsonb,integer,uuid)', $a$('sheets','meters','pieces','covers','volumes','units')$a$, $a$('sheets','meters','pieces','covers','units')$a$),
  ('private.manual_daily_report(date,jsonb,integer,uuid)', $a$('covers','volumes',public.production_metric_unit_for_cell($a$, $a$('covers',public.production_metric_unit_for_cell($a$),
  ('private.manual_daily_report(date,jsonb,integer,uuid)', $a$unit_name in ('covers','volumes') then amount$a$, $a$unit_name='covers' then amount$a$)
 ) AS t(fn,new_text,old_text)
 LOOP
  source:=pg_get_functiondef(item.fn::regprocedure);
  IF position(item.new_text IN source)>0 THEN EXECUTE replace(source,item.new_text,item.old_text); END IF;
 END LOOP;
END $patch$;
COMMIT;
ALTER TABLE public.production_daily_goals VALIDATE CONSTRAINT production_daily_goals_metric_unit_check;
ALTER TABLE public.production_machine_goals VALIDATE CONSTRAINT production_machine_goals_metric_unit_check;
ALTER TABLE public.production_entries VALIDATE CONSTRAINT production_entries_metric_unit_check;
