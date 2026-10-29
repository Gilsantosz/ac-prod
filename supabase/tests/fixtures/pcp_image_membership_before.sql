CREATE OR REPLACE VIEW sector_workspace.pcp_import_rows WITH(security_barrier=true,security_invoker=true) AS
 SELECT id,
    batch_id,
    row_number,
    raw_cells,
    normalized_payload,
    barcode_raw,
    barcode_normalized,
    validation_status,
    validation_errors,
    mapping_version,
    row_hash,
    created_at
   FROM pcp_import_rows r
  WHERE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'pcp_import_rows'::text, to_jsonb(r.*));
GRANT SELECT ON sector_workspace.pcp_import_rows TO authenticated,service_role;
CREATE POLICY pcp_images_insert ON public.pcp_piece_images FOR INSERT TO authenticated WITH CHECK ((((get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text])) OR has_permission('manage_pcp'::text)) AND (uploaded_by = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM promob_import_batches b
  WHERE (b.id = pcp_piece_images.batch_id))) AND (EXISTS ( SELECT 1
   FROM storage.objects o
  WHERE ((o.bucket_id = 'pcp-piece-images'::text) AND (o.name = pcp_piece_images.storage_path) AND (o.owner_id = (( SELECT auth.uid() AS uid))::text)))) AND (EXISTS ( SELECT 1
   FROM pcp_import_rows r
  WHERE ((r.batch_id = pcp_piece_images.batch_id) AND (upper(btrim(regexp_replace(replace(COALESCE((r.raw_cells ->> 23), ((r.normalized_payload -> 'raw_cells'::text) ->> 23), ''::text), chr(92), '/'::text), '^.*/'::text, ''::text))) = pcp_piece_images.file_key))))));
CREATE OR REPLACE FUNCTION public.set_pcp_image_edges(p_image_id uuid, p_sides text[], p_horizontal_axis integer, p_status text DEFAULT 'reviewed'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare asset public.pcp_piece_images; r record; dims numeric[]; first_dims numeric[]; horizontal numeric; vertical numeric;
 meters numeric; total numeric:=0; affected integer:=0; analysis jsonb; previous jsonb;
begin
 if auth.uid() is null or not coalesce(public.has_permission('manage_pcp') or public.get_my_role() in ('admin','manager'),false) then
  raise exception 'Sem permissão para gerenciar as imagens do PCP.' using errcode='42501'; end if;
 select i.* into asset from public.pcp_piece_images i
 join sector_workspace.promob_import_batches b on b.id=i.batch_id where i.id=p_image_id for update of i;
 if not found then raise exception 'Imagem não encontrada no setor atual.' using errcode='42501'; end if;
 if p_sides is null or not p_sides <@ array['top','bottom','left','right']::text[] or array_position(p_sides,null) is not null
   or cardinality(p_sides)>4 or p_horizontal_axis is null or p_horizontal_axis not in (0,1)
   or p_status is null or p_status not in ('detected','reviewed') then raise exception 'Lados ou orientação inválidos.' using errcode='22023'; end if;
 if p_status='detected' and cardinality(p_sides)=0 then raise exception 'Ausência de B1 exige conferência.' using errcode='22023'; end if;
 previous:=asset.diagram_analysis;
 for r in select raw_cells,normalized_payload,barcode_normalized from sector_workspace.pcp_import_rows
   where batch_id=asset.batch_id and upper(btrim(regexp_replace(replace(coalesce(raw_cells->>23,normalized_payload->'raw_cells'->>23,''),chr(92),'/'),'^.*/','')))=asset.file_key
 loop
   dims:=array[nullif(replace(coalesce(r.raw_cells->>5,r.normalized_payload->>'width'),',','.'),'')::numeric,
     nullif(replace(coalesce(r.raw_cells->>6,r.normalized_payload->>'height'),',','.'),'')::numeric];
   if dims[1] is null or dims[2] is null or dims[1]<=0 or dims[2]<=0 or dims[1]>100000 or dims[2]>100000
     or (first_dims is not null and dims<>first_dims) then raise exception 'Medidas ausentes ou divergentes para o desenho.' using errcode='22023'; end if;
   first_dims:=dims; horizontal:=dims[p_horizontal_axis+1];vertical:=dims[2-p_horizontal_axis];
   meters:=((case when 'top'=any(p_sides) then horizontal else 0 end)+(case when 'bottom'=any(p_sides) then horizontal else 0 end)
      +(case when 'left'=any(p_sides) then vertical else 0 end)+(case when 'right'=any(p_sides) then vertical else 0 end))/1000;
   -- One PCP row is one physical piece. Exact batch + barcode, never machining code alone.
   update public.production_lot_items li set edge_meters=meters
   from sector_workspace.production_pieces p where p.pcp_import_batch_id=asset.batch_id
     and p.traceability_code=r.barcode_normalized and li.id=p.legacy_production_lot_item_id;
   total:=total+meters;affected:=affected+1;
 end loop;
 if affected=0 then raise exception 'Nenhuma peça associada à imagem.' using errcode='22023'; end if;
 analysis:=jsonb_build_object('version',1,'status',p_status,'sides',to_jsonb(p_sides),'horizontal_axis',p_horizontal_axis,
   'horizontal_mm',first_dims[p_horizontal_axis+1],'vertical_mm',first_dims[2-p_horizontal_axis],
   'meters_per_piece',meters,'total_meters',total,'pieces',affected,'updated_by',auth.uid(),'updated_at',now());
 update public.pcp_piece_images set diagram_analysis=analysis where id=asset.id;
 insert into public.pcp_import_logs(import_file_id,user_id,action,message,severity,metadata_json)
 values(asset.batch_id,auth.uid(),'PCP_IMAGE_B1','Metragem de bordo atualizada pelo desenho da peça.','info',
   jsonb_build_object('image_id',asset.id,'file_key',asset.file_key,'previous',previous,'analysis',analysis));
 return analysis;
end $function$;

REVOKE ALL ON FUNCTION public.set_pcp_image_edges(uuid,text[],integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_pcp_image_edges(uuid,text[],integer,text) TO authenticated,service_role;

