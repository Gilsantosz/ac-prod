-- Volta a conferência de máquinas do relatório manual ao que era antes de 20261230132000 e retira a leitura das
-- máquinas digitadas. Nenhum relatório, lançamento ou máquina é apagado.
BEGIN;
SET LOCAL lock_timeout='4s';
DO $do$
DECLARE target regprocedure := 'private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure; current_sql text;
BEGIN
  current_sql := pg_get_functiondef(target);
  IF position($new$   if machine_id is not null and not exists(select 1 from jsonb_array_elements(coalesce(rep.body->'rows','[]')) saved where saved.value->>'key'=row_key and saved.value->>'machine_id'=machine_id::text and nullif(saved.value->>'cell_id','')::uuid is not distinct from cell_id) and not exists(select 1 from public.production_machines m where m.id=machine_id and m.active and lower(btrim(regexp_replace(m.cell_name,'\s+',' ','g')))=lower(btrim(regexp_replace(cell_name,'\s+',' ','g'))) and private.ws_matches('production_machines',to_jsonb(m))) then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;$new$ IN current_sql) > 0 THEN
    EXECUTE replace(current_sql, $new$   if machine_id is not null and not exists(select 1 from jsonb_array_elements(coalesce(rep.body->'rows','[]')) saved where saved.value->>'key'=row_key and saved.value->>'machine_id'=machine_id::text and nullif(saved.value->>'cell_id','')::uuid is not distinct from cell_id) and not exists(select 1 from public.production_machines m where m.id=machine_id and m.active and lower(btrim(regexp_replace(m.cell_name,'\s+',' ','g')))=lower(btrim(regexp_replace(cell_name,'\s+',' ','g'))) and private.ws_matches('production_machines',to_jsonb(m))) then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;$new$, $old$   if machine_id is not null and not exists(select 1 from public.production_machines m where m.id=machine_id and m.active and lower(btrim(regexp_replace(m.cell_name,'\s+',' ','g')))=lower(btrim(regexp_replace(cell_name,'\s+',' ','g'))) and private.ws_matches('production_machines',to_jsonb(m))) then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;$old$);
  END IF;
END $do$;
DROP FUNCTION IF EXISTS public.list_manual_report_typed_machines_v1();
DROP FUNCTION IF EXISTS private.manual_report_typed_machines();
NOTIFY pgrst,'reload schema';
COMMIT;
