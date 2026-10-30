-- Read-only V2 contracts. Existing mutation engines and V1 exports remain valid.
-- A synchronous resource revision fences every page. as_of is informational.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';

CREATE TABLE private.consultation_paging_config_v2(id boolean PRIMARY KEY DEFAULT true CHECK(id),enabled boolean NOT NULL DEFAULT false,capture_enabled boolean NOT NULL DEFAULT false,generation bigint NOT NULL DEFAULT 0,CHECK(NOT enabled OR capture_enabled));
INSERT INTO private.consultation_paging_config_v2(id,enabled) VALUES(true,false);
ALTER TABLE private.consultation_paging_config_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.consultation_paging_config_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION private.consultation_paging_enabled_v2() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
 SELECT coalesce((SELECT enabled FROM private.consultation_paging_config_v2 WHERE id),false)
$f$;
REVOKE ALL ON FUNCTION private.consultation_paging_enabled_v2() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.consultation_paging_enabled_v2() TO authenticated;


CREATE FUNCTION private.consultation_projection_generation_v2() RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
 SELECT generation FROM private.consultation_paging_config_v2 WHERE id
$f$;
REVOKE ALL ON FUNCTION private.consultation_projection_generation_v2() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.consultation_projection_generation_v2() TO authenticated;

CREATE TABLE private.consultation_resource_revisions_v2(
 kind text NOT NULL CHECK(kind IN('general_lot','lot','order','authority')),
 target_id uuid NOT NULL,
 revision bigint NOT NULL DEFAULT 1,
 transaction_id bigint NOT NULL DEFAULT txid_current(),
 PRIMARY KEY(kind,target_id)
);
ALTER TABLE private.consultation_resource_revisions_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.consultation_resource_revisions_v2 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON private.consultation_resource_revisions_v2 TO authenticated;
CREATE POLICY consultation_revision_read_v2 ON private.consultation_resource_revisions_v2 FOR SELECT TO authenticated
 USING((SELECT public.can_view_order_consultation()) AND (SELECT private.ws_requested_sector()) IS NOT NULL
  AND private.sector_can_read((SELECT private.ws_requested_sector())) AND
 (kind='authority'
 OR kind='general_lot' AND EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id=target_id AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'promob_import_batches',to_jsonb(b)))
 OR kind='lot' AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=target_id AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_lots',to_jsonb(l)))
 OR kind='order' AND EXISTS(SELECT 1 FROM public.production_orders o WHERE o.id=target_id AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_orders',to_jsonb(o)))));

CREATE FUNCTION private.bump_consultation_revision_v2(p_kind text,p_id uuid) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $f$
 INSERT INTO private.consultation_resource_revisions_v2(kind,target_id) SELECT p_kind,p_id WHERE p_id IS NOT NULL
 ON CONFLICT(kind,target_id) DO UPDATE
 SET revision=consultation_resource_revisions_v2.revision+1,transaction_id=txid_current()
 WHERE consultation_resource_revisions_v2.transaction_id<>txid_current()
$f$;
REVOKE ALL ON FUNCTION private.bump_consultation_revision_v2(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.consultation_scope_keys_v2(p_row jsonb,p_relation text) RETURNS TABLE(kind text,target_id uuid)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE lot uuid; ord uuid; batch uuid; related record; piece uuid;
BEGIN
 IF p_row IS NULL THEN RETURN; END IF;
 IF p_relation IN('profiles','sector_profiles','sector_cells','cells','sectors','sector_access_config') THEN
  RETURN QUERY SELECT 'authority'::text,'00000000-0000-0000-0000-000000000000'::uuid WHERE '00000000-0000-0000-0000-000000000000' IS NOT NULL; RETURN;
 END IF;
 IF p_relation='ws_ownership' THEN
  IF p_row->>'relation_name' IN('profiles','cells','operators') THEN
   RETURN QUERY SELECT 'authority'::text,'00000000-0000-0000-0000-000000000000'::uuid WHERE '00000000-0000-0000-0000-000000000000' IS NOT NULL; RETURN;
  END IF;
  IF p_row->>'relation_name'='production_pieces' THEN
   SELECT to_jsonb(p) INTO p_row FROM public.production_pieces p WHERE p.id=(p_row->>'resource_id')::uuid;
   p_relation:='production_pieces';
  ELSIF p_row->>'relation_name'='production_lots' THEN
   SELECT to_jsonb(l) INTO p_row FROM public.production_lots l WHERE l.id=(p_row->>'resource_id')::uuid;
   p_relation:='production_lots';
  ELSIF p_row->>'relation_name'='production_orders' THEN
   SELECT to_jsonb(o) INTO p_row FROM public.production_orders o WHERE o.id=(p_row->>'resource_id')::uuid;
   p_relation:='production_orders';
  ELSIF p_row->>'relation_name'='promob_import_batches' THEN
   SELECT to_jsonb(b) INTO p_row FROM public.promob_import_batches b WHERE b.id=(p_row->>'resource_id')::uuid;
   p_relation:='promob_import_batches';
  ELSE RETURN; END IF;
 END IF;
 IF p_relation='external_packaging_decisions' THEN
  SELECT i.batch_id INTO batch FROM private.external_packaging_imports i WHERE i.id=(p_row->>'import_id')::uuid;
  IF batch IS NOT NULL THEN RETURN QUERY SELECT * FROM private.consultation_scope_keys_v2(jsonb_build_object('batch_id',batch),'external_packaging_imports'); END IF;
  RETURN;
 END IF;
 IF p_relation='production_orders' THEN
  ord:=(p_row->>'id')::uuid;
  RETURN QUERY SELECT 'order'::text,ord::uuid WHERE ord IS NOT NULL;
  FOR related IN SELECT l.id,l.pcp_import_batch_id FROM public.production_lots l
   WHERE l.production_order_id=ord OR l.order_id=ord ORDER BY l.id LOOP
   RETURN QUERY SELECT 'lot'::text,related.id::uuid WHERE related.id IS NOT NULL;
   RETURN QUERY SELECT 'general_lot'::text,related.pcp_import_batch_id::uuid WHERE related.pcp_import_batch_id IS NOT NULL;
  END LOOP;
  RETURN;
 END IF;
 IF p_relation IN('promob_import_batches','external_packaging_imports') THEN
  batch:=CASE WHEN p_relation='promob_import_batches' THEN (p_row->>'id')::uuid ELSE (p_row->>'batch_id')::uuid END;
  RETURN QUERY SELECT 'general_lot'::text,batch::uuid WHERE batch IS NOT NULL;
  FOR related IN SELECT l.id,coalesce(l.production_order_id,l.order_id) order_id FROM public.production_lots l
   WHERE l.pcp_import_batch_id=batch ORDER BY l.id LOOP
   RETURN QUERY SELECT 'lot'::text,related.id::uuid WHERE related.id IS NOT NULL;
   RETURN QUERY SELECT 'order'::text,related.order_id::uuid WHERE related.order_id IS NOT NULL;
  END LOOP;
  RETURN;
 END IF;
 lot:=CASE WHEN p_relation='production_lots' THEN (p_row->>'id')::uuid ELSE (p_row->>'lot_id')::uuid END;
 ord:=coalesce((p_row->>'production_order_id')::uuid,(p_row->>'order_id')::uuid);
 batch:=(p_row->>'pcp_import_batch_id')::uuid;
 piece:=(p_row->>'piece_id')::uuid;
 IF lot IS NULL AND piece IS NOT NULL THEN
  SELECT p.lot_id,coalesce(ord,p.production_order_id),coalesce(batch,p.pcp_import_batch_id) INTO lot,ord,batch
  FROM public.production_pieces p WHERE p.id=piece;
 END IF;
 IF lot IS NOT NULL THEN
  SELECT l.production_order_id,l.order_id,l.pcp_import_batch_id INTO related FROM public.production_lots l WHERE l.id=lot;
  IF FOUND THEN ord:=coalesce(ord,related.production_order_id,related.order_id);batch:=coalesce(batch,related.pcp_import_batch_id); END IF;
 END IF;
 RETURN QUERY SELECT 'lot'::text,lot::uuid WHERE lot IS NOT NULL;
 RETURN QUERY SELECT 'order'::text,ord::uuid WHERE ord IS NOT NULL;
 RETURN QUERY SELECT 'general_lot'::text,batch::uuid WHERE batch IS NOT NULL;
END $f$;
REVOKE ALL ON FUNCTION private.consultation_scope_keys_v2(jsonb,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.track_consultation_revision_v2() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE rows_sql text; key record;
BEGIN
 IF NOT private.consultation_paging_enabled_v2() THEN RETURN NULL; END IF;
 rows_sql:=CASE TG_OP WHEN 'INSERT' THEN 'SELECT to_jsonb(n) data FROM consultation_new_rows n'
 WHEN 'DELETE' THEN 'SELECT to_jsonb(o) data FROM consultation_old_rows o'
 ELSE 'SELECT to_jsonb(o) data FROM consultation_old_rows o UNION ALL SELECT to_jsonb(n) data FROM consultation_new_rows n' END;
 -- One ordered, deduplicated resource set per SQL statement. Reads do not
 -- acquire these row locks and never wait for an import's revision update.
 FOR key IN EXECUTE 'SELECT DISTINCT k.kind,k.target_id FROM ('||rows_sql||') bodies
  CROSS JOIN LATERAL private.consultation_scope_keys_v2(bodies.data,$1) k WHERE k.target_id IS NOT NULL ORDER BY k.kind,k.target_id'
 USING TG_TABLE_NAME LOOP
  PERFORM private.bump_consultation_revision_v2(key.kind,key.target_id);
 END LOOP;
 RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION private.track_consultation_revision_v2() FROM PUBLIC,anon,authenticated,service_role;
DO $triggers$
DECLARE relation text;
BEGIN
 FOREACH relation IN ARRAY ARRAY['public.production_pieces','public.production_lots','public.production_orders',
 'public.promob_import_batches','private.external_packaging_decisions','private.external_packaging_imports',
 'public.production_lot_items','public.production_stage_readings','public.production_routes',
 'public.production_collection_events','public.production_entries','public.profiles','public.sector_profiles','public.sector_cells',
 'public.cells','public.sectors','private.sector_access_config','private.ws_ownership'] LOOP
  IF to_regclass(relation) IS NOT NULL THEN
   EXECUTE format('CREATE TRIGGER consultation_revision_insert_v2 AFTER INSERT ON %s REFERENCING NEW TABLE AS consultation_new_rows FOR EACH STATEMENT EXECUTE FUNCTION private.track_consultation_revision_v2()',relation);
   EXECUTE format('CREATE TRIGGER consultation_revision_update_v2 AFTER UPDATE ON %s REFERENCING OLD TABLE AS consultation_old_rows NEW TABLE AS consultation_new_rows FOR EACH STATEMENT EXECUTE FUNCTION private.track_consultation_revision_v2()',relation);
   EXECUTE format('CREATE TRIGGER consultation_revision_delete_v2 AFTER DELETE ON %s REFERENCING OLD TABLE AS consultation_old_rows FOR EACH STATEMENT EXECUTE FUNCTION private.track_consultation_revision_v2()',relation);
  END IF;
 END LOOP;
END $triggers$;

CREATE FUNCTION private.consultation_fold_v2(value text) RETURNS text
 LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $f$
 SELECT regexp_replace(normalize(lower(coalesce(value,'')),NFD),'[̀-ͯ]','','g')
$f$;
CREATE FUNCTION private.consultation_step_v2(value text) RETURNS text
 LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $f$
 SELECT CASE replace(replace(regexp_replace(btrim(private.consultation_fold_v2(value)),'\s+','_','g'),'_',''),'-','')
 WHEN 'corte' THEN 'cut' WHEN 'cutting' THEN 'cut' WHEN 'borda' THEN 'edge' WHEN 'bordo' THEN 'edge' WHEN 'edging' THEN 'edge'
 WHEN 'drilling' THEN 'drill' WHEN 'fura' THEN 'drill' WHEN 'furacao' THEN 'drill' WHEN 'furadeira' THEN 'drill'
 WHEN 'usinagem' THEN 'cnc' WHEN 'usinagemcnc' THEN 'cnc' WHEN 'marcenaria' THEN 'joinery'
 WHEN 'separacao' THEN 'separation' WHEN 'packing' THEN 'packaging' WHEN 'embalagem' THEN 'packaging'
 WHEN 'dispatch' THEN 'shipping' WHEN 'expedition' THEN 'shipping' WHEN 'expedicao' THEN 'shipping'
 ELSE regexp_replace(btrim(private.consultation_fold_v2(value)),'\s+','_','g') END
$f$;
CREATE FUNCTION private.consultation_features_v2(p jsonb)
 RETURNS TABLE(categories text[],quantity numeric,state text,needs_review boolean,invalid_quantity boolean)
 LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $f$
DECLARE txt text:=private.consultation_fold_v2(coalesce(p->>'piece_name','')||' '||coalesce(p->>'description',''));
 mat text:=private.consultation_fold_v2(p->>'material'); item record; required text[]; completed text[];
BEGIN
 categories:='{}'; needs_review:=false;
 FOR item IN SELECT * FROM (VALUES
 ('tamburato','\mtamburato\M'),('sorrento','\msorrento\M'),('pivotante','\mpivotantes?\M'),
 ('mao_francesa','\mmao[\s-]+francesa\M'),('mao_amiga','\mmao[\s-]+amiga\M'),('gallardo','\mgallardos?\M'),
 ('maranello','\mmaranell?os?\M'),('regua','\mreguas?\M'),('paileo','\mpaileos?\M'),('painel_edi','\mpaine(l|is)[\s_-]+edi\M')) rules(code,pattern) LOOP
  IF txt~item.pattern THEN categories:=array_append(categories,item.code);
  ELSIF mat~item.pattern THEN needs_review:=true; END IF;
 END LOOP;
 IF coalesce((p->>'manual_joinery')::boolean,false) OR coalesce((p->>'requires_joinery')::boolean,false)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(nullif(p->'route_steps','null'),'[]')) s WHERE private.consultation_step_v2(s)='joinery')
 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(nullif(p->'completed_steps','null'),'[]')) s WHERE private.consultation_step_v2(s)='joinery')
 OR private.consultation_step_v2(p->>'current_stage')='joinery'
 OR categories && ARRAY['tamburato','sorrento','pivotante','mao_francesa','gallardo','maranello','regua','paileo','painel_edi']
 THEN categories:=array_append(categories,'joinery'); END IF;
 IF coalesce((p->>'length')::numeric,0)<=0 OR coalesce((p->>'width')::numeric,0)<=0 THEN needs_review:=true; END IF;
 IF coalesce((p->>'length')::numeric,0)>1200 AND coalesce((p->>'width')::numeric,0)>1200 THEN
  IF txt~'\m(painel|paineis)\M' THEN categories:=array_append(categories,'painel_grande');
  ELSE
   IF cardinality(array_remove(categories,'joinery'))=0 THEN needs_review:=true; END IF;
   categories:=array_append(categories,'dimensao_especial');
  END IF;
 END IF;
 IF categories @> ARRAY['paileo','painel_edi'] OR btrim(txt)='' THEN needs_review:=true; END IF;
 invalid_quantity:=coalesce((p->>'quantity')::numeric,0)<=0;
 quantity:=greatest(coalesce((p->>'quantity')::numeric,0),0);
 SELECT coalesce(array_agg(DISTINCT step) FILTER(WHERE step<>'' AND step NOT IN('packaging','shipping')),'{}')
 INTO required FROM (SELECT private.consultation_step_v2(s) step FROM jsonb_array_elements_text(coalesce(nullif(p->'route_steps','null'),'[]')) s) v;
 SELECT coalesce(array_agg(private.consultation_step_v2(s)),'{}') INTO completed FROM jsonb_array_elements_text(coalesce(nullif(p->'completed_steps','null'),'[]')) s;
 state:=CASE WHEN coalesce((p->>'is_documented_missing')::boolean,false) THEN 'pending'
  WHEN coalesce((p->>'is_blocked')::boolean,false) THEN 'blocked'
  WHEN cardinality(required)=0 THEN 'unknown' WHEN required<@completed THEN 'completed' ELSE 'pending' END;
 IF coalesce((p->>'is_documented_missing')::boolean,false) IS NOT TRUE THEN needs_review:=needs_review OR state='unknown' OR invalid_quantity; END IF;
 RETURN NEXT;
