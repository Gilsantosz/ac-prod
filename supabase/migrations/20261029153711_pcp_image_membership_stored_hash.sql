-- Store a fixed-size preselection hash of the exact existing image file key.
-- The original complete equality remains authoritative in the policy and RPC;
-- hash collisions cannot grant membership. No custom LEAKPROOF function is used.
-- This removes per-image scans behind RLS/security_barrier, while arbitrarily
-- long source filenames remain accepted and cannot overflow the btree key.
-- A bounded table rewrite is required; abort rather than wait behind imports.
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='5s';
SET LOCAL search_path=pg_catalog,public;
DO $migration$
BEGIN
 IF NOT coalesce((SELECT c.collisdeterministic FROM pg_attribute a JOIN pg_collation c ON c.oid=a.attcollation WHERE a.attrelid='public.pcp_piece_images'::regclass AND a.attname='file_key' AND NOT a.attisdropped),false)
 OR NOT coalesce((SELECT collisdeterministic FROM pg_collation WHERE oid='pg_catalog.default'::regcollation),false) THEN RAISE EXCEPTION 'PCP_IMAGE_KEY_NONDETERMINISTIC_COLLATION'; END IF;
 IF NOT coalesce((SELECT relrowsecurity AND NOT relforcerowsecurity AND pg_get_userbyid(relowner)='postgres' FROM pg_class WHERE oid='public.pcp_import_rows'::regclass),false)
 OR NOT coalesce((SELECT relrowsecurity FROM pg_class WHERE oid='public.pcp_piece_images'::regclass),false) THEN RAISE EXCEPTION 'PCP_IMAGE_KEY_TABLE_METADATA_DRIFT'; END IF;
 IF NOT coalesce((SELECT pg_get_userbyid(relowner)='postgres' AND reloptions=ARRAY['security_barrier=true','security_invoker=true']::text[] FROM pg_class WHERE oid='sector_workspace.pcp_import_rows'::regclass),false)
 OR NOT has_table_privilege('authenticated','sector_workspace.pcp_import_rows','SELECT')
 OR NOT has_table_privilege('service_role','sector_workspace.pcp_import_rows','SELECT')
 OR has_table_privilege('anon','sector_workspace.pcp_import_rows','SELECT') THEN RAISE EXCEPTION 'PCP_IMAGE_KEY_VIEW_METADATA_DRIFT'; END IF;
 IF NOT coalesce((SELECT polpermissive AND polcmd='a' AND polroles=ARRAY['authenticated'::regrole::oid] FROM pg_policy WHERE polrelid='public.pcp_piece_images'::regclass AND polname='pcp_images_insert'),false) THEN RAISE EXCEPTION 'PCP_IMAGE_KEY_POLICY_METADATA_DRIFT'; END IF;
 IF NOT coalesce((SELECT prosecdef AND pg_get_userbyid(proowner)='postgres' AND NOT EXISTS(SELECT 1 FROM aclexplode(proacl) a WHERE a.grantee=0) FROM pg_proc WHERE oid='public.set_pcp_image_edges(uuid,text[],integer,text)'::regprocedure),false)
 OR NOT has_function_privilege('authenticated','public.set_pcp_image_edges(uuid,text[],integer,text)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.set_pcp_image_edges(uuid,text[],integer,text)','EXECUTE')
 OR has_function_privilege('anon','public.set_pcp_image_edges(uuid,text[],integer,text)','EXECUTE') THEN RAISE EXCEPTION 'PCP_IMAGE_KEY_RPC_METADATA_DRIFT'; END IF;
 IF md5(pg_get_functiondef('public.set_pcp_image_edges(uuid,text[],integer,text)'::regprocedure)) NOT IN('d86339b2f54d61c909112d3aa7d50387','fd35deea9e9b9ff6b74fed0dd20ae59a')
 OR md5(pg_get_viewdef('sector_workspace.pcp_import_rows'::regclass,true)) NOT IN('622b946f8142d7d6278cd104b5925c8b','66aaabb1fd949e729473f7edf5ae1511')
 OR (SELECT md5(pg_get_expr(polwithcheck,polrelid)) FROM pg_policy WHERE polrelid='public.pcp_piece_images'::regclass AND polname='pcp_images_insert') NOT IN('f43c3354470e605126aa9a781b35aec1','e467107f4245950964117431b5e50e3c') THEN RAISE EXCEPTION 'PCP_IMAGE_KEY_SOURCE_DRIFT'; END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.pcp_import_rows'::regclass AND attname='image_file_key_hash' AND NOT attisdropped) AND NOT coalesce((
   SELECT a.attgenerated='s' AND a.atttypid='text'::regtype AND md5(pg_get_expr(d.adbin,d.adrelid))=md5($key_expression$md5(upper(btrim(regexp_replace(replace(COALESCE((raw_cells ->> 23), ((normalized_payload -> 'raw_cells'::text) ->> 23), ''::text), chr(92), '/'::text), '^.*/'::text, ''::text))))$key_expression$)
   FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid='public.pcp_import_rows'::regclass AND a.attname='image_file_key_hash' AND NOT a.attisdropped),false) THEN RAISE EXCEPTION 'PCP_IMAGE_KEY_COLUMN_DRIFT'; END IF;
 IF to_regclass('public.pcp_import_rows_image_file_key_hash_idx') IS NOT NULL AND NOT coalesce((
   SELECT i.indisvalid AND i.indisready AND NOT i.indisunique AND i.indpred IS NULL AND i.indexprs IS NULL AND am.amname='btree'
    AND i.indrelid='public.pcp_import_rows'::regclass
    AND (SELECT array_agg(a.attname::text ORDER BY keys.ordinality) FROM unnest(i.indkey) WITH ORDINALITY keys(attnum,ordinality) JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=keys.attnum)=ARRAY['batch_id','image_file_key_hash']::text[]
   FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_am am ON am.oid=c.relam WHERE i.indexrelid=to_regclass('public.pcp_import_rows_image_file_key_hash_idx')),false) THEN RAISE EXCEPTION 'PCP_IMAGE_KEY_INDEX_DRIFT'; END IF;

 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.pcp_import_rows'::regclass AND attname='image_file_key_hash' AND NOT attisdropped) THEN
   IF pg_total_relation_size('public.pcp_import_rows'::regclass)>134217728 THEN RAISE EXCEPTION 'PCP_IMAGE_KEY_REWRITE_BUDGET_EXCEEDED'; END IF;
   ALTER TABLE public.pcp_import_rows ADD COLUMN image_file_key_hash text GENERATED ALWAYS AS (md5(upper(btrim(regexp_replace(replace(coalesce(raw_cells->>23,normalized_payload->'raw_cells'->>23,''),chr(92),'/'),'^.*/',''))))) STORED;
 END IF;
 CREATE INDEX IF NOT EXISTS pcp_import_rows_image_file_key_hash_idx ON public.pcp_import_rows(batch_id,image_file_key_hash);
 EXECUTE $view$CREATE OR REPLACE VIEW sector_workspace.pcp_import_rows WITH(security_barrier=true,security_invoker=true) AS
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
    created_at,
    image_file_key_hash
   FROM public.pcp_import_rows r
  WHERE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), 'pcp_import_rows'::text, to_jsonb(r.*));$view$;
 EXECUTE $policy$ALTER POLICY pcp_images_insert ON public.pcp_piece_images WITH CHECK ((((get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text])) OR has_permission('manage_pcp'::text)) AND (uploaded_by = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM promob_import_batches b
  WHERE (b.id = pcp_piece_images.batch_id))) AND (EXISTS ( SELECT 1
   FROM storage.objects o
  WHERE ((o.bucket_id = 'pcp-piece-images'::text) AND (o.name = pcp_piece_images.storage_path) AND (o.owner_id = (( SELECT auth.uid() AS uid))::text)))) AND (EXISTS ( SELECT 1
   FROM pcp_import_rows r
  WHERE ((r.batch_id = pcp_piece_images.batch_id) AND (r.image_file_key_hash = md5(pcp_piece_images.file_key)) AND (upper(btrim(regexp_replace(replace(COALESCE((r.raw_cells ->> 23), ((r.normalized_payload -> 'raw_cells'::text) ->> 23), ''::text), chr(92), '/'::text), '^.*/'::text, ''::text))) = pcp_piece_images.file_key))))))$policy$;
 EXECUTE $rpc$CREATE OR REPLACE FUNCTION public.set_pcp_image_edges(p_image_id uuid, p_sides text[], p_horizontal_axis integer, p_status text DEFAULT 'reviewed'::text)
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
   where batch_id=asset.batch_id and image_file_key_hash=md5(asset.file_key) and upper(btrim(regexp_replace(replace(coalesce(raw_cells->>23,normalized_payload->'raw_cells'->>23,''),chr(92),'/'),'^.*/','')))=asset.file_key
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
end $function$
$rpc$;
 IF md5(pg_get_functiondef('public.set_pcp_image_edges(uuid,text[],integer,text)'::regprocedure))<>'fd35deea9e9b9ff6b74fed0dd20ae59a'
 OR md5(pg_get_viewdef('sector_workspace.pcp_import_rows'::regclass,true))<>'66aaabb1fd949e729473f7edf5ae1511'
 OR (SELECT md5(pg_get_expr(polwithcheck,polrelid)) FROM pg_policy WHERE polrelid='public.pcp_piece_images'::regclass AND polname='pcp_images_insert')<>'e467107f4245950964117431b5e50e3c' THEN RAISE EXCEPTION 'PCP_IMAGE_KEY_INSTALL_INCOMPLETE'; END IF;
END $migration$;

