BEGIN;
SET LOCAL lock_timeout='5s';

-- Histórico das capas fechadas. A linha "Capas fechadas" do relatório manual passou a contar na
-- célula "Capas Fechadas" (antes entrava em Embalagem, em capas). Esta migração leva para a
-- mesma célula o que já estava salvo, para o passado e o presente contarem igual:
--   * os apontamentos gerados por essa linha (ligados por private.manual_daily_report_entries);
--   * a célula da linha no corpo dos relatórios salvos.
-- Só vale para setor que tem a célula ativa. Quantidades, unidade, datas, turnos, revisão e
-- autoria dos relatórios não mudam. O estado anterior fica no registro de auditoria, que é de
-- onde o rollback lê. Rodar de novo não faz nada.
DO $move$
DECLARE target record; entries jsonb; reports jsonb;
BEGIN
 FOR target IN
  SELECT sc.sector_id,c.id AS cell_id,c.name AS cell_name
  FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
  WHERE c.active AND lower(btrim(regexp_replace(c.name,'\s+',' ','g')))='capas fechadas'
 LOOP
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'cell',e.cell) ORDER BY e.date,e.shift,e.id),'[]'::jsonb) INTO entries
  FROM public.production_entries e
  JOIN private.manual_daily_report_entries link ON link.entry_id=e.id AND link.row_key='emb_capas'
  JOIN private.manual_daily_reports r ON r.id=link.report_id AND r.sector_id=target.sector_id
  WHERE e.cell IS DISTINCT FROM target.cell_name;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'date',r.productive_date,'cell_id',x.value->'cell_id','cellAliases',x.value->'cellAliases') ORDER BY r.productive_date),'[]'::jsonb) INTO reports
  FROM private.manual_daily_reports r CROSS JOIN LATERAL jsonb_array_elements(r.body->'rows') x
  WHERE r.sector_id=target.sector_id AND x.value->>'key'='emb_capas' AND x.value->>'cell_id' IS DISTINCT FROM target.cell_id::text;
  IF jsonb_array_length(entries)=0 AND jsonb_array_length(reports)=0 THEN CONTINUE; END IF;

  UPDATE public.production_entries e SET cell=target.cell_name
  WHERE e.id IN (SELECT (x->>'id')::uuid FROM jsonb_array_elements(entries) x);
  UPDATE private.manual_daily_reports r SET body=jsonb_set(r.body,'{rows}',(
   SELECT jsonb_agg(CASE WHEN x.value->>'key'='emb_capas'
     THEN x.value||jsonb_build_object('cell_id',target.cell_id,'cellAliases',jsonb_build_array('Capas Fechadas'))
     ELSE x.value END ORDER BY x.ordinality)
   FROM jsonb_array_elements(r.body->'rows') WITH ORDINALITY x))
  WHERE r.id IN (SELECT (x->>'id')::uuid FROM jsonb_array_elements(reports) x);

  INSERT INTO public.system_audit_logs(action,entity,entity_id,metadata,success)
  VALUES('manual_report.covers_history_moved','manual_daily_reports',target.sector_id::text,
   jsonb_build_object('sector_id',target.sector_id,'cell_id',target.cell_id,'cell',target.cell_name,'entries',entries,'reports',reports),true);
 END LOOP;
END $move$;
COMMIT;
