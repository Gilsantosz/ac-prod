CREATE OR REPLACE FUNCTION private.external_packaging_specification(p_root_id uuid, p_leaf_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 select jsonb_build_object('order',coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number),
   'description',upper(regexp_replace(btrim(r.piece_name),'[[:space:]]+',' ','g')),
   'customer',upper(regexp_replace(coalesce(nullif(btrim(r.customer_name),''),nullif(btrim(ro.customer_name),'')),'[[:space:]]+',' ','g')),
   'width',r.width,'height',r.height,'length',r.length,'thickness',r.thickness,
   'material',upper(regexp_replace(btrim(r.material),'[[:space:]]+',' ','g')),'color',upper(btrim(r.color)),
   'grain',upper(btrim(r.grain_direction)),'edge_front',r.edge_front,'edge_back',r.edge_back,'edge_left',r.edge_left,'edge_right',r.edge_right,
   'program',upper(btrim(r.module_name)),'manual_joinery',r.manual_joinery,
   'drawing',coalesce(drawing.drawing_references,'[]'::jsonb),'drawing_ambiguous',coalesce(drawing.origin_signatures>1 or drawing.reference_count>1,false),'origin_available',coalesce(drawing.origin_count>0,false),
   'route',(select jsonb_agg(coalesce(public.normalize_route_step_code(step),lower(btrim(step))) order by ord) from unnest(p.route_steps) with ordinality route(step,ord)))
 from public.production_pieces r join public.production_pieces p on p.id=p_leaf_id
 left join public.production_lots rl on rl.id=r.lot_id
 left join public.production_orders ro on ro.id=coalesce(r.production_order_id,rl.production_order_id,rl.order_id)
 left join public.production_lots l on l.id=p.lot_id
 left join public.production_orders o on o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 left join lateral (
  select jsonb_agg(distinct refs.reference) filter(where refs.reference is not null) drawing_references,count(*) origin_count,
   count(distinct refs.reference) reference_count,count(distinct refs.origin_signature) origin_signatures
  from (
   select case when nullif(btrim(image.sha256),'') is not null then 'sha256:'||lower(btrim(image.sha256))
      when nullif(origin_file.file_key,'') is not null then 'file:'||origin_file.file_key end reference,
    jsonb_build_object('item',origin.normalized_payload->>'pieceCode','description',origin.normalized_payload->>'pieceName',
     'customer',origin.normalized_payload->>'customer','material',origin.normalized_payload->>'material',
     'width',origin.normalized_payload->>'width','height',origin.normalized_payload->>'height','thickness',origin.normalized_payload->>'thickness',
     'program',origin.normalized_payload->>'moduleName') origin_signature
   from public.pcp_import_rows origin
   cross join lateral (select upper(btrim(regexp_replace(replace(coalesce(nullif(origin.normalized_payload->>'imageFileName',''),origin.raw_cells->>23,''),chr(92),'/'),'^.*/',''))) file_key) origin_file
   left join public.pcp_piece_images image on image.batch_id=origin.batch_id and image.file_key=origin_file.file_key
   where origin.batch_id=r.pcp_import_batch_id and origin.barcode_normalized=r.traceability_code
  ) refs
 ) drawing on true
 where r.id=p_root_id;
$function$

