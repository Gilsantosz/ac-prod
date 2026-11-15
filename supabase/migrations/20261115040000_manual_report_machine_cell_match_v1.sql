-- Relatório manual: máquinas cadastradas selecionáveis mesmo com diferença de
-- espaços/maiúsculas entre o nome da célula e a célula da máquina.
--
-- Medido em 15/11/2026: a máquina ativa "Nanshing" (célula "Furação") não aparecia
-- para seleção porque a célula está cadastrada como "Furação " (espaço no fim) e o
-- servidor exigia nome idêntico; a gravação de uma linha com essa máquina também
-- seria recusada. Agora as duas comparações usam o nome normalizado. O setor, a
-- célula ativa, o acesso do perfil e a máquina ativa continuam obrigatórios.
-- Revertível por supabase/rollbacks/20261115040000_manual_report_machine_cell_match_v1.sql
SET lock_timeout='5s';

INSERT INTO private.function_definition_backups_v1(name, migration, definition)
SELECT 'private.manual_daily_report(date,jsonb,integer,uuid)', '20261115040000',
  pg_get_functiondef('private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure)
ON CONFLICT DO NOTHING;

DO $patch$
DECLARE item record; def text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ($t$c.name=m.cell_name$t$,
     $t$lower(btrim(regexp_replace(c.name,'\s+',' ','g')))=lower(btrim(regexp_replace(m.cell_name,'\s+',' ','g')))$t$),
    ($t$m.active and m.cell_name=cell_name$t$,
     $t$m.active and lower(btrim(regexp_replace(m.cell_name,'\s+',' ','g')))=lower(btrim(regexp_replace(cell_name,'\s+',' ','g')))$t$)
  ) AS v(before_text, after_text) LOOP
    def := pg_get_functiondef('private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure);
    IF strpos(def, item.after_text) > 0 THEN CONTINUE; END IF; -- já aplicado
    IF (length(def) - length(replace(def, item.before_text, ''))) / length(item.before_text) <> 1 THEN
      RAISE EXCEPTION 'MANUAL_REPORT_MACHINE_MATCH_DRIFT: %', item.before_text;
    END IF;
    EXECUTE replace(def, item.before_text, item.after_text);
  END LOOP;
END
$patch$;
NOTIFY pgrst, 'reload schema';