END $f$;

CREATE FUNCTION private.consultation_measures_v2(p jsonb) RETURNS numeric[]
 LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $f$
DECLARE descr text; sequences text[]; values numeric[]; token text; result numeric[]; doc boolean:=coalesce((p->>'is_documented_missing')::boolean,false);
BEGIN
 FOR descr IN SELECT value FROM unnest(CASE WHEN doc THEN ARRAY[coalesce(p->>'source_description',p->>'piece_name',p->>'description')] ELSE ARRAY[p->>'piece_name',p->>'description'] END) value LOOP
  SELECT array_agg(parts[1]) INTO sequences FROM regexp_matches(coalesce(descr,''),'(?<![\d.,])(\d+(?:[.,]\d+)?\s*[x×]\s*\d+(?:[.,]\d+)?\s*[x×]\s*\d+(?:[.,]\d+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?)*)(?![\d.,])','gi') parts;
  IF cardinality(sequences)=1 THEN
   values:='{}';
   FOREACH token IN ARRAY regexp_split_to_array(sequences[1],'[x×]','i') LOOP values:=array_append(values,replace(btrim(token),',','.')::numeric); END LOOP;
   IF NOT EXISTS(SELECT 1 FROM unnest(values) v WHERE v<=0) THEN RETURN values; END IF;
  END IF;
 END LOOP;
 IF doc AND coalesce((p->>'physical_identity_available')::boolean,false) IS NOT TRUE THEN RETURN '{}'; END IF;
 SELECT array_agg(CASE WHEN v>0 THEN v ELSE NULL END ORDER BY ord) INTO result
 FROM unnest(ARRAY[coalesce((p->>'length')::numeric,(p->>'height')::numeric),(p->>'width')::numeric,(p->>'thickness')::numeric]) WITH ORDINALITY s(v,ord);
 RETURN result;
END $f$;
CREATE FUNCTION private.consultation_matches_v2(p jsonb,categories text[],state text,needs_review boolean,filters jsonb) RETURNS boolean
 LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $f$
