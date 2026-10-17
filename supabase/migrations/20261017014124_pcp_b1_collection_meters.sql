begin;
-- New scan entries use the B1 measurement even when it is a confirmed zero.
-- Preserve already recorded quantities: adding drawings never rewrites history.
do $migration$
declare definition text; anchor text := '  NEW.realized_quantity := COALESCE(v_realized, 0);'; addition text := $body$
  IF v_unit = 'meters' AND v_item_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM sector_workspace.production_pieces p
    JOIN sector_workspace.pcp_import_rows r ON r.batch_id=p.pcp_import_batch_id AND r.barcode_normalized=p.traceability_code
    JOIN public.pcp_piece_images i ON i.batch_id=r.batch_id
      AND i.file_key=upper(btrim(regexp_replace(replace(coalesce(r.raw_cells->>23,r.normalized_payload->'raw_cells'->>23,''),chr(92),'/'),'^.*/','')))
    WHERE p.legacy_production_lot_item_id=v_item_id
      AND i.diagram_analysis->>'status' IN ('detected','reviewed')
  ) THEN
    IF TG_OP='INSERT' THEN
      v_realized:=v_item_edge;
      NEW.edge_meters:=v_item_edge;
    ELSIF OLD.metric_unit='meters' AND OLD.edge_meters=0 AND OLD.realized_quantity=0
       AND coalesce(NEW.edge_meters,0)=0 AND coalesce(NEW.realized_quantity,0)=0 THEN
      v_realized:=0;
      NEW.edge_meters:=0;
    END IF;
  END IF;
$body$;
begin
 select pg_get_functiondef('public.enrich_production_entry_metric()'::regprocedure) into definition;
 if strpos(definition,anchor)=0 then raise exception 'Unexpected production metric function; migration aborted'; end if;
 execute replace(definition,anchor,addition||E'\n'||anchor);
end $migration$;
commit;
