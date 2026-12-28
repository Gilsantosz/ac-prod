BEGIN;
SET LOCAL lock_timeout='5s';

-- Capas fechadas do relatório manual passam de capas para volumes. Depende de
-- 20261228230000_goal_unit_volumes_v1.sql e das funções do servidor que já conhecem a unidade.
--   * o catálogo do relatório: vale para todo relatório salvo daqui em diante;
--   * o que já estava salvo (apontamentos gerados pela linha, a linha no corpo dos relatórios e meta
--     de Capas Fechadas que estivesse em capas), para o passado e o presente contarem igual.
-- Só a unidade muda. Quantidades, datas, turnos, células, revisão e autoria ficam como estão. O estado
-- anterior fica no registro de auditoria, de onde o rollback lê. Rodar de novo não faz nada.
DO $covers$
DECLARE entries jsonb; reports jsonb; goals jsonb; catalog_rows integer;
BEGIN
 -- Trava os relatórios primeiro, na mesma ordem de quem salva, para nenhum ser gravado no meio.
 PERFORM 1 FROM private.manual_daily_reports ORDER BY id FOR UPDATE;
 UPDATE private.manual_daily_report_catalog SET definition=definition||'{"unit":"volumes"}'::jsonb
 WHERE row_key='emb_capas' AND definition->>'unit'='covers';
 GET DIAGNOSTICS catalog_rows=ROW_COUNT;

 SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'metric_name',e.metric_name) ORDER BY e.date,e.shift,e.id),'[]'::jsonb) INTO entries
 FROM public.production_entries e
 WHERE e.metric_unit='covers' AND EXISTS(SELECT 1 FROM private.manual_daily_report_entries link WHERE link.entry_id=e.id AND link.row_key='emb_capas');
 SELECT coalesce(jsonb_agg(r.id ORDER BY r.productive_date,r.id),'[]'::jsonb) INTO reports
 FROM private.manual_daily_reports r
 WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(r.body->'rows') x WHERE x.value->>'key'='emb_capas' AND x.value->>'unit'='covers');
 -- Se a célula já tem meta em volumes no mesmo dia e turno, a antiga em capas fica como está.
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',g.id,'metric_name',g.metric_name) ORDER BY g.date,g.shift,g.id),'[]'::jsonb) INTO goals
 FROM public.production_daily_goals g
 WHERE g.metric_unit='covers' AND lower(btrim(regexp_replace(g.cell_name,'\s+',' ','g')))='capas fechadas'
  AND NOT EXISTS(SELECT 1 FROM public.production_daily_goals v WHERE v.date=g.date AND v.shift=g.shift AND v.cell_name=g.cell_name AND v.metric_unit='volumes');
 IF catalog_rows=0 AND jsonb_array_length(entries)=0 AND jsonb_array_length(reports)=0 AND jsonb_array_length(goals)=0 THEN RETURN; END IF;

 -- O gatilho do apontamento refaz o nome da unidade e da medida e acerta o contador em tempo real.
 UPDATE public.production_entries e SET metric_unit='volumes',metric_name=NULL
 WHERE e.id IN (SELECT (x->>'id')::uuid FROM jsonb_array_elements(entries) x);
 UPDATE private.manual_daily_reports r SET body=jsonb_set(r.body,'{rows}',(
  SELECT jsonb_agg(CASE WHEN x.value->>'key'='emb_capas' AND x.value->>'unit'='covers'
    THEN x.value||'{"unit":"volumes"}'::jsonb ELSE x.value END ORDER BY x.ordinality)
  FROM jsonb_array_elements(r.body->'rows') WITH ORDINALITY x))
 WHERE r.id IN (SELECT x::uuid FROM jsonb_array_elements_text(reports) x);
 UPDATE public.production_daily_goals g SET metric_unit='volumes',metric_unit_label='volumes',metric_name='Volumes fechados'
 WHERE g.id IN (SELECT (x->>'id')::uuid FROM jsonb_array_elements(goals) x);

 INSERT INTO public.system_audit_logs(action,entity,entity_id,metadata,success)
 VALUES('manual_report.closed_covers_to_volumes','manual_daily_report_catalog','emb_capas',
  jsonb_build_object('entries',entries,'reports',reports,'goals',goals,'catalog_rows',catalog_rows),true);
END $covers$;
COMMIT;