DECLARE cat text:=coalesce(filters->>'category','all'); status text:=coalesce(filters->>'status','all');
 terms text[]; term text; seq numeric[]; completed numeric[]; prefix text; pos integer; n integer; ok boolean; part numeric;
BEGIN
 IF coalesce(filters->>'population','original') NOT IN('original','replacement') OR cat NOT IN('all','special','large','tamburato','sorrento','pivotante','mao_francesa','mao_amiga','gallardo','maranello','regua','paileo','painel_edi','joinery','painel_grande','dimensao_especial')
 OR status NOT IN('all','pending','completed','blocked','unknown','review') OR jsonb_typeof(filters)<>'object'
 OR length(coalesce(filters->>'descriptionSearch',''))>240 OR length(coalesce(filters->>'search',''))>240 THEN
  RAISE EXCEPTION 'CONSULTATION_FILTER_INVALID' USING errcode='22023';
 END IF;
 IF (coalesce((p->>'is_replacement')::boolean,false)) IS DISTINCT FROM (coalesce(filters->>'population','original')='replacement') THEN RETURN false; END IF;
 IF cat<>'all' AND NOT (cat='special' AND cardinality(categories)>0 OR cat='large' AND categories&&ARRAY['painel_grande','dimensao_especial'] OR cat=ANY(categories)) THEN RETURN false; END IF;
 IF status<>'all' AND NOT (status='review' AND needs_review OR status='pending' AND state<>'completed' OR status=state) THEN RETURN false; END IF;
 terms:=regexp_split_to_array(btrim(private.consultation_fold_v2(filters->>'descriptionSearch')),'\s+');
 FOREACH term IN ARRAY terms LOOP
  IF term<>'' AND strpos(coalesce(p->>'_consultation_description_text',private.consultation_fold_v2(coalesce(p->>'piece_name','')||' '||coalesce(p->>'description','')||' '||coalesce(p->>'source_description',''))),term)=0 THEN RETURN false; END IF;
 END LOOP;
 FOREACH term IN ARRAY regexp_split_to_array(btrim(private.consultation_fold_v2(filters->>'search')),'\s+') LOOP
  IF term<>'' AND strpos(coalesce(p->>'_consultation_search_text',private.consultation_fold_v2(concat_ws(' ',p->>'piece_name',p->>'description',p->>'traceability_code',p->>'piece_code',p->>'machining_code',p->>'machining_side_a',p->>'machining_side_b',p->>'order_number',p->>'lot_code',p->>'general_lot_code'))),term)=0 THEN RETURN false; END IF;
 END LOOP;
 IF filters ? 'measure' AND filters->'measure'<>'null'::jsonb THEN
  IF jsonb_typeof(filters->'measure')<>'object' OR jsonb_typeof(filters->'measure'->'completed')<>'array'
   OR jsonb_array_length(filters->'measure'->'completed')>8 THEN RAISE EXCEPTION 'CONSULTATION_MEASURE_INVALID' USING errcode='22023'; END IF;
  SELECT coalesce(array_agg(value::numeric),'{}') INTO completed FROM jsonb_array_elements_text(filters->'measure'->'completed');
  prefix:=filters->'measure'->>'prefix'; n:=cardinality(completed)+CASE WHEN prefix IS NULL THEN 0 ELSE 1 END;
  IF n>0 THEN
   IF jsonb_typeof(p->'_consultation_measures')='array' THEN SELECT coalesce(array_agg(v::numeric),'{}') INTO seq FROM jsonb_array_elements_text(p->'_consultation_measures') v; ELSE seq:=private.consultation_measures_v2(p); END IF; ok:=false;
   FOR pos IN 1..greatest(cardinality(seq)-n+1,0) LOOP
    ok:=true;
    FOR j IN 1..cardinality(completed) LOOP IF seq[pos+j-1] IS DISTINCT FROM completed[j] THEN ok:=false;EXIT;END IF; END LOOP;
    IF ok AND prefix IS NOT NULL THEN
     part:=seq[pos+cardinality(completed)];
     ok:=part>0 AND (starts_with(trim_scale(part)::text,prefix) OR prefix~'^[0-9]+([.][0-9]*)?$' AND nullif(prefix,'')::numeric=part);
    END IF;
    IF ok THEN RETURN true; END IF;
   END LOOP;
   RETURN false;
  END IF;
 END IF;
 RETURN true;
END $f$;


-- Derived read features are maintained once per changed piece. They do not
-- alter any physical piece, routing, quantity, operation, audit or source row.
CREATE TABLE private.consultation_piece_features_v2(
 piece_id uuid PRIMARY KEY REFERENCES public.production_pieces(id) ON DELETE CASCADE,
 generation bigint NOT NULL,
 is_replacement boolean NOT NULL,
 categories text[] NOT NULL,quantity numeric NOT NULL,state text NOT NULL,
 needs_review boolean NOT NULL,invalid_quantity boolean NOT NULL,filter_body jsonb NOT NULL
);
ALTER TABLE private.consultation_piece_features_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.consultation_piece_features_v2 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON private.consultation_piece_features_v2 TO authenticated;
CREATE POLICY consultation_feature_read_v2 ON private.consultation_piece_features_v2 FOR SELECT TO authenticated
 USING((SELECT public.can_view_order_consultation()) AND EXISTS(
 SELECT 1 FROM public.production_pieces p WHERE p.id=piece_id
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))));

CREATE FUNCTION private.upsert_consultation_feature_v2(p jsonb,p_generation bigint) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE f record; filter jsonb; old_hash text; new_hash text;
BEGIN
 SELECT * INTO f FROM private.consultation_features_v2(p);
 SELECT jsonb_object_agg(key,value) INTO filter FROM jsonb_each(p)
 WHERE key=ANY(ARRAY['id','piece_name','description','length','height','width','thickness','quantity','is_replacement',
 'traceability_code','piece_code','machining_code','machining_side_a','machining_side_b','order_number','lot_code','general_lot_code']);
 filter:=filter||jsonb_build_object('_consultation_description_text',private.consultation_fold_v2(coalesce(p->>'piece_name','')||' '||coalesce(p->>'description','')),
 '_consultation_search_text',private.consultation_fold_v2(concat_ws(' ',p->>'piece_name',p->>'description',p->>'traceability_code',p->>'piece_code',p->>'machining_code',p->>'machining_side_a',p->>'machining_side_b',p->>'order_number',p->>'lot_code',p->>'general_lot_code')),
 '_consultation_measures',to_jsonb(private.consultation_measures_v2(p)));

 SELECT c.filter_body->>'_source_enrichment_hash' INTO old_hash FROM private.consultation_piece_features_v2 c WHERE c.piece_id=(p->>'id')::uuid;
 new_hash:=md5(jsonb_build_array(p->'length',p->'height',p->'width',p->'thickness',p->'material',
 p->'manual_joinery',p->'requires_joinery',p->'is_active',p->'is_replacement',
 private.consultation_fold_v2(btrim(p->>'status')) IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida'),
 private.consultation_step_v2(p->>'current_stage')='joinery' OR EXISTS(
 SELECT 1 FROM jsonb_array_elements_text(coalesce(nullif(p->'route_steps','null'),'[]')||coalesce(nullif(p->'completed_steps','null'),'[]')) s
 WHERE private.consultation_step_v2(s)='joinery'))::text);
 filter:=filter||jsonb_build_object('_source_enrichment_hash',new_hash);

 INSERT INTO private.consultation_piece_features_v2(piece_id,generation,is_replacement,categories,quantity,state,needs_review,invalid_quantity,filter_body)
 VALUES((p->>'id')::uuid,p_generation,coalesce((p->>'is_replacement')::boolean,false),f.categories,f.quantity,f.state,f.needs_review,f.invalid_quantity,filter)
 ON CONFLICT(piece_id) DO UPDATE SET generation=excluded.generation,is_replacement=excluded.is_replacement,
 categories=excluded.categories,quantity=excluded.quantity,state=excluded.state,needs_review=excluded.needs_review,invalid_quantity=excluded.invalid_quantity,filter_body=excluded.filter_body;
 IF old_hash IS DISTINCT FROM new_hash AND to_regprocedure('private.refresh_consultation_source_reference_v2(uuid)') IS NOT NULL THEN
  PERFORM private.refresh_consultation_source_reference_v2((p->>'id')::uuid);
 END IF;
END $f$;
REVOKE ALL ON FUNCTION private.upsert_consultation_feature_v2(jsonb,bigint) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION private.capture_consultation_features_v2() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE cfg private.consultation_paging_config_v2; row record;
BEGIN
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id;
 IF NOT cfg.capture_enabled THEN RETURN NULL; END IF;
 IF TG_OP='DELETE' THEN
  FOR row IN SELECT o.id FROM consultation_feature_old_rows o LOOP
   IF to_regprocedure('private.refresh_consultation_source_reference_v2(uuid)') IS NOT NULL THEN PERFORM private.refresh_consultation_source_reference_v2(row.id); END IF;
  END LOOP;
 ELSE
  FOR row IN SELECT to_jsonb(n) body FROM consultation_feature_new_rows n LOOP
   PERFORM private.upsert_consultation_feature_v2(row.body,cfg.generation);
  END LOOP;
 END IF;
 RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION private.capture_consultation_features_v2() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER consultation_features_insert_v2 AFTER INSERT ON public.production_pieces
 REFERENCING NEW TABLE AS consultation_feature_new_rows FOR EACH STATEMENT EXECUTE FUNCTION private.capture_consultation_features_v2();
