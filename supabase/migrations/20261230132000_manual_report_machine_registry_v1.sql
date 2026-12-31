-- Relatório manual e cadastro de máquinas andando juntos.
-- 1) Relatório já salvo com uma máquina que depois foi desativada ou mudou de célula continua podendo ser salvo:
--    a linha que não mudou de máquina nem de célula deixa de ser conferida de novo. Linha nova segue exigindo
--    máquina ativa, da célula e do setor.
-- 2) Leitura das máquinas e postos digitados à mão nos relatórios do setor que ainda não estão no cadastro, para
--    a página Células e máquinas oferecer o registro. Só lê; cadastrar e excluir continuam sendo de lá.
BEGIN;
SET LOCAL lock_timeout='4s';
DO $do$
DECLARE target regprocedure := 'private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure; current_sql text;
BEGIN
  current_sql := pg_get_functiondef(target);
  IF position($new$   if machine_id is not null and not exists(select 1 from jsonb_array_elements(coalesce(rep.body->'rows','[]')) saved where saved.value->>'key'=row_key and saved.value->>'machine_id'=machine_id::text and nullif(saved.value->>'cell_id','')::uuid is not distinct from cell_id) and not exists(select 1 from public.production_machines m where m.id=machine_id and m.active and lower(btrim(regexp_replace(m.cell_name,'\s+',' ','g')))=lower(btrim(regexp_replace(cell_name,'\s+',' ','g'))) and private.ws_matches('production_machines',to_jsonb(m))) then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;$new$ IN current_sql) > 0 THEN RETURN; END IF;
  IF position($old$   if machine_id is not null and not exists(select 1 from public.production_machines m where m.id=machine_id and m.active and lower(btrim(regexp_replace(m.cell_name,'\s+',' ','g')))=lower(btrim(regexp_replace(cell_name,'\s+',' ','g'))) and private.ws_matches('production_machines',to_jsonb(m))) then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;$old$ IN current_sql) = 0 THEN RAISE EXCEPTION 'MANUAL_REPORT_DEFINITION_CHANGED'; END IF;
  EXECUTE replace(current_sql, $old$   if machine_id is not null and not exists(select 1 from public.production_machines m where m.id=machine_id and m.active and lower(btrim(regexp_replace(m.cell_name,'\s+',' ','g')))=lower(btrim(regexp_replace(cell_name,'\s+',' ','g'))) and private.ws_matches('production_machines',to_jsonb(m))) then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;$old$, $new$   if machine_id is not null and not exists(select 1 from jsonb_array_elements(coalesce(rep.body->'rows','[]')) saved where saved.value->>'key'=row_key and saved.value->>'machine_id'=machine_id::text and nullif(saved.value->>'cell_id','')::uuid is not distinct from cell_id) and not exists(select 1 from public.production_machines m where m.id=machine_id and m.active and lower(btrim(regexp_replace(m.cell_name,'\s+',' ','g')))=lower(btrim(regexp_replace(cell_name,'\s+',' ','g'))) and private.ws_matches('production_machines',to_jsonb(m))) then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;$new$);
END $do$;

CREATE OR REPLACE FUNCTION private.manual_report_typed_machines() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $function$
DECLARE s uuid:=private.ws_requested_sector(); result jsonb;
BEGIN
  IF s IS NULL OR NOT private.sector_can_read(s) THEN RAISE EXCEPTION 'MANUAL_REPORT_ACCESS_DENIED' USING ERRCODE='42501'; END IF;
  WITH typed AS (
    SELECT c.id cell_id,c.name cell_name,btrim(regexp_replace(line.value->>'label','\s+',' ','g')) label,line.value->>'unit' unit,r.productive_date
    FROM private.manual_daily_reports r
    CROSS JOIN LATERAL jsonb_array_elements(r.body->'rows') line
    JOIN public.cells c ON c.id::text=line.value->>'cell_id' AND c.active
    JOIN public.sector_cells sc ON sc.cell_id=c.id AND sc.sector_id=s
    WHERE r.sector_id=s AND r.productive_date>=(now() AT TIME ZONE 'America/Sao_Paulo')::date-120
      AND line.value->>'key' LIKE 'custom-%' AND line.value->>'kind'='production' AND nullif(line.value->>'machine_id','') IS NULL
      AND public.profile_can_access_cell(c.name)
  ), pending AS (
    SELECT t.cell_id,t.cell_name,(array_agg(t.label ORDER BY t.productive_date DESC))[1] label,(array_agg(t.unit ORDER BY t.productive_date DESC))[1] unit,
      max(t.productive_date) last_date,count(DISTINCT t.productive_date) days
    FROM typed t
    -- A linha com o nome da célula é o total da célula, não uma máquina.
    WHERE t.label<>'' AND lower(t.label)<>lower(btrim(split_part(t.cell_name,' ‹',1)))
      AND NOT EXISTS (SELECT 1 FROM public.production_machines m
        WHERE lower(btrim(regexp_replace(m.cell_name,'\s+',' ','g')))=lower(btrim(regexp_replace(t.cell_name,'\s+',' ','g')))
          AND lower(btrim(regexp_replace(m.name,'\s+',' ','g')))=lower(t.label) AND private.ws_matches('production_machines',to_jsonb(m)))
    GROUP BY t.cell_id,t.cell_name,lower(t.label)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('cell_id',cell_id,'cell_name',cell_name,'name',label,'unit',unit,'last_date',last_date,'days',days) ORDER BY cell_name,label),'[]') INTO result FROM pending;
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION private.manual_report_typed_machines() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.manual_report_typed_machines() TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.list_manual_report_typed_machines_v1() RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $function$SELECT private.manual_report_typed_machines()$function$;
REVOKE ALL ON FUNCTION public.list_manual_report_typed_machines_v1() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.list_manual_report_typed_machines_v1() TO authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
