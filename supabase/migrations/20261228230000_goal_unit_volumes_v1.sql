-- Unidade "volumes" nas metas e nos apontamentos.
--
-- As metas só aceitavam chapas, metros, peças e capas. Capas Fechadas é acompanhada em volumes, e a
-- meta não podia ser cadastrada assim. Aqui o banco passa a aceitar 'volumes' em meta de célula, meta
-- de máquina e apontamento, e as funções que tratam cada unidade passam a conhecê-la.
--
-- A quantidade em volumes usa a coluna covers_quantity, a mesma das capas: a contagem é a mesma (uma
-- capa fechada é um volume) e só muda a unidade. Assim não há coluna nova em production_entries.
--
-- Só acrescenta: nenhum dado muda e nada do que já era aceito deixa de ser. Rodar de novo não faz
-- nada. As funções grandes são alteradas por trecho, conferindo antes que o trecho existe.
BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE public.production_daily_goals
  DROP CONSTRAINT IF EXISTS production_daily_goals_metric_unit_check,
  ADD CONSTRAINT production_daily_goals_metric_unit_check
    CHECK (metric_unit IN ('sheets','meters','pieces','covers','volumes')) NOT VALID;
ALTER TABLE public.production_machine_goals
  DROP CONSTRAINT IF EXISTS production_machine_goals_metric_unit_check,
  ADD CONSTRAINT production_machine_goals_metric_unit_check
    CHECK (metric_unit IN ('sheets','meters','pieces','covers','volumes')) NOT VALID;
ALTER TABLE public.production_entries
  DROP CONSTRAINT IF EXISTS production_entries_metric_unit_check,
  ADD CONSTRAINT production_entries_metric_unit_check
    CHECK (metric_unit IS NULL OR metric_unit IN ('sheets','meters','pieces','covers','volumes')) NOT VALID;

DO $patch$
DECLARE item record; source text; pieces integer;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('public.production_metric_unit_label(text)',
   $a$    WHEN 'covers' THEN 'capas'$a$,
   $a$    WHEN 'covers' THEN 'capas'
    WHEN 'volumes' THEN 'volumes'$a$, 1),
  ('public.production_metric_name_for_unit(text,text)',
   $a$    WHEN 'covers' THEN 'Capas expedidas'$a$,
   $a$    WHEN 'covers' THEN 'Capas expedidas'
    WHEN 'volumes' THEN 'Volumes fechados'$a$, 1),
  ('public.enrich_production_entry_metric()',
   $a$WHEN NEW.metric_unit IN ('sheets','meters','covers') THEN$a$,
   $a$WHEN NEW.metric_unit IN ('sheets','meters','covers','volumes') THEN$a$, 1),
  ('public.enrich_production_entry_metric()',
   $a$ELSIF v_unit = 'covers' THEN$a$,
   $a$ELSIF v_unit IN ('covers','volumes') THEN$a$, 1),
  ('public.sync_realtime_counter_from_production_entry()',
   $a$metric_unit IN ('meters', 'sheets', 'covers') THEN$a$,
   $a$metric_unit IN ('meters', 'sheets', 'covers', 'volumes') THEN$a$, 2),
  ('public.gamification_quantity_v1(public.production_entries)',
   $a$WHEN 'capa' THEN 'covers'$a$,
   $a$WHEN 'capa' THEN 'covers' WHEN 'volumes' THEN 'volumes' WHEN 'volume' THEN 'volumes'$a$, 1),
  ('public.gamification_quantity_v1(public.production_entries)',
   $a$WHEN 'covers' THEN p.covers_quantity$a$,
   $a$WHEN 'covers' THEN p.covers_quantity WHEN 'volumes' THEN p.covers_quantity$a$, 1),
  ('private.manual_daily_report(date,jsonb,integer,uuid)',
   $a$not in ('sheets','meters','pieces','covers','units')$a$,
   $a$not in ('sheets','meters','pieces','covers','volumes','units')$a$, 1),
  ('private.manual_daily_report(date,jsonb,integer,uuid)',
   $a$unit_name not in ('covers',public.production_metric_unit_for_cell($a$,
   $a$unit_name not in ('covers','volumes',public.production_metric_unit_for_cell($a$, 1),
  ('private.manual_daily_report(date,jsonb,integer,uuid)',
   $a$case when unit_name='covers' then amount else 0 end$a$,
   $a$case when unit_name in ('covers','volumes') then amount else 0 end$a$, 1)
 ) AS t(fn,old_text,new_text,expected)
 LOOP
  source:=pg_get_functiondef(item.fn::regprocedure);
  IF position(item.new_text IN source)>0 THEN CONTINUE; END IF; -- já aplicado
  pieces:=(length(source)-length(replace(source,item.old_text,'')))/length(item.old_text);
  IF pieces<>item.expected THEN
   RAISE EXCEPTION 'GOAL_UNIT_VOLUMES_SOURCE_DRIFT: % (% de % trechos)',item.fn,pieces,item.expected;
  END IF;
  EXECUTE replace(source,item.old_text,item.new_text);
 END LOOP;
END $patch$;
COMMIT;

-- Confere as linhas que já existem sem segurar a trava forte da troca acima.
ALTER TABLE public.production_daily_goals VALIDATE CONSTRAINT production_daily_goals_metric_unit_check;
ALTER TABLE public.production_machine_goals VALIDATE CONSTRAINT production_machine_goals_metric_unit_check;
ALTER TABLE public.production_entries VALIDATE CONSTRAINT production_entries_metric_unit_check;