CREATE TRIGGER consultation_features_update_v2 AFTER UPDATE ON public.production_pieces
 REFERENCING NEW TABLE AS consultation_feature_new_rows FOR EACH STATEMENT EXECUTE FUNCTION private.capture_consultation_features_v2();
CREATE TRIGGER consultation_features_delete_v2 AFTER DELETE ON public.production_pieces
 REFERENCING OLD TABLE AS consultation_feature_old_rows FOR EACH STATEMENT EXECUTE FUNCTION private.capture_consultation_features_v2();

-- Maintenance-only rollout. Capture first, backfill small locked chunks, then
-- activate only when every active piece has a current projection generation.
-- Re-enabling after capture was stopped always starts a new generation.
CREATE FUNCTION private.start_consultation_projection_v2() RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE cfg private.consultation_paging_config_v2;
BEGIN
 UPDATE private.consultation_paging_config_v2 SET enabled=false,capture_enabled=true,generation=generation+1 WHERE id RETURNING * INTO cfg;
 RETURN jsonb_build_object('generation',cfg.generation,'enabled',false,'capture_enabled',true);
END $f$;
CREATE FUNCTION private.backfill_consultation_projection_v2(p_limit integer DEFAULT 250) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE cfg private.consultation_paging_config_v2; row record; n integer:=0; pending boolean;
BEGIN
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id;
 IF NOT cfg.capture_enabled OR cfg.enabled OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'CONSULTATION_PROJECTION_PREPARATION_REQUIRED'; END IF;
 FOR row IN SELECT to_jsonb(p) body FROM public.production_pieces p
  WHERE NOT EXISTS(SELECT 1 FROM private.consultation_piece_features_v2 c WHERE c.piece_id=p.id AND c.generation=cfg.generation)
  ORDER BY p.id LIMIT p_limit FOR SHARE OF p SKIP LOCKED LOOP
  PERFORM private.upsert_consultation_feature_v2(row.body,cfg.generation); n:=n+1;
 END LOOP;
 SELECT EXISTS(SELECT 1 FROM public.production_pieces p WHERE NOT EXISTS(
  SELECT 1 FROM private.consultation_piece_features_v2 c WHERE c.piece_id=p.id AND c.generation=cfg.generation)) INTO pending;
 RETURN jsonb_build_object('processed',n,'pending',pending,'generation',cfg.generation);
END $f$;
CREATE FUNCTION private.activate_consultation_paging_v2() RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE cfg private.consultation_paging_config_v2;
BEGIN
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id FOR UPDATE;
 IF NOT cfg.capture_enabled OR EXISTS(SELECT 1 FROM public.production_pieces p
  WHERE NOT EXISTS(SELECT 1 FROM private.consultation_piece_features_v2 c WHERE c.piece_id=p.id AND c.generation=cfg.generation))
 THEN RAISE EXCEPTION 'CONSULTATION_PROJECTION_INCOMPLETE'; END IF;
 IF to_regclass('private.consultation_source_features_v2') IS NOT NULL AND EXISTS(
 SELECT 1 FROM private.external_packaging_imports i WHERE i.is_active AND i.state='completed' AND i.source_kind='official_csv'
 AND coalesce((i.summary->>'source_row_count')::integer,-1)<>(SELECT count(*) FROM private.consultation_source_features_v2 c
 WHERE c.import_id=i.id AND c.generation=cfg.generation AND c.fingerprint=i.fingerprint))
 THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_PROJECTION_INCOMPLETE'; END IF;
 UPDATE private.consultation_paging_config_v2 SET enabled=true WHERE id;
 RETURN jsonb_build_object('enabled',true,'generation',cfg.generation);
END $f$;
REVOKE ALL ON FUNCTION private.start_consultation_projection_v2(),private.backfill_consultation_projection_v2(integer),private.activate_consultation_paging_v2()
 FROM PUBLIC,anon,authenticated,service_role;


CREATE FUNCTION private.consultation_feature_query_v2(p_kind text) RETURNS text
 LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $f$
DECLARE base text:=$query$
 SELECT p.id,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity,c.is_replacement
 FROM public.production_pieces p JOIN private.consultation_piece_features_v2 c ON c.piece_id=p.id
 WHERE __SCOPE__ AND p.is_active IS TRUE
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND p.id>=coalesce($3,'00000000-0000-0000-0000-000000000000'::uuid) AND ($3 IS NULL OR p.id>$3)
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))
 AND ($5 IS NULL OR private.consultation_matches_v2(c.filter_body,c.categories,c.state,c.needs_review,$5))
 ORDER BY p.id LIMIT $4
$query$; direct text; legacy text;
BEGIN
 IF p_kind='general_lot' THEN
  direct:='p.pcp_import_batch_id=$2';
  legacy:='p.pcp_import_batch_id IS NULL AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p.lot_id AND l.pcp_import_batch_id=$2)';
 ELSIF p_kind='lot' THEN direct:='p.lot_id=$2';
 ELSIF p_kind='order' THEN
  direct:='p.production_order_id=$2';
  legacy:='p.production_order_id IS NULL AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p.lot_id AND coalesce(l.production_order_id,l.order_id)=$2)';
 ELSE RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 IF legacy IS NULL THEN RETURN replace(base,'__SCOPE__',direct); END IF;
 -- Bound each disjoint branch after its filters, before merging candidates.
 -- A normal cursor click cannot sort/serialize the entire direct batch.
 RETURN 'SELECT * FROM ('||replace(base,'__SCOPE__',direct)||') direct_rows UNION ALL SELECT * FROM ('||
 replace(base,'__SCOPE__',legacy)||') legacy_rows ORDER BY 1 LIMIT $4';
END $f$;

-- The measured RLS selectivity estimates chose Bitmap+Sort for 5k rows even
-- with LIMIT 51. Keep these planner preferences local to bounded cursor reads;
-- full aggregations retain the normal planner choices and every RLS predicate.
CREATE FUNCTION private.consultation_feature_page_v2(p_kind text,p_id uuid,p_after uuid,p_limit integer,p_filters jsonb)
 RETURNS TABLE(piece_id uuid,categories text[],quantity numeric,state text,needs_review boolean,invalid_quantity boolean,is_replacement boolean)
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog SET enable_bitmapscan=off SET enable_sort=off AS $f$
BEGIN
 RETURN QUERY EXECUTE private.consultation_feature_query_v2(p_kind) USING p_kind,p_id,p_after,p_limit,p_filters;
END $f$;

CREATE FUNCTION private.consultation_authorized_features_v2(p_kind text,p_id uuid,p_after uuid DEFAULT NULL,p_limit integer DEFAULT NULL,p_filters jsonb DEFAULT NULL)
 RETURNS TABLE(piece_id uuid,categories text[],quantity numeric,state text,needs_review boolean,invalid_quantity boolean,is_replacement boolean)
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
BEGIN
 IF p_limit IS NULL THEN
  RETURN QUERY EXECUTE private.consultation_feature_query_v2(p_kind) USING p_kind,p_id,p_after,p_limit,p_filters;
 ELSE
  RETURN QUERY SELECT * FROM private.consultation_feature_page_v2(p_kind,p_id,p_after,p_limit,p_filters);
 END IF;
END $f$;

CREATE FUNCTION private.consultation_context_v2(p_kind text,p_id uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
DECLARE record jsonb; lots jsonb; orders jsonb; batches jsonb; selected uuid:=private.ws_requested_sector();
BEGIN
 IF NOT public.can_view_order_consultation() OR selected IS NULL OR NOT private.sector_can_read(selected) THEN RAISE EXCEPTION 'ORDER_CONSULTATION_ACCESS_DENIED' USING errcode='42501'; END IF;
 IF p_kind NOT IN('general_lot','lot','order') OR p_id IS NULL THEN RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 IF p_kind='general_lot' THEN SELECT to_jsonb(b) INTO record FROM public.promob_import_batches b WHERE b.id=p_id AND private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b));
 ELSIF p_kind='lot' THEN SELECT to_jsonb(l) INTO record FROM public.production_lots l WHERE l.id=p_id AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l));
 ELSE SELECT to_jsonb(o) INTO record FROM public.production_orders o WHERE o.id=p_id AND private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o)); END IF;
 IF record IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id,'lot_code',l.lot_code,'order_number',l.order_number,'production_order_id',l.production_order_id,'order_id',l.order_id,'pcp_import_batch_id',l.pcp_import_batch_id,'general_lot_code',l.general_lot_code,'customer_name',l.customer_name,'created_at',l.created_at,'detail_archived_at',l.detail_archived_at,'status',l.status,'current_status',l.current_status) ORDER BY l.id),'[]')
 INTO lots FROM public.production_lots l WHERE CASE p_kind WHEN 'general_lot' THEN l.pcp_import_batch_id=p_id WHEN 'lot' THEN l.id=p_id ELSE l.production_order_id=p_id OR l.order_id=p_id END
 AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'general_lot_code',b.general_lot_code,'file_name',b.file_name,'created_at',b.created_at,'production_archived',b.production_archived,'production_closed_at',b.production_closed_at,'documented_missing_parts',b.documented_missing_parts) ORDER BY b.id),'[]') INTO batches
 FROM public.promob_import_batches b WHERE (p_kind='general_lot' AND b.id=p_id OR b.id IN(SELECT (l->>'pcp_import_batch_id')::uuid FROM jsonb_array_elements(lots) l))
 AND private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'order_code',o.order_code,'order_number',o.order_number,'customer_order_number',o.customer_order_number,'system_order_number',o.system_order_number,'customer_name',o.customer_name,'created_at',o.created_at) ORDER BY o.id),'[]') INTO orders
 FROM public.production_orders o WHERE (p_kind='order' AND o.id=p_id OR o.id IN(SELECT coalesce((l->>'production_order_id')::uuid,(l->>'order_id')::uuid) FROM jsonb_array_elements(lots) l))
 AND private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o));
 -- Header DTOs expose the same fields as V1, never raw import metadata.
 IF p_kind='general_lot' THEN SELECT b INTO record FROM jsonb_array_elements(batches) b WHERE b->>'id'=p_id::text;
 ELSIF p_kind='lot' THEN SELECT l INTO record FROM jsonb_array_elements(lots) l WHERE l->>'id'=p_id::text;
 ELSE SELECT o INTO record FROM jsonb_array_elements(orders) o WHERE o->>'id'=p_id::text; END IF;
 IF record IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('kind',p_kind,'id',p_id,'record',record,'lots',lots,'orders',orders,'batches',batches);
