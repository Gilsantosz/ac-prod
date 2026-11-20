-- Composition is a read model. No production route, scan, count or CNC program is changed.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';

CREATE OR REPLACE FUNCTION private.get_piece_construction_rows_v1(
 p_batch_id uuid,p_order text,p_family text,p_group text DEFAULT NULL)
RETURNS TABLE(batch_id uuid,barcode_normalized text,row_number integer,raw_cells jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='pg_catalog' AS $fn$
DECLARE selected uuid; pattern text;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.can_view_order_consultation(),false) THEN
  RAISE EXCEPTION 'Sem permissão para consultar a composição.' USING ERRCODE='42501';
 END IF;
 selected:=private.ws_requested_sector();
 IF selected IS NULL OR NOT coalesce(private.sector_can_read(selected),false) THEN
  RAISE EXCEPTION 'Setor não autorizado.' USING ERRCODE='42501';
 END IF;
 IF p_batch_id IS NULL OR nullif(btrim(p_order),'') IS NULL OR length(p_order)>80
  OR (p_group IS NOT NULL AND (nullif(btrim(p_group),'') IS NULL OR length(p_group)>80))
  OR p_family IS NULL OR p_family NOT IN ('gallardo','sorrento','tamburato') THEN
  RAISE EXCEPTION 'Origem da composição inválida.' USING ERRCODE='22023';
 END IF;
 pattern:=CASE p_family WHEN 'gallardo' THEN 'gallardo|galz' WHEN 'sorrento' THEN 'sorrento|sor0[123][.]'
  WHEN 'tamburato' THEN 'tamburato|tamb01[.]' END;
 -- Leading columns of idx_pcp_import_rows_module_v1 restrict to one batch/order.
 -- Both the seed and every returned row retain the existing workspace predicate.
 RETURN QUERY
 WITH seeds AS MATERIALIZED (
  SELECT DISTINCT r.raw_cells->>31 AS group_ref,r.raw_cells->>1 AS project
  FROM public.pcp_import_rows r
  WHERE r.batch_id=p_batch_id AND r.raw_cells->>28=p_order
   AND (p_group IS NULL OR r.raw_cells->>31=p_group)
   AND private.consultation_fold_v2(coalesce(r.raw_cells->>11,'')||' '||coalesce(r.raw_cells->>13,''))~pattern
   AND private.ws_matches_in_sector(selected,'pcp_import_rows',to_jsonb(r)) IS TRUE
  LIMIT 301
 )
 SELECT r.batch_id,r.barcode_normalized::text,r.row_number::integer,r.raw_cells
 FROM public.pcp_import_rows r
 WHERE r.batch_id=p_batch_id AND r.raw_cells->>28=p_order
  AND EXISTS(SELECT 1 FROM seeds s WHERE s.group_ref IS NOT DISTINCT FROM r.raw_cells->>31
   AND s.project IS NOT DISTINCT FROM r.raw_cells->>1)
  AND private.ws_matches_in_sector(selected,'pcp_import_rows',to_jsonb(r)) IS TRUE
 ORDER BY r.row_number LIMIT 301;