END $f$;

CREATE FUNCTION private.consultation_target_exists_v2(p_kind text,p_id uuid) RETURNS boolean
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
DECLARE selected uuid:=private.ws_requested_sector(); found boolean;
BEGIN
 IF NOT public.can_view_order_consultation() OR selected IS NULL OR NOT private.sector_can_read(selected) THEN
  RAISE EXCEPTION 'ORDER_CONSULTATION_ACCESS_DENIED' USING errcode='42501'; END IF;
 IF p_kind NOT IN('general_lot','lot','order') OR p_id IS NULL THEN RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 IF p_kind='general_lot' THEN SELECT EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id=p_id AND private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b))) INTO found;
 ELSIF p_kind='lot' THEN SELECT EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p_id AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l))) INTO found;
 ELSE SELECT EXISTS(SELECT 1 FROM public.production_orders o WHERE o.id=p_id AND private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o))) INTO found; END IF;
 RETURN found;
END $f$;

CREATE FUNCTION public.get_order_consultation_revision_v2(p_kind text,p_target_id uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
DECLARE found boolean; revision text;
BEGIN
 found:=private.consultation_target_exists_v2(p_kind,p_target_id);
 IF NOT private.consultation_paging_enabled_v2() THEN RAISE EXCEPTION 'CONSULTATION_PAGING_DISABLED' USING errcode='55000'; END IF;
 IF NOT found THEN RETURN jsonb_build_object('version',2,'found',false,'sector_id',private.ws_requested_sector()); END IF;
 SELECT coalesce((SELECT r.revision::text FROM private.consultation_resource_revisions_v2 r WHERE r.kind=p_kind AND r.target_id=p_target_id),'0')||'.'||
 coalesce((SELECT r.revision::text FROM private.consultation_resource_revisions_v2 r WHERE r.kind='authority' AND r.target_id='00000000-0000-0000-0000-000000000000'),'0')||'.'||private.consultation_projection_generation_v2()::text||'.'||md5(auth.uid()::text||private.ws_requested_sector()::text) INTO revision;
 RETURN jsonb_build_object('version',2,'found',true,'sector_id',private.ws_requested_sector(),'revision',revision);
END $f$;

CREATE FUNCTION private.consultation_physical_rows_v2(p_kind text,p_id uuid,p_piece_ids uuid[] DEFAULT NULL)
 RETURNS TABLE(piece_id uuid,body jsonb) LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$

BEGIN
 RETURN QUERY EXECUTE $query$ SELECT p.id,jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot,'pcp_item',CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END) || jsonb_build_object(
 'machining_code',coalesce(nullif(btrim(p.machining_side_a),''),nullif(btrim(p.machining_side_b),'')),
 'environment',coalesce(nullif(p.environment_name,''),p.environment),
 'order_number',coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number),
 'lot_code',coalesce(nullif(p.lot_code,''),l.lot_code),
 'general_lot_code',coalesce(nullif(p.general_lot_code,''),l.general_lot_code,b.general_lot_code),
 'customer_name',coalesce(nullif(p.customer_name,''),o.customer_name,l.customer_name),
 'pcp_import_batch_id',coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id))
 FROM public.production_pieces p LEFT JOIN public.production_lots l ON l.id=p.lot_id
 LEFT JOIN public.production_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 LEFT JOIN public.promob_import_batches b ON b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id)
 LEFT JOIN public.production_lot_items item ON item.id=p.legacy_production_lot_item_id
 WHERE p.is_active IS TRUE AND ($3 IS NULL OR p.id=ANY($3)) AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND CASE $1 WHEN 'general_lot' THEN p.pcp_import_batch_id=$2 OR p.pcp_import_batch_id IS NULL AND l.pcp_import_batch_id=$2
 WHEN 'lot' THEN p.lot_id=$2 WHEN 'order' THEN p.production_order_id=$2 OR p.production_order_id IS NULL AND coalesce(l.production_order_id,l.order_id)=$2 ELSE false END
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))
$query$ USING p_kind,p_id,p_piece_ids;
END
$f$;
-- Missing products are source rows, never a page of physical UUIDs. This narrow
-- definer uses the existing complete-lot read authorizer and official ledger.
CREATE FUNCTION private.consultation_official_info_v2(p_batch_id uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE selected uuid; result jsonb;
BEGIN
 selected:=private.external_packaging_authorize(p_batch_id,false);
 SELECT jsonb_build_object('id',i.id,'import_id',i.id,'state',i.state,'file_name',i.file_name,
 'source_item_count',i.summary->'source_row_count','source_quantity_total',i.summary->'declared_missing_quantity',
 'source_row_count',i.summary->'source_row_count','declared_missing_quantity',i.summary->'declared_missing_quantity',
 'processing',EXISTS(SELECT 1 FROM private.external_packaging_imports pending WHERE pending.batch_id=p_batch_id AND pending.state='applying'))
 INTO result FROM private.external_packaging_imports i WHERE i.batch_id=p_batch_id AND i.sector_id=selected
 AND i.source_kind='official_csv' AND i.is_active AND i.state='completed' ORDER BY i.completed_at DESC,i.id DESC LIMIT 1;
 RETURN result;
END $f$;

CREATE FUNCTION private.consultation_source_rows_unchecked_v2(p_import_id uuid,p_after text DEFAULT NULL,p_limit integer DEFAULT NULL,p_source_rows integer[] DEFAULT NULL)
 RETURNS TABLE(row_key text,body jsonb) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE selected uuid; info jsonb; v_import_id uuid:=p_import_id; v_batch_id uuid; code text; result record;
BEGIN
 SELECT i.sector_id,i.batch_id,jsonb_build_object('id',i.id,'file_name',i.file_name,'created_at',i.created_at,
 'source_item_count',i.summary->'source_row_count','source_quantity_total',i.summary->'declared_missing_quantity')
 INTO selected,v_batch_id,info FROM private.external_packaging_imports i WHERE i.id=p_import_id AND i.source_kind='official_csv';
 IF v_import_id IS NULL THEN RETURN; END IF;
 IF jsonb_typeof(info->'source_item_count') IS DISTINCT FROM 'number' OR jsonb_typeof(info->'source_quantity_total') IS DISTINCT FROM 'number' THEN
  RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE' USING errcode='22023'; END IF;
 SELECT general_lot_code INTO code FROM public.promob_import_batches WHERE id=v_batch_id;
 FOR result IN
 WITH source_rows AS (
  SELECT d.*,coalesce(nullif(d.match_context->>'source_order',''),nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number) source_order
  FROM private.external_packaging_decisions d LEFT JOIN public.production_pieces p ON p.id=d.piece_id
  LEFT JOIN public.production_lots l ON l.id=p.lot_id LEFT JOIN public.production_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
  WHERE d.import_id=v_import_id AND d.source_row IS NOT NULL AND (p_source_rows IS NULL OR d.source_row=ANY(p_source_rows))
   AND (p_after IS NULL OR 'source:'||lpad(d.source_row::text,10,'0')>p_after)
 ), grouped AS (
  SELECT s.source_row,min(s.source_order) order_number,min(s.identifier) source_identifier,min(s.source_machining) source_machining,
   min(s.source_description) source_description,min(s.source_customer) source_customer,min(s.source_quantity) source_quantity,min(s.match_method) match_method,
   count(DISTINCT jsonb_build_array(s.source_order,s.identifier,s.source_machining,s.source_description,s.source_customer,s.source_quantity,s.match_method)) variants,
   array_agg(DISTINCT s.piece_id ORDER BY s.piece_id) FILTER(WHERE s.action='missing' AND s.piece_id IS NOT NULL) physical_ids,
   array_agg(DISTINCT s.root_piece_id ORDER BY s.root_piece_id) FILTER(WHERE s.action='missing' AND s.root_piece_id IS NOT NULL) root_ids
  FROM source_rows s GROUP BY s.source_row
 ), documented AS (
  SELECT 'source:'||lpad(g.source_row::text,10,'0') cursor,g.variants,g.source_quantity,
   coalesce(CASE WHEN g.source_quantity=1 AND g.match_method IN('barcode','order_item') AND cardinality(g.physical_ids)=1 AND cardinality(g.root_ids)=1 AND p.is_replacement IS NOT TRUE
    AND coalesce((SELECT own.sector_id FROM private.ws_ownership own WHERE own.relation_name='production_pieces' AND own.resource_id=p.id::text),private.ws_infer_sector('production_pieces',to_jsonb(p)))=selected THEN jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot) END,'{}')||
   jsonb_build_object('id','csv:'||v_import_id||':'||g.source_row,'source_row',g.source_row,'source_import_id',v_import_id,
    'is_documented_missing',true,'source_file_name',info->>'file_name','source_identifier',coalesce(g.source_identifier,''),
    'source_machining',coalesce(g.source_machining,''),'source_item_code',coalesce(g.source_machining,''),
    'source_description',coalesce(g.source_description,''),'source_customer',coalesce(g.source_customer,''),
    'source_quantity',g.source_quantity,'source_order_number',coalesce(g.order_number,''),'source_lot_code',code,
    'piece_name',coalesce(nullif(g.source_description,''),'Descrição não informada no CSV'),'description',coalesce(g.source_description,''),
    'customer_name',coalesce(g.source_customer,''),'order_number',coalesce(g.order_number,''),'general_lot_code',code,
    'quantity',g.source_quantity,'counted_quantity',g.source_quantity,'is_replacement',false,'is_active',true,'match_method',g.match_method,
    'source_only',coalesce(cardinality(g.physical_ids),0)=0,
    'physical_identity_available',g.source_quantity=1 AND g.match_method IN('barcode','order_item') AND cardinality(g.physical_ids)=1 AND cardinality(g.root_ids)=1 AND p.id IS NOT NULL AND p.is_replacement IS NOT TRUE AND coalesce((SELECT own.sector_id FROM private.ws_ownership own WHERE own.relation_name='production_pieces' AND own.resource_id=p.id::text),private.ws_infer_sector('production_pieces',to_jsonb(p)))=selected,
    'physical_reference_count',coalesce(cardinality(g.physical_ids),0),
    'physical_references_complete',coalesce(cardinality(g.physical_ids),0)<=200,
    'physical_piece_ids',CASE WHEN coalesce(cardinality(g.physical_ids),0)<=200 THEN to_jsonb(coalesce(g.physical_ids,'{}'::uuid[])) ELSE '[]'::jsonb END,
    'physical_root_piece_ids',CASE WHEN coalesce(cardinality(g.root_ids),0)<=200 THEN to_jsonb(coalesce(g.root_ids,'{}'::uuid[])) ELSE '[]'::jsonb END,
    'source_provenance',jsonb_build_object('import_id',v_import_id,'file_name',info->>'file_name','row_number',g.source_row,'match_method',g.match_method)
   ) data
  FROM grouped g LEFT JOIN public.production_pieces p ON p.id=CASE WHEN cardinality(g.root_ids)=1 THEN g.root_ids[1] END AND p.is_active IS TRUE AND p.is_replacement IS NOT TRUE
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND coalesce((SELECT own.sector_id FROM private.ws_ownership own WHERE own.relation_name='production_pieces' AND own.resource_id=p.id::text),private.ws_infer_sector('production_pieces',to_jsonb(p)))=selected
 )
 SELECT d.cursor,d.data,d.variants,d.source_quantity FROM documented d ORDER BY cursor LIMIT p_limit
 LOOP
  IF result.variants<>1 OR result.source_quantity IS NULL OR result.source_quantity NOT BETWEEN 1 AND 20000 THEN
   RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE' USING errcode='22023'; END IF;
  row_key:=result.cursor; body:=result.data; RETURN NEXT;
 END LOOP;
END $f$;
REVOKE ALL ON FUNCTION private.consultation_source_rows_unchecked_v2(uuid,text,integer,integer[]) FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE private.consultation_source_features_v2(
 import_id uuid NOT NULL REFERENCES private.external_packaging_imports(id) ON DELETE CASCADE,
 source_row integer NOT NULL CHECK(source_row>0),generation bigint NOT NULL,fingerprint text NOT NULL,
 row_key text NOT NULL,body jsonb NOT NULL,categories text[] NOT NULL,quantity numeric NOT NULL,state text NOT NULL,
 needs_review boolean NOT NULL,invalid_quantity boolean NOT NULL,reference_root_id uuid,
 PRIMARY KEY(import_id,source_row)
);
CREATE INDEX consultation_source_reference_v2_idx ON private.consultation_source_features_v2(reference_root_id) WHERE reference_root_id IS NOT NULL;
ALTER TABLE private.consultation_source_features_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.consultation_source_features_v2 FROM PUBLIC,anon,authenticated,service_role;


CREATE TABLE private.consultation_source_heads_v2(
 import_id uuid PRIMARY KEY REFERENCES private.external_packaging_imports(id) ON DELETE CASCADE,
 generation bigint NOT NULL,fingerprint text NOT NULL,prepared integer NOT NULL,expected integer NOT NULL,
 declared_quantity numeric NOT NULL,last_source_row integer NOT NULL DEFAULT 0
);
ALTER TABLE private.consultation_source_heads_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.consultation_source_heads_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX consultation_source_keyset_v2_idx ON private.consultation_source_features_v2(import_id,generation,fingerprint,row_key);

CREATE FUNCTION private.upsert_consultation_source_feature_v2(p_import uuid,p_fingerprint text,p_generation bigint,p_key text,p_body jsonb) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE f record; reference uuid; body jsonb:=p_body;
BEGIN
 SELECT * INTO f FROM private.consultation_features_v2(body);
 IF body->>'match_method' IN('barcode','order_item') AND (body->>'source_quantity')::integer=1 AND jsonb_array_length(body->'physical_root_piece_ids')=1 THEN
  reference:=(body->'physical_root_piece_ids'->>0)::uuid; END IF;
 body:=body||jsonb_build_object('_consultation_description_text',private.consultation_fold_v2(coalesce(body->>'piece_name','')||' '||coalesce(body->>'description','')||' '||coalesce(body->>'source_description','')),
 '_consultation_measures',to_jsonb(private.consultation_measures_v2(body)));
 INSERT INTO private.consultation_source_features_v2(import_id,source_row,generation,fingerprint,row_key,body,categories,quantity,state,needs_review,invalid_quantity,reference_root_id)
 VALUES(p_import,(body->>'source_row')::integer,p_generation,p_fingerprint,p_key,body,f.categories,f.quantity,f.state,f.needs_review,f.invalid_quantity,reference)
 ON CONFLICT(import_id,source_row) DO UPDATE SET generation=excluded.generation,fingerprint=excluded.fingerprint,row_key=excluded.row_key,
 body=excluded.body,categories=excluded.categories,quantity=excluded.quantity,state=excluded.state,needs_review=excluded.needs_review,
 invalid_quantity=excluded.invalid_quantity,reference_root_id=excluded.reference_root_id;