END $fn$;
REVOKE ALL ON FUNCTION private.get_piece_construction_rows_v1(uuid,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.get_piece_construction_rows_v1(uuid,text,text,text) TO authenticated;
CREATE OR REPLACE FUNCTION public.get_piece_construction_rows_v1(
 p_batch_id uuid,p_order text,p_family text,p_group text DEFAULT NULL)
RETURNS TABLE(batch_id uuid,barcode_normalized text,row_number integer,raw_cells jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
 SELECT * FROM private.get_piece_construction_rows_v1(p_batch_id,p_order,p_family,p_group)
$fn$;
REVOKE ALL ON FUNCTION public.get_piece_construction_rows_v1(uuid,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_piece_construction_rows_v1(uuid,text,text,text) TO authenticated;

-- Preserve the live function's other categories, ACLs, plan properties and route semantics.
DO $patch$
DECLARE item record; definition text;
BEGIN
 definition:=pg_get_functiondef('private.consultation_features_v2(jsonb)'::regprocedure);
 FOR item IN SELECT * FROM (VALUES
  ($before$  IF txt~item.pattern THEN categories:=array_append(categories,item.code);$before$,
   $after$  IF item.code='maranello' AND txt~'(^|[^a-z0-9_])travessas?([^a-z0-9_]|$)'
    AND txt~'(^|[^a-z0-9_])maranell?os?([^a-z0-9_]|$)' THEN CONTINUE; END IF;
  IF txt~item.pattern THEN categories:=array_append(categories,item.code);$after$),
  ($before$ IF coalesce((p->>'manual_joinery')::boolean,false) OR coalesce((p->>'requires_joinery')::boolean,false)$before$,
   $after$ IF NOT (txt~'(^|[^a-z0-9_])travessas?([^a-z0-9_]|$)'
  AND txt~'(^|[^a-z0-9_])maranell?os?([^a-z0-9_]|$)')
 AND (coalesce((p->>'manual_joinery')::boolean,false) OR coalesce((p->>'requires_joinery')::boolean,false)$after$),
  ($before$ THEN categories:=array_append(categories,'joinery'); END IF;$before$,
   $after$ ) THEN categories:=array_append(categories,'joinery'); END IF;$after$)
 ) AS v(before_text,after_text) LOOP
  IF strpos(definition,item.after_text)>0 THEN CONTINUE; END IF;
  IF (length(definition)-length(replace(definition,item.before_text,'')))/length(item.before_text)<>1 THEN
   RAISE EXCEPTION 'CONSTRUCTION_CLASSIFICATION_DRIFT: %',item.before_text;
  END IF;
  definition:=replace(definition,item.before_text,item.after_text);
 END LOOP;
 EXECUTE definition;
END $patch$;

-- Prevent future unlabelled crosspieces from receiving an inferred joinery step.
DO $route_patch$
DECLARE definition text:=pg_get_functiondef('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure);
 before_text text:=$before$    IF v_routed_without_label THEN
      IF nullif(trim(v_row->>'pieceCode'),'') IS NULL OR v_route = ''$before$;
 after_text text:=$after$    -- Travessas Maranelo follow AA even when the physical label O is absent.
    IF v_no_physical_barcode
      AND lower(v_piece_name) ~ '(^|[^a-z0-9_])travessas?([^a-z0-9_]|$)'
      AND lower(v_piece_name) ~ '(^|[^a-z0-9_])maranell?os?([^a-z0-9_]|$)' THEN
      v_routed_without_label := true;
    END IF;
    IF v_routed_without_label THEN
      IF nullif(trim(v_row->>'pieceCode'),'') IS NULL OR v_route = ''$after$;
BEGIN
 IF strpos(definition,after_text)=0 THEN
  IF (length(definition)-length(replace(definition,before_text,'')))/length(before_text)<>1 THEN
   RAISE EXCEPTION 'CONSTRUCTION_PCP_ROUTE_DRIFT';
  END IF;
  EXECUTE replace(definition,before_text,after_text);
 END IF;
END $route_patch$;

UPDATE private.consultation_piece_features_v2 c SET categories=f.categories
FROM public.production_pieces p
CROSS JOIN LATERAL private.consultation_features_v2(to_jsonb(p)) f
WHERE p.id=c.piece_id
 AND private.consultation_fold_v2(coalesce(p.piece_name,'')||' '||coalesce(p.description,''))~'travessa.*maranell?o|maranell?o.*travessa'
 AND c.categories IS DISTINCT FROM f.categories;
UPDATE private.consultation_source_features_v2 s
SET categories=(SELECT f.categories FROM private.consultation_features_v2(s.body) f)
WHERE private.consultation_fold_v2(coalesce(s.body->>'piece_name','')||' '||coalesce(s.body->>'description',''))~'travessa.*maranell?o|maranell?o.*travessa'
 AND s.categories IS DISTINCT FROM (SELECT f.categories FROM private.consultation_features_v2(s.body) f);
SELECT private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');
NOTIFY pgrst,'reload schema';
COMMIT;