END $f$;
REVOKE ALL ON FUNCTION private.upsert_consultation_source_feature_v2(uuid,text,bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;


CREATE FUNCTION private.refresh_consultation_source_reference_v2(p_piece_id uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE linked record; source record;
BEGIN
 FOR linked IN SELECT c.import_id,c.source_row,c.fingerprint,c.generation
 FROM private.consultation_source_features_v2 c JOIN private.external_packaging_imports i ON i.id=c.import_id
 WHERE c.reference_root_id=p_piece_id AND i.is_active AND i.state='completed' AND i.fingerprint=c.fingerprint LOOP
  FOR source IN SELECT * FROM private.consultation_source_rows_unchecked_v2(linked.import_id,NULL,NULL,ARRAY[linked.source_row]) LOOP
   PERFORM private.upsert_consultation_source_feature_v2(linked.import_id,linked.fingerprint,linked.generation,source.row_key,source.body);
  END LOOP;
 END LOOP;
END $f$;
REVOKE ALL ON FUNCTION private.refresh_consultation_source_reference_v2(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.prepare_consultation_source_features_v2(p_import_id uuid,p_limit integer DEFAULT 250) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE cfg private.consultation_paging_config_v2; item record; row record; source_ids integer[]; head private.consultation_source_heads_v2;
 expected integer; declared numeric; actual integer; actual_quantity numeric; prepared integer:=0; last_row integer:=0; added integer:=0;
BEGIN
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id;
 IF NOT cfg.capture_enabled THEN RETURN jsonb_build_object('enabled',false,'ready',true,'prepared',0,'remaining',0); END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_CHUNK_INVALID'; END IF;
 SELECT i.id,i.fingerprint,i.source_kind,i.summary INTO item FROM private.external_packaging_imports i WHERE i.id=p_import_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_IMPORT_REQUIRED'; END IF;
 IF item.source_kind<>'official_csv' THEN RETURN jsonb_build_object('enabled',true,'ready',true,'prepared',0,'remaining',0); END IF;
 IF jsonb_typeof(item.summary->'source_row_count') IS DISTINCT FROM 'number' OR jsonb_typeof(item.summary->'declared_missing_quantity') IS DISTINCT FROM 'number'
 OR (item.summary->>'source_row_count')::numeric NOT BETWEEN 0 AND 20000 OR (item.summary->>'source_row_count')::numeric<>trunc((item.summary->>'source_row_count')::numeric)
 OR (item.summary->>'declared_missing_quantity')::numeric NOT BETWEEN 0 AND 20000 THEN RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE'; END IF;
 expected:=(item.summary->>'source_row_count')::integer;declared:=(item.summary->>'declared_missing_quantity')::numeric;
 SELECT * INTO head FROM private.consultation_source_heads_v2 h WHERE h.import_id=p_import_id AND h.generation=cfg.generation AND h.fingerprint=item.fingerprint;
 IF FOUND THEN
  IF head.expected<>expected OR head.declared_quantity<>declared THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_METADATA_DRIFT'; END IF;
  prepared:=head.prepared;last_row:=head.last_source_row;
 ELSE
  -- The retained decision set is immutable for this plan fingerprint. Validate
  -- its cardinality once, then checkpoint source-row keys instead of rescanning.
  SELECT count(*),coalesce(sum(quantity),0) INTO actual,actual_quantity FROM(
   SELECT d.source_row,max(d.source_quantity) quantity FROM private.external_packaging_decisions d
   WHERE d.import_id=p_import_id AND d.source_row IS NOT NULL GROUP BY d.source_row) s;
  IF actual<>expected OR actual_quantity<>declared THEN RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE'; END IF;
 END IF;
 IF prepared<expected THEN
  SELECT array_agg(source_row ORDER BY source_row) INTO source_ids FROM(
   SELECT DISTINCT d.source_row FROM private.external_packaging_decisions d
   WHERE d.import_id=p_import_id AND d.source_row>last_row ORDER BY d.source_row LIMIT p_limit) s;
  IF source_ids IS NOT NULL THEN
   FOR row IN SELECT * FROM private.consultation_source_rows_unchecked_v2(p_import_id,NULL,NULL,source_ids) LOOP
    PERFORM private.upsert_consultation_source_feature_v2(p_import_id,item.fingerprint,cfg.generation,row.row_key,row.body);added:=added+1;
   END LOOP;
   IF added<>cardinality(source_ids) THEN RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE'; END IF;
   last_row:=source_ids[cardinality(source_ids)];prepared:=prepared+added;
  END IF;
  IF added=0 OR prepared>expected THEN RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE'; END IF;
 END IF;
 INSERT INTO private.consultation_source_heads_v2(import_id,generation,fingerprint,prepared,expected,declared_quantity,last_source_row)
 VALUES(p_import_id,cfg.generation,item.fingerprint,prepared,expected,declared,last_row) ON CONFLICT(import_id) DO UPDATE
 SET generation=excluded.generation,fingerprint=excluded.fingerprint,prepared=excluded.prepared,expected=excluded.expected,
 declared_quantity=excluded.declared_quantity,last_source_row=excluded.last_source_row;
 RETURN jsonb_build_object('enabled',true,'ready',prepared=expected,'prepared',prepared,'remaining',expected-prepared,'generation',cfg.generation);
END $f$;
REVOKE ALL ON FUNCTION private.prepare_consultation_source_features_v2(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.backfill_consultation_sources_v2(p_limit integer DEFAULT 250) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE cfg private.consultation_paging_config_v2; item record;
BEGIN
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id;
 IF NOT cfg.capture_enabled OR cfg.enabled THEN RAISE EXCEPTION 'CONSULTATION_PROJECTION_PREPARATION_REQUIRED'; END IF;
 SELECT i.id INTO item FROM private.external_packaging_imports i WHERE i.is_active AND i.state='completed' AND i.source_kind='official_csv'
 AND (coalesce((i.summary->>'source_row_count')::integer,-1)<>(
 SELECT count(*) FROM private.consultation_source_features_v2 c WHERE c.import_id=i.id AND c.generation=cfg.generation AND c.fingerprint=i.fingerprint))
 ORDER BY i.id LIMIT 1;
 IF item.id IS NULL THEN RETURN jsonb_build_object('ready',true,'prepared',0,'remaining',0); END IF;
 RETURN private.prepare_consultation_source_features_v2(item.id,p_limit)||jsonb_build_object('import_id',item.id,'ready',false);
END $f$;
REVOKE ALL ON FUNCTION private.backfill_consultation_sources_v2(integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.consultation_missing_rows_v2(p_batch_id uuid,p_after text DEFAULT NULL,p_limit integer DEFAULT NULL,p_filters jsonb DEFAULT '{}')
 RETURNS TABLE(row_key text,body jsonb) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE selected uuid; info jsonb; v_import_id uuid; cfg private.consultation_paging_config_v2; fp text; prepared integer;
BEGIN
 selected:=private.external_packaging_authorize(p_batch_id,false);
 info:=private.consultation_official_info_v2(p_batch_id);v_import_id:=(info->>'id')::uuid;
 IF v_import_id IS NULL THEN RETURN; END IF;
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id;
 SELECT i.fingerprint INTO fp FROM private.external_packaging_imports i WHERE i.id=v_import_id;
 SELECT h.prepared INTO prepared FROM private.consultation_source_heads_v2 h WHERE h.import_id=v_import_id AND h.generation=cfg.generation AND h.fingerprint=fp AND h.prepared=h.expected;
 IF prepared IS DISTINCT FROM (info->>'source_item_count')::integer THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_PROJECTION_NOT_READY' USING errcode='55000'; END IF;
 IF coalesce(p_filters->>'population','original')='original' THEN
  RETURN QUERY SELECT c.row_key,c.body FROM private.consultation_source_features_v2 c WHERE c.import_id=v_import_id
   AND c.generation=cfg.generation AND c.fingerprint=fp AND (p_after IS NULL OR c.row_key>p_after)
   AND private.consultation_matches_v2(c.body,c.categories,c.state,c.needs_review,p_filters)
   ORDER BY c.row_key LIMIT p_limit;
 ELSE
  RETURN QUERY WITH wanted AS MATERIALIZED(
   SELECT p.piece_id FROM private.consultation_authorized_features_v2('general_lot',p_batch_id,NULL,NULL,p_filters) p
   WHERE (p_after IS NULL OR 'replacement:'||p.piece_id>p_after)
   AND EXISTS(SELECT 1 FROM private.external_packaging_decisions d WHERE d.import_id=v_import_id AND d.action='missing' AND (d.piece_id=p.piece_id OR d.root_piece_id=p.piece_id))
   ORDER BY p.piece_id LIMIT p_limit
  ) SELECT 'replacement:'||p.piece_id,p.body FROM private.consultation_physical_rows_v2('general_lot',p_batch_id,
    coalesce((SELECT array_agg(w.piece_id) FROM wanted w),'{}'::uuid[])) p ORDER BY p.piece_id;
 END IF;
END $f$;


CREATE FUNCTION private.consultation_missing_features_v2(p_batch_id uuid,p_filters jsonb DEFAULT NULL)
 RETURNS TABLE(replacement boolean,categories text[],quantity numeric,state text,needs_review boolean,invalid_quantity boolean)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE info jsonb; selected uuid; v_import_id uuid; cfg private.consultation_paging_config_v2; fp text; prepared integer;
BEGIN
 selected:=private.external_packaging_authorize(p_batch_id,false);
 info:=private.consultation_official_info_v2(p_batch_id);v_import_id:=(info->>'id')::uuid;
 IF v_import_id IS NULL THEN RETURN; END IF;
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id;
 SELECT i.fingerprint INTO fp FROM private.external_packaging_imports i WHERE i.id=v_import_id;
 SELECT h.prepared INTO prepared FROM private.consultation_source_heads_v2 h WHERE h.import_id=v_import_id AND h.generation=cfg.generation AND h.fingerprint=fp AND h.prepared=h.expected;
 IF prepared IS DISTINCT FROM (info->>'source_item_count')::integer THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_PROJECTION_NOT_READY' USING errcode='55000'; END IF;
 IF p_filters IS NULL OR coalesce(p_filters->>'population','original')='original' THEN
  RETURN QUERY SELECT false,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity FROM private.consultation_source_features_v2 c
  WHERE c.import_id=v_import_id AND c.generation=cfg.generation AND c.fingerprint=fp
   AND (p_filters IS NULL OR private.consultation_matches_v2(c.body,c.categories,c.state,c.needs_review,p_filters));
 END IF;
 IF p_filters IS NULL OR coalesce(p_filters->>'population','original')='replacement' THEN
 RETURN QUERY SELECT true,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity
 FROM private.consultation_authorized_features_v2('general_lot',p_batch_id,NULL,NULL,coalesce(p_filters,'{"population":"replacement"}')) c
 WHERE EXISTS(SELECT 1 FROM private.external_packaging_decisions d WHERE d.import_id=v_import_id AND d.action='missing'
 AND (d.piece_id=c.piece_id OR d.root_piece_id=c.piece_id));
 END IF;
END $f$;
CREATE FUNCTION private.consultation_summary_v2(p_kind text,p_id uuid,p_missing boolean DEFAULT false) RETURNS jsonb
 LANGUAGE sql STABLE SET search_path=pg_catalog AS $f$
 WITH features AS MATERIALIZED (
  SELECT c.is_replacement replacement,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity
  FROM private.consultation_authorized_features_v2(p_kind,p_id) c WHERE NOT p_missing
  UNION ALL SELECT * FROM private.consultation_missing_features_v2(p_id) WHERE p_missing
 ), populations AS (SELECT false replacement UNION ALL SELECT true)
 SELECT jsonb_object_agg(CASE WHEN pop.replacement THEN 'replacement' ELSE 'original' END,
 jsonb_build_object('quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement),0),
 'records',(SELECT count(*) FROM features f WHERE f.replacement=pop.replacement),
 'special_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement AND cardinality(f.categories)>0),0),
 'special_pending_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement AND cardinality(f.categories)>0 AND f.state<>'completed'),0),
 'review_records',(SELECT count(*) FROM features f WHERE f.replacement=pop.replacement AND f.needs_review),
 'invalid_quantity_records',(SELECT count(*) FROM features f WHERE f.replacement=pop.replacement AND f.invalid_quantity),
 'original_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE NOT f.replacement),0),
 'replacement_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement),0),
 'categories',(SELECT jsonb_object_agg(code,coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement
  AND (code=ANY(f.categories) OR code='large' AND f.categories&&ARRAY['painel_grande','dimensao_especial'])),0))
  FROM unnest(ARRAY['tamburato','sorrento','pivotante','gallardo','maranello','regua','paileo','painel_edi','mao_amiga','large','joinery']) code)))
 FROM populations pop
$f$;

CREATE FUNCTION public.get_order_consultation_summary_v2(p_kind text,p_target_id uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
DECLARE context jsonb; version jsonb; official jsonb; missing jsonb; denied boolean:=false; all_summary jsonb;
BEGIN
 context:=private.consultation_context_v2(p_kind,p_target_id);
 version:=public.get_order_consultation_revision_v2(p_kind,p_target_id);
 IF context IS NULL THEN RETURN version; END IF;
 all_summary:=private.consultation_summary_v2(p_kind,p_target_id,false);
 IF p_kind='general_lot' THEN
  BEGIN
   official:=private.consultation_official_info_v2(p_target_id);
   IF official IS NOT NULL THEN missing:=private.consultation_summary_v2(p_kind,p_target_id,true);
    IF (missing->'original'->>'records')::bigint IS DISTINCT FROM (official->>'source_item_count')::bigint
     OR (missing->'original'->>'quantity')::numeric IS DISTINCT FROM (official->>'source_quantity_total')::numeric
    THEN RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE' USING errcode='22023'; END IF;
   END IF;
  EXCEPTION WHEN insufficient_privilege THEN denied:=true;
  END;
 END IF;
 -- One SQL statement snapshot covers context, counts, official file and revision.
 RETURN version||jsonb_build_object('as_of',statement_timestamp(),'context',context,
 'summary_by_population',all_summary,'missing_summary_by_population',missing,
 'documented_missing_quantity',coalesce((context->'record'->>'documented_missing_parts')::bigint,0),
 'official_import',official,'missing_access_denied',denied);
END $f$;

CREATE FUNCTION public.list_order_consultation_pieces_v2(p_kind text,p_target_id uuid,p_revision text,p_after uuid DEFAULT NULL,p_limit integer DEFAULT 50,p_filters jsonb DEFAULT '{}',p_include_totals boolean DEFAULT true) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
DECLARE version jsonb; data jsonb; n bigint; q numeric; has_more boolean; next uuid;
BEGIN
 version:=public.get_order_consultation_revision_v2(p_kind,p_target_id);
 IF version->>'revision' IS DISTINCT FROM p_revision OR (version->>'found')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSULTATION_REVISION_CHANGED' USING errcode='40001'; END IF;
 IF p_limit NOT BETWEEN 1 AND 100 OR p_limit IS NULL THEN RAISE EXCEPTION 'CONSULTATION_PAGE_INVALID' USING errcode='22023'; END IF;
 WITH page_ids AS MATERIALIZED (
  SELECT p.piece_id FROM private.consultation_authorized_features_v2(p_kind,p_target_id,p_after,p_limit+1,p_filters) p
 ), page AS MATERIALIZED (
  SELECT p.piece_id,p.body FROM private.consultation_physical_rows_v2(p_kind,p_target_id,
   coalesce((SELECT array_agg(wanted.piece_id) FROM page_ids wanted),'{}'::uuid[])) p
 ), numbered AS (SELECT *,row_number() OVER(ORDER BY piece_id) pos FROM page)
 SELECT coalesce(jsonb_agg(body ORDER BY piece_id) FILTER(WHERE pos<=p_limit),'[]'),count(*)>p_limit,
 (array_agg(piece_id ORDER BY piece_id) FILTER(WHERE pos<=p_limit))[p_limit] INTO data,has_more,next FROM numbered;
 IF p_include_totals THEN
  SELECT count(*),coalesce(sum(c.quantity),0) INTO n,q FROM private.consultation_authorized_features_v2(p_kind,p_target_id,NULL,NULL,p_filters) c;
 END IF;
 RETURN version||jsonb_build_object('rows',data,'has_more',has_more,'next_after',CASE WHEN has_more THEN next END,'filtered_records',n,'filtered_quantity',q);
END $f$;

CREATE FUNCTION public.list_order_consultation_missing_v2(p_batch_id uuid,p_revision text,p_after text DEFAULT NULL,p_limit integer DEFAULT 50,p_filters jsonb DEFAULT '{}',p_include_totals boolean DEFAULT true) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
DECLARE version jsonb; data jsonb; n bigint; q numeric; has_more boolean; next text;
BEGIN
 version:=public.get_order_consultation_revision_v2('general_lot',p_batch_id);
 IF version->>'revision' IS DISTINCT FROM p_revision OR (version->>'found')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSULTATION_REVISION_CHANGED' USING errcode='40001'; END IF;
 IF p_limit NOT BETWEEN 1 AND 100 OR p_limit IS NULL OR (p_after IS NOT NULL AND p_after!~'^(source:[0-9]{10}|replacement:[0-9a-f-]{36})$') THEN RAISE EXCEPTION 'CONSULTATION_PAGE_INVALID' USING errcode='22023'; END IF;
 WITH page AS MATERIALIZED(SELECT * FROM private.consultation_missing_rows_v2(p_batch_id,p_after,p_limit+1,p_filters)),
 numbered AS(SELECT *,row_number() OVER(ORDER BY row_key) pos FROM page)
 SELECT coalesce(jsonb_agg(body ORDER BY row_key) FILTER(WHERE pos<=p_limit),'[]'),count(*)>p_limit,
 (array_agg(row_key ORDER BY row_key) FILTER(WHERE pos<=p_limit))[p_limit] INTO data,has_more,next FROM numbered;
 IF p_include_totals THEN
  SELECT count(*),coalesce(sum(m.quantity),0) INTO n,q FROM private.consultation_missing_features_v2(p_batch_id,p_filters) m;
 END IF;
 RETURN version||jsonb_build_object('rows',data,'has_more',has_more,'next_after',CASE WHEN has_more THEN next END,'filtered_records',n,'filtered_quantity',q);
END $f$;

-- The baseline's existing (batch,lot) and (lot) indexes sort every matching row
-- before UUID pagination. These partial indexes match the new bounded keyset.
CREATE INDEX consultation_batch_cursor_v2_idx ON public.production_pieces(pcp_import_batch_id,id) WHERE is_active IS TRUE;
CREATE INDEX consultation_null_batch_cursor_v2_idx ON public.production_pieces(id) WHERE is_active IS TRUE AND pcp_import_batch_id IS NULL;
CREATE INDEX consultation_null_order_cursor_v2_idx ON public.production_pieces(id) WHERE is_active IS TRUE AND production_order_id IS NULL;
CREATE INDEX consultation_lot_cursor_v2_idx ON public.production_pieces(lot_id,id) WHERE is_active IS TRUE;
CREATE INDEX consultation_order_cursor_v2_idx ON public.production_pieces(production_order_id,id) WHERE is_active IS TRUE;
CREATE INDEX consultation_source_cursor_v2_idx ON private.external_packaging_decisions(import_id,source_row,piece_id) WHERE source_row IS NOT NULL;

DO $acl$
DECLARE fn regprocedure;
BEGIN
 FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE p.proname IN('consultation_fold_v2','consultation_step_v2','consultation_features_v2','consultation_measures_v2','consultation_matches_v2','consultation_context_v2',
 'consultation_feature_query_v2','consultation_feature_page_v2','consultation_authorized_features_v2','consultation_target_exists_v2','consultation_missing_features_v2','consultation_physical_rows_v2','consultation_official_info_v2','consultation_missing_rows_v2','consultation_summary_v2',
 'get_order_consultation_revision_v2','get_order_consultation_summary_v2','list_order_consultation_pieces_v2','list_order_consultation_missing_v2')
 AND n.nspname IN('private','public') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',fn);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',fn);
 END LOOP;
END $acl$;
NOTIFY pgrst,'reload schema';
COMMIT;

