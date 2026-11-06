-- Technical references enrich existing production occurrences. No production quantity/status writes.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE private.piece_reference_files_v2 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 batch_id uuid NOT NULL REFERENCES public.promob_import_batches(id) ON DELETE CASCADE,
 relative_path text NOT NULL, original_name text NOT NULL, file_key text NOT NULL, kind text NOT NULL,
 mime text NOT NULL, byte_size bigint NOT NULL CHECK(byte_size BETWEEN 1 AND 20971520),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'), revision integer NOT NULL DEFAULT 1,
 bucket_id text NOT NULL DEFAULT 'piece-references', storage_path text NOT NULL,
 legacy_image_id uuid REFERENCES public.pcp_piece_images(id) ON DELETE SET NULL,
 state text NOT NULL DEFAULT 'receiving' CHECK(state IN('receiving','needs_analysis','queued','processing','ready','review_required','ambiguous','unsupported','conflict','failed')),
 parser_version text, analysis jsonb NOT NULL DEFAULT '{}', is_current boolean NOT NULL DEFAULT true,
 accepted_at timestamptz, completed_at timestamptz, attempts integer NOT NULL DEFAULT 0, error text,
 created_by uuid NOT NULL REFERENCES public.profiles(id), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(sector_id,batch_id,relative_path,sha256), UNIQUE(bucket_id,storage_path)
);
CREATE INDEX piece_references_scope_v2 ON private.piece_reference_files_v2(sector_id,batch_id,file_key) WHERE is_current;
CREATE INDEX piece_references_queue_v2 ON private.piece_reference_files_v2(accepted_at,id) WHERE state='queued';
CREATE TABLE private.piece_reference_links_v2 (
 file_id uuid NOT NULL REFERENCES private.piece_reference_files_v2(id) ON DELETE CASCADE,
 piece_id uuid NOT NULL REFERENCES public.production_pieces(id) ON DELETE CASCADE,
 method text NOT NULL CHECK(method IN('exact','manual')), linked_by uuid REFERENCES public.profiles(id),
 PRIMARY KEY(file_id,piece_id)
);
CREATE INDEX piece_reference_links_piece_v2 ON private.piece_reference_links_v2(piece_id,file_id);
CREATE TABLE private.piece_technical_profiles_v2 (
 piece_id uuid PRIMARY KEY REFERENCES public.production_pieces(id) ON DELETE CASCADE,
 sector_id uuid NOT NULL REFERENCES public.sectors(id), revision integer NOT NULL DEFAULT 1,
 document jsonb NOT NULL, production_snapshot jsonb NOT NULL, reference_versions jsonb NOT NULL DEFAULT '[]',
 validated_revision integer, validated_by uuid REFERENCES public.profiles(id), validated_at timestamptz,
 updated_by uuid NOT NULL REFERENCES public.profiles(id), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX piece_technical_scope_v2 ON private.piece_technical_profiles_v2(sector_id,piece_id);
CREATE TABLE private.piece_material_catalog_v2 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 identity_key text NOT NULL, revision integer NOT NULL DEFAULT 1, document jsonb NOT NULL,
 aliases jsonb NOT NULL DEFAULT '[]', updated_by uuid NOT NULL REFERENCES public.profiles(id), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(sector_id,identity_key)
);
ALTER TABLE private.piece_reference_files_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.piece_reference_links_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.piece_technical_profiles_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.piece_material_catalog_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.piece_reference_files_v2,private.piece_reference_links_v2,private.piece_technical_profiles_v2,private.piece_material_catalog_v2 FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.piece_technical_access_v2(p_piece uuid,p_edit boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND coalesce(public.can_view_order_consultation(),false)
 AND EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active)
 AND EXISTS(SELECT 1 FROM public.production_pieces p JOIN private.ws_ownership w ON w.relation_name='production_pieces' AND w.resource_id=p.id::text
  WHERE p.id=p_piece AND w.sector_id=private.ws_requested_sector() AND private.sector_can_read(w.sector_id)
  AND (public.get_my_role() IN('admin','manager') OR p.lot_id IN(SELECT public.current_profile_readable_lot_ids())))
 AND (NOT p_edit OR coalesce(public.has_permission('manage_pcp') OR public.get_my_role() IN('admin','manager'),false))
$$;
CREATE FUNCTION private.piece_reference_batch_access_v2(p_batch uuid,p_edit boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active)
 AND private.sector_can_read(private.ws_requested_sector())
 AND EXISTS(SELECT 1 FROM private.ws_ownership WHERE relation_name='promob_import_batches' AND resource_id=p_batch::text AND sector_id=private.ws_requested_sector())
 AND (NOT p_edit OR coalesce(public.has_permission('manage_pcp') OR public.get_my_role() IN('admin','manager'),false))
$$;
CREATE FUNCTION private.piece_technical_fingerprint_v2(p public.production_pieces) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT jsonb_build_object('id',p.id,'batch',p.pcp_import_batch_id,'lot',p.lot_id,
 'trace',p.traceability_code,'length',p.length,'width',p.width,'height',p.height,'thickness',p.thickness,'material',p.material,'active',p.is_active) $$;

CREATE FUNCTION private.piece_reference_dimensions_v2(p_batch uuid,p_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH matches AS(SELECT r.raw_cells c FROM public.pcp_import_rows r WHERE r.batch_id=p_batch AND
  (upper(regexp_replace(replace(coalesce(r.raw_cells->>23,''),chr(92),'/'),'^.*/',''))=p_key OR regexp_replace(p_key,'\.[^.]*$','') IN(upper(r.raw_cells->>15),upper(r.raw_cells->>16),upper(r.barcode_normalized)))),
 dimensions AS(SELECT CASE WHEN c->>5 ~ '^[0-9]+(\.[0-9]+)?$' AND c->>6 ~ '^[0-9]+(\.[0-9]+)?$' AND c->>7 ~ '^[0-9]+(\.[0-9]+)?$' THEN jsonb_build_array((c->>5)::numeric,(c->>6)::numeric,(c->>7)::numeric) END dims FROM matches)
 SELECT CASE WHEN count(DISTINCT dims)=1 AND count(*) FILTER(WHERE dims IS NULL)=0 THEN (jsonb_agg(DISTINCT dims))->0 ELSE NULL END FROM dimensions
$$;

CREATE FUNCTION private.piece_reference_public_v2(f private.piece_reference_files_v2) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT to_jsonb(f)-'analysis'||jsonb_build_object('parser_data',f.analysis-'preview_data_url'-'operations'-'annotations',
 'warnings',coalesce(f.analysis->'warnings','[]'),'operation_count',jsonb_array_length(coalesce(f.analysis->'operations','[]')),
 'linked_count',(SELECT count(*) FROM private.piece_reference_links_v2 l WHERE l.file_id=f.id))
$$;
CREATE FUNCTION private.piece_technical_document_v2(p_id uuid,p_external boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE t private.piece_technical_profiles_v2; p public.production_pieces; d jsonb; valid boolean; refs jsonb; texture jsonb; op jsonb; ops jsonb:='[]';
BEGIN
 SELECT * INTO p FROM public.production_pieces WHERE id=p_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO t FROM private.piece_technical_profiles_v2 WHERE piece_id=p_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 valid:=t.validated_revision=t.revision AND t.production_snapshot=private.piece_technical_fingerprint_v2(p)
 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(t.reference_versions) r LEFT JOIN private.piece_reference_files_v2 f ON f.id=(r->>'file_id')::uuid
  WHERE f.id IS NULL OR NOT f.is_current OR f.sha256<>r->>'hash' OR f.revision<>(r->>'revision')::int OR f.state IN('receiving','needs_analysis','queued','processing','failed')
   OR f.state IN('ambiguous','conflict') AND NOT EXISTS(SELECT 1 FROM private.piece_reference_links_v2 l WHERE l.file_id=f.id AND l.piece_id=p_id AND l.method='manual'));
 d:=t.document||jsonb_build_object('revision',t.revision,'validation',jsonb_build_object('validated',coalesce(valid,false),'by',t.validated_by,'at',t.validated_at));
 IF NOT p_external THEN
  SELECT coalesce(jsonb_agg(private.piece_reference_public_v2(f)),'[]') INTO refs FROM private.piece_reference_files_v2 f JOIN private.piece_reference_links_v2 l ON l.file_id=f.id WHERE l.piece_id=p_id AND f.is_current;
  d:=d||jsonb_build_object('references',refs);
 END IF;
 IF nullif(d->'material'->>'texture_file_id','') IS NOT NULL AND coalesce((d->'material'->>'texture_authorized')::boolean,false) THEN
  SELECT analysis->'preview_data_url' INTO texture FROM private.piece_reference_files_v2 WHERE id=(d->'material'->>'texture_file_id')::uuid AND is_current AND sector_id=t.sector_id;
  IF texture IS NOT NULL AND length(texture#>>'{}')<=180000 AND texture#>>'{}' LIKE 'data:image/png;base64,%' THEN d:=jsonb_set(d,'{material,texture_url}',texture); END IF;
 END IF;
 IF p_external THEN
  -- No client names, source paths, programs, aliases, author identities or original industrial files.
  FOR op IN SELECT value FROM jsonb_array_elements(coalesce(d->'operations','[]')) LOOP
   SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO op FROM jsonb_each(op) WHERE key IN('type','face','x','y','diameter','width','depth','path','length','angle','end_style','through','purpose','confirmed','state');
   ops:=ops||jsonb_build_array(op||jsonb_build_object('id','op-'||(jsonb_array_length(ops)+1),'source','Referência técnica conferida'));
  END LOOP;
  d:=d-'references'-'reference_versions'-'source_revision'-'source_conflicts'-'native_document'-'native_frame';
  d:=jsonb_set(d,'{operations}',ops);
  d:=jsonb_set(d,'{annotations}','[]');
  d:=jsonb_set(d,'{validation}',jsonb_build_object('validated',coalesce(valid,false),'at',t.validated_at));
  IF d ? 'frame' THEN
   SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO refs FROM jsonb_each(d->'frame') WHERE key IN('units','origin','confirmed','dimension_conflict');
   d:=jsonb_set(d,'{frame}',refs||jsonb_build_object('source','Referencial conferido'));
  END IF;
  IF d ? 'grain' THEN
   SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO refs FROM jsonb_each(d->'grain') WHERE key IN('state','mode','angle_degrees');
   d:=jsonb_set(d,'{grain}',refs||jsonb_build_object('source','Referência de veio conferida'));
  END IF;
  IF d ? 'material' THEN
   SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO refs FROM jsonb_each(d->'material') WHERE key IN('state','name','code','base_color','core_color','roughness','texture_url','texture_width_mm','texture_height_mm','texture_authorized','grain_axis_degrees');
   d:=jsonb_set(d,'{material}',refs||jsonb_build_object('source','Material conferido','texture_source','Amostra cadastrada'));
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('side',value->'side','state',value->'state','width_mm',value->'width_mm','thickness_mm',value->'thickness_mm','material',jsonb_build_object('base_color',value->'material'->'base_color'),'source','Bordo conferido')),'[]') INTO refs FROM jsonb_array_elements(coalesce(d->'edges','[]'));
  d:=jsonb_set(d,'{edges}',refs);
  SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO d FROM jsonb_each(d) WHERE key IN('schema_version','revision','validation','frame','operations','annotations','material','grain','edges');
 END IF;
 RETURN d;
END $$;

CREATE FUNCTION private.piece_technical_number_v2(v jsonb,positive boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'number' THEN RETURN false; END IF;
 RETURN abs((v#>>'{}')::numeric)<=100000 AND (NOT positive OR (v#>>'{}')::numeric>0);
END $$;
CREATE FUNCTION private.piece_technical_source_v2(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE jsonb_typeof(v) WHEN 'string' THEN length(btrim(v#>>'{}'))>0
 WHEN 'object' THEN coalesce(v->'manual'='true'::jsonb,false) OR EXISTS(SELECT 1 FROM unnest(ARRAY['file_id','hash','name','manual']) key WHERE jsonb_typeof(v->key)='string' AND length(btrim(v->>key))>0)
 ELSE false END
$$;
CREATE FUNCTION private.piece_technical_cross_v2(a jsonb,b jsonb,c jsonb) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT ((b->>0)::numeric-(a->>0)::numeric)*((c->>1)::numeric-(a->>1)::numeric)
      -((b->>1)::numeric-(a->>1)::numeric)*((c->>0)::numeric-(a->>0)::numeric)
$$;
CREATE FUNCTION private.piece_technical_on_segment_v2(a jsonb,b jsonb,c jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT abs(private.piece_technical_cross_v2(a,b,c))<0.000000001
 AND (c->>0)::numeric BETWEEN least((a->>0)::numeric,(b->>0)::numeric) AND greatest((a->>0)::numeric,(b->>0)::numeric)
 AND (c->>1)::numeric BETWEEN least((a->>1)::numeric,(b->>1)::numeric) AND greatest((a->>1)::numeric,(b->>1)::numeric)
$$;
CREATE FUNCTION private.piece_technical_segments_cross_v2(a jsonb,b jsonb,c jsonb,d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT private.piece_technical_cross_v2(a,b,c)*private.piece_technical_cross_v2(a,b,d)<0
 AND private.piece_technical_cross_v2(c,d,a)*private.piece_technical_cross_v2(c,d,b)<0
 OR private.piece_technical_on_segment_v2(a,b,c) OR private.piece_technical_on_segment_v2(a,b,d)
 OR private.piece_technical_on_segment_v2(c,d,a) OR private.piece_technical_on_segment_v2(c,d,b)
$$;
CREATE FUNCTION private.piece_technical_path_v2(points jsonb,min_points integer DEFAULT 2) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE p jsonb;
BEGIN
 IF jsonb_typeof(points) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF jsonb_array_length(points) NOT BETWEEN min_points AND 128 THEN RETURN false; END IF;
 FOR p IN SELECT value FROM jsonb_array_elements(points) LOOP
  IF jsonb_typeof(p) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(p)<>2 OR NOT private.piece_technical_number_v2(p->0) OR NOT private.piece_technical_number_v2(p->1) THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $$;
CREATE FUNCTION private.piece_technical_polygon_v2(path jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE points jsonb:=path; n integer; i integer; j integer; area numeric:=0;
BEGIN
 IF NOT private.piece_technical_path_v2(points,3) THEN RETURN false; END IF;
 n:=jsonb_array_length(points);
 IF n>3 AND points->0=points->(n-1) THEN points:=points-(n-1); n:=n-1; END IF;
 IF (SELECT count(DISTINCT value) FROM jsonb_array_elements(points))<>n THEN RETURN false; END IF;
 FOR i IN 0..n-1 LOOP
  area:=area+(points->i->>0)::numeric*(points->((i+1)%n)->>1)::numeric-(points->i->>1)::numeric*(points->((i+1)%n)->>0)::numeric;
  FOR j IN i+1..n-1 LOOP
   IF j<=i OR j=i+1 OR (i=0 AND j=n-1) THEN CONTINUE; END IF;
   IF private.piece_technical_segments_cross_v2(points->i,points->((i+1)%n),points->j,points->((j+1)%n)) THEN RETURN false; END IF;
  END LOOP;
 END LOOP;
 -- Numerical degeneracy thresholds match the visual polygon validator.
 -- They are not manufacturing tolerances or a machining accuracy guarantee.
 RETURN abs(area/2)>=0.00000001;
END $$;
CREATE FUNCTION private.piece_technical_segment_in_face_v2(a jsonb,b jsonb,w numeric,h numeric) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE first_t numeric:=0; last_t numeric:=1; dx numeric:=(b->>0)::numeric-(a->>0)::numeric;
 dy numeric:=(b->>1)::numeric-(a->>1)::numeric; pair numeric[]; ratio numeric;
BEGIN
 FOREACH pair SLICE 1 IN ARRAY ARRAY[[-dx,(a->>0)::numeric],[dx,w-(a->>0)::numeric],[-dy,(a->>1)::numeric],[dy,h-(a->>1)::numeric]] LOOP
  IF pair[1]=0 THEN IF pair[2]<0 THEN RETURN false; END IF; CONTINUE; END IF;
  ratio:=pair[2]/pair[1];
  IF pair[1]<0 THEN first_t:=greatest(first_t,ratio); ELSE last_t:=least(last_t,ratio); END IF;
  IF first_t>last_t THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION private.validate_piece_technical_v2(d jsonb,p public.production_pieces) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE o jsonb; flags jsonb; point jsonb; frame jsonb:=d->'frame'; material jsonb:=d->'material'; grain jsonb:=d->'grain';
 edge jsonb; face_thickness numeric; face_width numeric; face_height numeric; l numeric; w numeric; t numeric;
 operation_type text; face text; ids text[]:='{}'; sides text[]:='{}'; key text; span numeric; a numeric; bound_x numeric; bound_y numeric;
BEGIN
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR octet_length(d::text)>1048576
  OR jsonb_typeof(d->'schema_version') IS DISTINCT FROM 'number' OR (d->>'schema_version')::numeric<>1 THEN RAISE EXCEPTION 'Documento técnico inválido.'; END IF;
 IF jsonb_typeof(d->'operations') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Operações precisam ser uma lista.'; END IF;
 IF jsonb_array_length(d->'operations')>128 THEN RAISE EXCEPTION 'Documento técnico acima de 128 operações.'; END IF;
 l:=CASE WHEN p.pcp_import_batch_id IS NOT NULL AND p.height>0 THEN p.width ELSE p.length END;
 w:=CASE WHEN p.pcp_import_batch_id IS NOT NULL AND p.height>0 THEN p.height ELSE p.width END; t:=p.thickness;
 IF NOT coalesce(l>0 AND l<=100000 AND w>0 AND w<=100000 AND t>0 AND t<=100000,false) THEN RAISE EXCEPTION 'Confira as três medidas estruturadas da peça.'; END IF;
 FOR o IN SELECT value FROM jsonb_array_elements(d->'operations') LOOP
  IF jsonb_typeof(o) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Operação inválida.'; END IF;
  IF jsonb_typeof(o->'id') IS DISTINCT FROM 'string' OR length(btrim(o->>'id'))=0 OR (o->>'id')=ANY(ids) THEN RAISE EXCEPTION 'Identidade de operação ausente ou repetida.'; END IF;
  ids:=array_append(ids,o->>'id');
  IF o->>'state' IS DISTINCT FROM 'validated' THEN CONTINUE; END IF;
  flags:=o->'confirmed'; face:=o->>'face'; operation_type:=o->>'type';
  IF frame->'confirmed' IS DISTINCT FROM 'true'::jsonb OR NOT private.piece_technical_source_v2(frame->'source')
   OR frame->'dimension_conflict'='true'::jsonb OR coalesce(frame->>'units','mm')<>'mm'
   OR coalesce(frame->>'origin','lower-left-A')<>'lower-left-A'
   OR face IS NULL OR face NOT IN('A','B','X-','X+','Y-','Y+')
   OR flags->'face' IS DISTINCT FROM 'true'::jsonb OR NOT private.piece_technical_source_v2(o->'source') THEN RAISE EXCEPTION 'Confirme origem, face, unidades e referencial das operações.'; END IF;
  IF operation_type IS NULL OR operation_type NOT IN('hole','slot','pocket','profile') THEN RAISE EXCEPTION 'Tipo de operação ainda não suportado.'; END IF;
  face_width:=CASE WHEN face IN('X-','X+') THEN w ELSE l END;
  face_height:=CASE WHEN face IN('A','B') THEN w ELSE t END;
  face_thickness:=CASE WHEN face IN('A','B') THEN t WHEN face IN('X-','X+') THEN l ELSE w END;
  IF operation_type='profile' THEN
   IF face NOT IN('A','B') OR o->>'purpose' IS DISTINCT FROM 'final_outline' OR flags->'profile' IS DISTINCT FROM 'true'::jsonb
    OR flags->'path' IS DISTINCT FROM 'true'::jsonb OR NOT private.piece_technical_polygon_v2(o->'path') THEN RAISE EXCEPTION 'Confira o contorno final fechado da peça.'; END IF;
   FOR point IN SELECT value FROM jsonb_array_elements(o->'path') LOOP
    IF (point->>0)::numeric NOT BETWEEN 0 AND face_width OR (point->>1)::numeric NOT BETWEEN 0 AND face_height THEN RAISE EXCEPTION 'Contorno fora das medidas estruturadas.'; END IF;
   END LOOP;
   CONTINUE;
  END IF;
  IF NOT private.piece_technical_number_v2(o->'depth',true) OR flags->'depth' IS DISTINCT FROM 'true'::jsonb
   OR flags->'through' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(o->'through') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Confirme profundidade e condição cega/passante.'; END IF;
  IF ((o->>'through')::boolean AND (o->>'depth')::numeric<face_thickness)
   OR (NOT (o->>'through')::boolean AND (o->>'depth')::numeric>=face_thickness) THEN RAISE EXCEPTION 'Profundidade incompatível com a face e condição cega/passante.'; END IF;
  IF operation_type='hole' THEN
   FOREACH key IN ARRAY ARRAY['x','y'] LOOP IF NOT private.piece_technical_number_v2(o->key) THEN RAISE EXCEPTION 'Centro de furação inválido.'; END IF; END LOOP;
   IF NOT private.piece_technical_number_v2(o->'diameter',true) OR flags->'position' IS DISTINCT FROM 'true'::jsonb OR flags->'diameter' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Confirme centro e diâmetro da furação.'; END IF;
   IF (o->>'x')::numeric-(o->>'diameter')::numeric/2<0 OR (o->>'y')::numeric-(o->>'diameter')::numeric/2<0
    OR (o->>'x')::numeric+(o->>'diameter')::numeric/2>face_width OR (o->>'y')::numeric+(o->>'diameter')::numeric/2>face_height THEN RAISE EXCEPTION 'Furação ultrapassa o limite da face.'; END IF;
  ELSIF jsonb_typeof(o->'path')='array' AND jsonb_array_length(o->'path')>=3 THEN
   IF flags->'path' IS DISTINCT FROM 'true'::jsonb OR NOT private.piece_technical_polygon_v2(o->'path') THEN RAISE EXCEPTION 'Confira o perfil final da cavidade.'; END IF;
   FOR point IN SELECT value FROM jsonb_array_elements(o->'path') LOOP
    IF (point->>0)::numeric NOT BETWEEN 0 AND face_width OR (point->>1)::numeric NOT BETWEEN 0 AND face_height THEN RAISE EXCEPTION 'Cavidade fora da face.'; END IF;
   END LOOP;
  ELSIF operation_type='slot' AND jsonb_typeof(o->'path')='array' AND jsonb_array_length(o->'path')=2 THEN
   IF NOT private.piece_technical_path_v2(o->'path',2) OR flags->'path' IS DISTINCT FROM 'true'::jsonb
    OR o->'path'->0=o->'path'->1 OR NOT private.piece_technical_number_v2(o->'width',true)
    OR flags->'width' IS DISTINCT FROM 'true'::jsonb OR flags->'end_style' IS DISTINCT FROM 'true'::jsonb
    OR o->>'end_style' IS NULL OR o->>'end_style' NOT IN('square','round') THEN RAISE EXCEPTION 'Confirme trajeto, largura e extremidades do rasgo.'; END IF;
   span:=greatest(face_width,face_height);
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(o->'path') q WHERE (q->>0)::numeric<0 OR (q->>1)::numeric<0 OR (q->>0)::numeric>face_width OR (q->>1)::numeric>face_height) THEN
    IF flags->'overrun' IS DISTINCT FROM 'true'::jsonb OR NOT private.piece_technical_segment_in_face_v2(o->'path'->0,o->'path'->1,face_width,face_height)
     OR EXISTS(SELECT 1 FROM jsonb_array_elements(o->'path') q WHERE (q->>0)::numeric < -span OR (q->>1)::numeric < -span OR (q->>0)::numeric>face_width+span OR (q->>1)::numeric>face_height+span) THEN RAISE EXCEPTION 'Sobrecurso do rasgo precisa de confirmação e interseção limitada com a peça.'; END IF;
   END IF;
  ELSE
   FOREACH key IN ARRAY ARRAY['x','y','angle'] LOOP IF NOT private.piece_technical_number_v2(o->key) THEN RAISE EXCEPTION 'Posição/orientação da cavidade inválida.'; END IF; END LOOP;
   IF NOT private.piece_technical_number_v2(o->'length',true) OR NOT private.piece_technical_number_v2(o->'width',true)
    OR flags->'position' IS DISTINCT FROM 'true'::jsonb OR flags->'length' IS DISTINCT FROM 'true'::jsonb OR flags->'width' IS DISTINCT FROM 'true'::jsonb
    OR flags->'angle' IS DISTINCT FROM 'true'::jsonb OR abs((o->>'angle')::numeric)>360 THEN RAISE EXCEPTION 'Confirme dimensões e orientação da cavidade.'; END IF;
   a:=(o->>'angle')::numeric*pi()/180;
   bound_x:=abs(cos(a)*(o->>'length')::numeric)/2+abs(sin(a)*(o->>'width')::numeric)/2;
   bound_y:=abs(sin(a)*(o->>'length')::numeric)/2+abs(cos(a)*(o->>'width')::numeric)/2;
   IF (o->>'x')::numeric-bound_x<0 OR (o->>'y')::numeric-bound_y<0 OR (o->>'x')::numeric+bound_x>face_width OR (o->>'y')::numeric+bound_y>face_height THEN RAISE EXCEPTION 'Cavidade ultrapassa o limite da face.'; END IF;
  END IF;
 END LOOP;
 IF material->>'state'='validated' THEN
  IF length(coalesce(btrim(material->>'name'),''))=0 OR NOT private.piece_technical_source_v2(material->'source') THEN RAISE EXCEPTION 'Informe nome e origem do material conferido.'; END IF;
  IF material ? 'base_color' AND (material->>'base_color' IS NULL OR material->>'base_color' !~ '^#[0-9a-fA-F]{6}$') THEN RAISE EXCEPTION 'Cor de base inválida.'; END IF;
  IF material ? 'roughness' AND (NOT private.piece_technical_number_v2(material->'roughness') OR (material->>'roughness')::numeric NOT BETWEEN 0 AND 1) THEN RAISE EXCEPTION 'Rugosidade visual inválida.'; END IF;
  IF nullif(material->>'texture_file_id','') IS NOT NULL THEN
   IF material->'texture_authorized' IS DISTINCT FROM 'true'::jsonb OR NOT private.piece_technical_source_v2(material->'texture_source')
    OR NOT private.piece_technical_number_v2(material->'texture_width_mm',true) OR NOT private.piece_technical_number_v2(material->'texture_height_mm',true)
    OR NOT private.piece_technical_number_v2(material->'grain_axis_degrees') OR abs((material->>'grain_axis_degrees')::numeric)>360 THEN RAISE EXCEPTION 'Confirme autorização, escala física e eixo da amostra.'; END IF;
  END IF;
 END IF;
 IF grain->>'state'='validated' THEN
  IF grain->>'mode' IS NULL OR grain->>'mode' NOT IN('none','longitudinal','transverse','angle') OR NOT private.piece_technical_source_v2(grain->'source') THEN RAISE EXCEPTION 'Informe modo e origem do veio conferido.'; END IF;
  IF grain->>'mode'='angle' AND (NOT private.piece_technical_number_v2(grain->'angle_degrees') OR abs((grain->>'angle_degrees')::numeric)>360) THEN RAISE EXCEPTION 'Ângulo do veio inválido.'; END IF;
 END IF;
 IF d ? 'edges' THEN
  IF jsonb_typeof(d->'edges') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Bordos precisam ser uma lista.'; END IF;
  IF jsonb_array_length(d->'edges')>32 THEN RAISE EXCEPTION 'Lista de bordos acima do limite.'; END IF;
  FOR edge IN SELECT value FROM jsonb_array_elements(d->'edges') WHERE value->>'state'='validated' LOOP
   IF edge->>'side' IS NULL OR edge->>'side' NOT IN('X-','X+','Y-','Y+') OR (edge->>'side')=ANY(sides)
    OR NOT private.piece_technical_source_v2(edge->'source') OR NOT private.piece_technical_number_v2(edge->'thickness_mm',true) THEN RAISE EXCEPTION 'Confira lado, origem e espessura do bordo.'; END IF;
   sides:=array_append(sides,edge->>'side');
   IF edge ? 'width_mm' AND NOT private.piece_technical_number_v2(edge->'width_mm',true) THEN RAISE EXCEPTION 'Largura de fita inválida.'; END IF;
  END LOOP;
 END IF;
END $$;

CREATE FUNCTION private.process_piece_references_v2() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE f private.piece_reference_files_v2; count_done integer:=0; collisions integer; supported text;
BEGIN
 FOR f IN SELECT * FROM private.piece_reference_files_v2 WHERE state='queued' ORDER BY accepted_at,id LIMIT 12 FOR UPDATE SKIP LOCKED LOOP
  BEGIN
   PERFORM set_config('request.jwt.claim.sub',f.created_by::text,true);
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',f.created_by,'role','authenticated')::text,true);
   PERFORM set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||f.sector_id)::text,true);
   IF NOT private.piece_reference_batch_access_v2(f.batch_id,true) THEN RAISE EXCEPTION 'Responsável ou setor sem acesso para concluir o índice.'; END IF;
   UPDATE private.piece_reference_files_v2 SET state='processing',attempts=attempts+1 WHERE id=f.id;
   SELECT count(*) INTO collisions FROM private.piece_reference_files_v2 x WHERE x.sector_id=f.sector_id AND x.batch_id=f.batch_id AND x.file_key=f.file_key AND x.is_current;
   IF collisions>1 THEN
    UPDATE private.piece_reference_files_v2 SET state='ambiguous' WHERE sector_id=f.sector_id AND batch_id=f.batch_id AND file_key=f.file_key AND is_current AND state NOT IN('receiving','needs_analysis','queued','processing');
    DELETE FROM private.piece_reference_links_v2 l USING private.piece_reference_files_v2 x WHERE l.file_id=x.id AND l.method='exact' AND x.sector_id=f.sector_id AND x.batch_id=f.batch_id AND x.file_key=f.file_key AND x.is_current;
   END IF;
   IF collisions=1 THEN
    INSERT INTO private.piece_reference_links_v2(file_id,piece_id,method,linked_by)
    SELECT DISTINCT f.id,p.id,'exact',f.created_by FROM public.pcp_import_rows r JOIN public.production_pieces p ON p.pcp_import_batch_id=r.batch_id AND p.traceability_code=r.barcode_normalized
    JOIN private.ws_ownership w ON w.relation_name='production_pieces' AND w.resource_id=p.id::text AND w.sector_id=f.sector_id
    WHERE r.batch_id=f.batch_id AND (upper(regexp_replace(replace(coalesce(r.raw_cells->>23,''),chr(92),'/'),'^.*/',''))=f.file_key
      OR regexp_replace(f.file_key,'\.[^.]*$','') IN(upper(r.raw_cells->>15),upper(r.raw_cells->>16),upper(r.barcode_normalized)))
    ON CONFLICT DO NOTHING;
   END IF;
   supported:=coalesce(f.analysis->>'status','unsupported');
   UPDATE private.piece_reference_files_v2 SET state=CASE WHEN collisions>1 THEN 'ambiguous' WHEN supported='conflict' THEN 'conflict' WHEN supported='unsupported' THEN 'unsupported' WHEN supported='review_required' THEN 'review_required' ELSE 'ready' END,
    completed_at=clock_timestamp(),error=NULL WHERE id=f.id;
   count_done:=count_done+1;
  EXCEPTION WHEN OTHERS THEN UPDATE private.piece_reference_files_v2 SET state='failed',error=left(SQLERRM,300),completed_at=clock_timestamp() WHERE id=f.id;
  END;
 END LOOP;
 RETURN count_done;
END $$;

CREATE FUNCTION private.piece_technical_workspace_v1(p_action text,p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE sid uuid:=private.ws_requested_sector(); actor uuid:=auth.uid(); pid uuid; bid uuid; p public.production_pieces;
 f private.piece_reference_files_v2; t private.piece_technical_profiles_v2; mid uuid; d jsonb; refs jsonb; rid uuid; rev integer; item jsonb; result jsonb; files jsonb; q text;
BEGIN
 IF actor IS NULL OR sid IS NULL OR NOT private.sector_can_read(sid) THEN RAISE EXCEPTION 'Acesso técnico indisponível no setor.' USING ERRCODE='42501'; END IF;
 IF p_action='documents' THEN
  IF jsonb_typeof(p_payload->'piece_ids')<>'array' OR jsonb_array_length(p_payload->'piece_ids')>300 THEN RAISE EXCEPTION 'Consulte até 300 ocorrências do módulo.'; END IF;
  result:='{}'; FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'piece_ids') LOOP
   pid:=(item#>>'{}')::uuid; IF NOT private.piece_technical_access_v2(pid,false) THEN RAISE EXCEPTION 'Ocorrência fora do acesso autorizado.' USING ERRCODE='42501'; END IF;
   result:=result||jsonb_build_object(pid::text,private.piece_technical_document_v2(pid));
  END LOOP; RETURN result;
 END IF;
 pid:=nullif(p_payload->>'piece_id','')::uuid; bid:=nullif(p_payload->>'batch_id','')::uuid;
 IF pid IS NOT NULL THEN
  IF NOT private.piece_technical_access_v2(pid,p_action<>'piece') THEN RAISE EXCEPTION 'Ocorrência fora do acesso autorizado.' USING ERRCODE='42501'; END IF;
  SELECT * INTO p FROM public.production_pieces WHERE id=pid;
  bid:=p.pcp_import_batch_id;
 END IF;
 IF p_action='piece' THEN
  RETURN coalesce(private.piece_technical_document_v2(pid),jsonb_build_object('schema_version',1,'revision',0,'operations','[]'::jsonb,'annotations','[]'::jsonb,'references',(SELECT coalesce(jsonb_agg(private.piece_reference_public_v2(r)),'[]') FROM private.piece_reference_files_v2 r JOIN private.piece_reference_links_v2 l ON l.file_id=r.id WHERE l.piece_id=pid AND r.is_current),'validation',jsonb_build_object('validated',false)));
 END IF;
 IF NOT coalesce(public.has_permission('manage_pcp') OR public.get_my_role() IN('admin','manager'),false) THEN RAISE EXCEPTION 'Somente responsáveis pelo PCP podem editar referências.' USING ERRCODE='42501'; END IF;
 IF p_action='catalog' THEN
  IF bid IS NULL OR NOT private.piece_reference_batch_access_v2(bid,true) THEN RAISE EXCEPTION 'Lote fora do acesso autorizado.' USING ERRCODE='42501'; END IF;
  q:=left(coalesce(p_payload->>'query',''),100);
  SELECT coalesce(jsonb_agg(private.piece_reference_public_v2(x)),'[]') INTO files FROM (SELECT f0.* FROM private.piece_reference_files_v2 f0 WHERE sector_id=sid AND batch_id=bid AND is_current AND (q='' OR relative_path ILIKE '%'||q||'%' OR original_name ILIKE '%'||q||'%' OR EXISTS(SELECT 1 FROM private.piece_reference_links_v2 l JOIN public.production_pieces p0 ON p0.id=l.piece_id LEFT JOIN public.pcp_import_rows r0 ON r0.batch_id=bid AND r0.barcode_normalized=p0.traceability_code WHERE l.file_id=f0.id AND (lower(p0.traceability_code)=lower(q) OR lower(r0.raw_cells->>13)=lower(q) OR lower(r0.raw_cells->>15)=lower(q) OR lower(r0.raw_cells->>16)=lower(q)))) ORDER BY created_at DESC LIMIT 100) x;
  RETURN jsonb_build_object('files',files,'counts',(SELECT coalesce(jsonb_object_agg(state,n),'{}') FROM (SELECT state,count(*) n FROM private.piece_reference_files_v2 WHERE sector_id=sid AND batch_id=bid AND is_current GROUP BY state) s)||jsonb_build_object('total',(SELECT count(*) FROM private.piece_reference_files_v2 WHERE sector_id=sid AND batch_id=bid AND is_current),'linked',(SELECT count(*) FROM private.piece_reference_files_v2 f0 WHERE sector_id=sid AND batch_id=bid AND is_current AND EXISTS(SELECT 1 FROM private.piece_reference_links_v2 l WHERE l.file_id=f0.id))),
   'materials',(SELECT coalesce(jsonb_agg(document||jsonb_build_object('id',id,'revision',revision,'aliases',aliases)),'[]') FROM private.piece_material_catalog_v2 WHERE sector_id=sid));
 ELSIF p_action='reserve' THEN
  IF NOT private.piece_reference_batch_access_v2(bid,true) THEN RAISE EXCEPTION 'Lote fora do acesso autorizado.' USING ERRCODE='42501'; END IF;
  IF p_payload->>'sha256' !~ '^[a-f0-9]{64}$' OR length(coalesce(p_payload->>'relative_path','')) NOT BETWEEN 1 AND 600 OR p_payload->>'relative_path' ~ '(^|/)\.\.(/|$)|^/|[[:cntrl:]]' OR (p_payload->>'byte_size')::bigint NOT BETWEEN 1 AND 20971520 THEN RAISE EXCEPTION 'Arquivo, caminho ou tamanho inválido.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(sid||':'||bid||':'||(p_payload->>'relative_path'),7));
  SELECT * INTO f FROM private.piece_reference_files_v2 WHERE sector_id=sid AND batch_id=bid AND relative_path=p_payload->>'relative_path' AND sha256=p_payload->>'sha256' FOR UPDATE;
  IF FOUND THEN RETURN private.piece_reference_public_v2(f)||jsonb_build_object('unchanged',f.state NOT IN('receiving','needs_analysis','failed'),'dimensions_mm',private.piece_reference_dimensions_v2(bid,f.file_key)); END IF;
  SELECT coalesce(max(revision),0)+1 INTO rev FROM private.piece_reference_files_v2 WHERE sector_id=sid AND batch_id=bid AND relative_path=p_payload->>'relative_path';
  rid:=gen_random_uuid();
  INSERT INTO private.piece_reference_files_v2(id,sector_id,batch_id,relative_path,original_name,file_key,kind,mime,byte_size,sha256,revision,storage_path,created_by,is_current)
  VALUES(rid,sid,bid,p_payload->>'relative_path',left(p_payload->>'original_name',255),upper(regexp_replace(p_payload->>'relative_path','^.*/','')),left(p_payload->>'kind',30),left(p_payload->>'mime',120),(p_payload->>'byte_size')::bigint,p_payload->>'sha256',rev,sid||'/'||bid||'/'||rid,actor,false) RETURNING * INTO f;
  RETURN private.piece_reference_public_v2(f)||jsonb_build_object('unchanged',false,'dimensions_mm',private.piece_reference_dimensions_v2(bid,f.file_key));
 ELSIF p_action='index_existing' THEN
  IF NOT private.piece_reference_batch_access_v2(bid,true) THEN RAISE EXCEPTION 'Lote fora do acesso autorizado.' USING ERRCODE='42501'; END IF;
  INSERT INTO private.piece_reference_files_v2(sector_id,batch_id,relative_path,original_name,file_key,kind,mime,byte_size,sha256,bucket_id,storage_path,legacy_image_id,state,created_by)
  SELECT sid,bid,'desenhos_originais/'||i.file_key,i.original_name,i.file_key,'drawing',i.content_type,i.byte_size,i.sha256,'pcp-piece-images',i.storage_path,i.id,'needs_analysis',actor FROM public.pcp_piece_images i WHERE i.batch_id=bid
  ON CONFLICT(sector_id,batch_id,relative_path,sha256) DO NOTHING;
  RETURN jsonb_build_object('files',(SELECT coalesce(jsonb_agg(private.piece_reference_public_v2(f)||jsonb_build_object('dimensions_mm',(SELECT CASE WHEN count(DISTINCT (r.raw_cells->5)::text||':'||(r.raw_cells->6)::text||':'||(r.raw_cells->7)::text)=1 THEN jsonb_build_array(min((r.raw_cells->>5)::numeric),min((r.raw_cells->>6)::numeric),min((r.raw_cells->>7)::numeric)) ELSE NULL END FROM public.pcp_import_rows r WHERE r.batch_id=bid AND upper(regexp_replace(replace(coalesce(r.raw_cells->>23,''),chr(92),'/'),'^.*/',''))=f.file_key AND r.raw_cells->>5 ~ '^[0-9]+(\.[0-9]+)?$' AND r.raw_cells->>6 ~ '^[0-9]+(\.[0-9]+)?$' AND r.raw_cells->>7 ~ '^[0-9]+(\.[0-9]+)?$'))),'[]') FROM private.piece_reference_files_v2 f WHERE sector_id=sid AND batch_id=bid AND state IN('needs_analysis','failed') AND legacy_image_id IS NOT NULL));
 ELSIF p_action IN('finish','link','propose','download','resume','retry') THEN
  SELECT * INTO f FROM private.piece_reference_files_v2 WHERE id=(p_payload->>'file_id')::uuid AND sector_id=sid FOR UPDATE;
  IF NOT FOUND OR NOT private.piece_reference_batch_access_v2(f.batch_id,true) THEN RAISE EXCEPTION 'Referência fora do acesso autorizado.' USING ERRCODE='42501'; END IF;
  IF p_action='download' THEN RETURN jsonb_build_object('bucket_id',f.bucket_id,'storage_path',f.storage_path,'sha256',f.sha256,'original_name',f.original_name,'mime',f.mime); END IF;
  IF p_action IN('finish','resume','retry') THEN
   IF NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id=f.bucket_id AND o.name=f.storage_path AND (o.metadata->>'size')::bigint=f.byte_size) THEN RAISE EXCEPTION 'Upload ainda não confirmado pelo armazenamento.'; END IF;
   IF p_action='finish' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(sid||':'||f.batch_id||':'||f.relative_path,7));
    IF EXISTS(SELECT 1 FROM private.piece_reference_files_v2 newer WHERE newer.sector_id=sid AND newer.batch_id=f.batch_id AND newer.relative_path=f.relative_path AND newer.is_current AND newer.revision>f.revision) THEN RAISE EXCEPTION 'Uma revisão mais recente já foi aceita. Recarregue a biblioteca.' USING ERRCODE='40001'; END IF;
    IF jsonb_typeof(p_payload->'analysis')<>'object' OR octet_length((p_payload->'analysis')::text)>1048576 THEN RAISE EXCEPTION 'Análise fora do limite.'; END IF;
    UPDATE private.piece_reference_files_v2 SET is_current=false WHERE sector_id=sid AND batch_id=f.batch_id AND relative_path=f.relative_path AND id<>f.id AND is_current;
    UPDATE private.piece_technical_profiles_v2 t2 SET revision=t2.revision+1,validated_revision=NULL WHERE t2.sector_id=sid AND EXISTS(SELECT 1 FROM jsonb_array_elements(t2.reference_versions) v JOIN private.piece_reference_files_v2 old ON old.id=(v->>'file_id')::uuid WHERE NOT old.is_current AND old.relative_path=f.relative_path AND old.batch_id=f.batch_id);
    UPDATE private.piece_reference_files_v2 SET analysis=p_payload->'analysis',parser_version=left(p_payload->'analysis'->>'parser_version',100),state='queued',is_current=true,accepted_at=clock_timestamp(),error=NULL WHERE id=f.id;
   ELSE UPDATE private.piece_reference_files_v2 SET state='queued',error=NULL WHERE id=f.id AND state='failed'; END IF;
   RETURN jsonb_build_object('accepted',true,'file_id',f.id,'state','queued');
  END IF;
  IF pid IS NULL OR p.pcp_import_batch_id<>f.batch_id THEN RAISE EXCEPTION 'Associe uma ocorrência deste lote.'; END IF;
  INSERT INTO private.piece_reference_links_v2(file_id,piece_id,method,linked_by) VALUES(f.id,pid,'manual',actor) ON CONFLICT(file_id,piece_id) DO UPDATE SET method='manual',linked_by=actor;
  IF p_action='link' THEN RETURN jsonb_build_object('linked',true); END IF;
  SELECT * INTO t FROM private.piece_technical_profiles_v2 WHERE piece_id=pid;
  d:=coalesce(t.document,'{}')||jsonb_build_object('schema_version',1,'operations',coalesce(f.analysis->'operations','[]'),'annotations',coalesce(f.analysis->'annotations','[]'),'source_revision',jsonb_build_object('file_id',f.id,'hash',f.sha256,'revision',f.revision),'native_frame',f.analysis->'native_frame','frame',jsonb_build_object('units','mm','origin','lower-left-A','confirmed',false,'source',f.original_name));
  SELECT coalesce(jsonb_agg((o-'confirmed')||jsonb_build_object('state','pending','confirmed','{}'::jsonb,'source',jsonb_build_object('file_id',f.id,'hash',f.sha256,'revision',f.revision))),'[]') INTO refs FROM jsonb_array_elements(d->'operations') o;
  d:=jsonb_set(d,'{operations}',refs);
  RETURN private.piece_technical_workspace_v1('save',jsonb_build_object('piece_id',pid,'revision',coalesce(t.revision,0),'document',d));
 ELSIF p_action='material_save' THEN
  d:=p_payload->'material'; refs:=coalesce(p_payload->'aliases','[]');
  IF jsonb_typeof(d)<>'object' OR octet_length(d::text)>240000 OR length(coalesce(d->>'name','')) NOT BETWEEN 1 AND 300 OR jsonb_typeof(refs)<>'array' OR jsonb_array_length(refs)>30 THEN RAISE EXCEPTION 'Cadastro de material inválido.'; END IF;
  q:=md5(coalesce(d->>'code','')||'|'||(d->>'name')||'|'||coalesce(d->>'manufacturer','')||'|'||coalesce(d->>'line','')||'|'||coalesce(d->>'finish',''));
  INSERT INTO private.piece_material_catalog_v2(sector_id,identity_key,document,aliases,updated_by) VALUES(sid,q,d,refs,actor)
  ON CONFLICT(sector_id,identity_key) DO UPDATE SET document=excluded.document,aliases=excluded.aliases,revision=piece_material_catalog_v2.revision+1,updated_by=actor,updated_at=now() RETURNING id INTO mid;
  UPDATE private.piece_technical_profiles_v2 SET revision=revision+1,validated_revision=NULL,document=jsonb_set(document,'{material,state}','"pending"') WHERE sector_id=sid AND (document->'material'->>'catalog_id'=mid::text OR document->'material'->>'id'=mid::text);
  RETURN jsonb_build_object('id',mid,'saved',true);
 ELSIF p_action IN('save','validate') THEN
  IF pid IS NULL THEN RAISE EXCEPTION 'Ocorrência obrigatória.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(pid::text,2));
  SELECT * INTO t FROM private.piece_technical_profiles_v2 WHERE piece_id=pid FOR UPDATE;
  IF coalesce(t.revision,0)<>coalesce((p_payload->>'revision')::int,0) THEN RAISE EXCEPTION 'A revisão técnica mudou. Recarregue antes de salvar.' USING ERRCODE='40001'; END IF;
  IF p_action='validate' THEN
   IF t.piece_id IS NULL THEN RAISE EXCEPTION 'Salve a revisão antes de validar.'; END IF;
   PERFORM private.validate_piece_technical_v2(t.document,p);
   UPDATE private.piece_technical_profiles_v2 SET validated_revision=revision,validated_by=actor,validated_at=now() WHERE piece_id=pid;
   RETURN private.piece_technical_document_v2(pid);
  END IF;
  d:=(p_payload->'document')-'references'-'validation'-'revision';
  IF jsonb_path_exists(d,'$.**.texture_url') THEN RAISE EXCEPTION 'Selecione a amostra protegida na biblioteca de referências.'; END IF;
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR octet_length(d::text)>1048576 OR jsonb_typeof(d->'operations') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'operations')>128 THEN RAISE EXCEPTION 'Documento técnico inválido ou acima de 128 operações.'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('file_id',f.id,'hash',f.sha256,'revision',f.revision)),'[]') INTO refs FROM private.piece_reference_files_v2 f WHERE f.id IN(
   SELECT DISTINCT (v#>>'{}')::uuid FROM jsonb_path_query(d,'$.**.file_id') v UNION SELECT nullif(d->'material'->>'texture_file_id','')::uuid)
   AND f.sector_id=sid AND f.is_current AND (f.kind='texture' OR EXISTS(SELECT 1 FROM private.piece_reference_links_v2 l WHERE l.file_id=f.id AND l.piece_id=pid));
  FOR item IN SELECT DISTINCT jsonb_build_object('id',v#>>'{}') FROM jsonb_path_query(d,'$.**.file_id') v UNION SELECT jsonb_build_object('id',d->'material'->>'texture_file_id') WHERE nullif(d->'material'->>'texture_file_id','') IS NOT NULL LOOP
   IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(refs) x WHERE x->>'file_id'=item->>'id') THEN RAISE EXCEPTION 'Referência não associada à ocorrência ou revisão indisponível.'; END IF;
  END LOOP;
  INSERT INTO private.piece_technical_profiles_v2(piece_id,sector_id,revision,document,production_snapshot,reference_versions,updated_by)
   VALUES(pid,sid,1,d,private.piece_technical_fingerprint_v2(p),refs,actor)
  ON CONFLICT(piece_id) DO UPDATE SET document=excluded.document,production_snapshot=excluded.production_snapshot,reference_versions=excluded.reference_versions,revision=piece_technical_profiles_v2.revision+1,validated_revision=NULL,validated_by=NULL,validated_at=NULL,updated_by=actor,updated_at=now();
  RETURN private.piece_technical_document_v2(pid);
 END IF;
 RAISE EXCEPTION 'Ação técnica não reconhecida.';
END $$;

CREATE FUNCTION public.piece_technical_workspace_v1(p_action text,p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.piece_technical_workspace_v1(p_action,p_payload) $$;
REVOKE ALL ON FUNCTION public.piece_technical_workspace_v1(text,jsonb) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION private.piece_technical_workspace_v1(text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.piece_technical_workspace_v1(text,jsonb),private.piece_technical_workspace_v1(text,jsonb) TO authenticated;

-- Same existing storage provider/quota, private originals. No public bucket or executable file processing.
INSERT INTO storage.buckets(id,name,public,file_size_limit) VALUES('piece-references','piece-references',false,20971520) ON CONFLICT(id) DO NOTHING;
CREATE FUNCTION public.piece_reference_storage_access_v2(p_path text,p_write boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM private.piece_reference_files_v2 f WHERE f.bucket_id='piece-references' AND f.storage_path=p_path
 AND private.piece_reference_batch_access_v2(f.batch_id,true) AND (NOT p_write OR f.created_by=auth.uid() AND f.state='receiving'))
$$;
REVOKE ALL ON FUNCTION public.piece_reference_storage_access_v2(text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.piece_reference_storage_access_v2(text,boolean) TO authenticated;
CREATE POLICY piece_reference_insert_v2 ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='piece-references' AND public.piece_reference_storage_access_v2(name,true));
CREATE POLICY piece_reference_select_v2 ON storage.objects FOR SELECT TO authenticated USING(bucket_id='piece-references' AND public.piece_reference_storage_access_v2(name,false));

-- Assembly validations include the technical revision; changing a source invalidates only dependent modules.
CREATE FUNCTION private.piece_reference_original_changed_v2() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' OR NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.storage_path IS DISTINCT FROM OLD.storage_path THEN
  UPDATE private.piece_technical_profiles_v2 t SET revision=t.revision+1,validated_revision=NULL WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(t.reference_versions) v JOIN private.piece_reference_files_v2 f ON f.id=(v->>'file_id')::uuid WHERE f.legacy_image_id=OLD.id);
  UPDATE private.piece_reference_files_v2 SET is_current=false WHERE legacy_image_id=OLD.id;
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER piece_reference_original_changed_v2 AFTER UPDATE OF sha256,storage_path OR DELETE ON public.pcp_piece_images FOR EACH ROW EXECUTE FUNCTION private.piece_reference_original_changed_v2();
CREATE OR REPLACE FUNCTION private.assembly_piece_snapshot(p public.production_pieces) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('id',p.id,'traceability_code',CASE WHEN p.traceability_code ~ '^[0-9]{8}$' THEN p.traceability_code END,
 'piece_name',p.piece_name,'length',p.length,'width',p.width,'height',p.height,'thickness',p.thickness,'material',p.material,
 'environment',p.environment,'production_order_id',p.production_order_id,'batch_id',p.pcp_import_batch_id,
 'lot_id',p.lot_id,'quantity',p.quantity,'is_active',p.is_active)||coalesce((SELECT jsonb_build_object('technical_revision',revision) FROM private.piece_technical_profiles_v2 WHERE piece_id=p.id),'{}'::jsonb)
$$;
ALTER FUNCTION private.assembly_guide_v1(text,text) RENAME TO assembly_guide_base_v1;
CREATE FUNCTION private.assembly_guide_v1(p_token text,p_code text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE d jsonb; x jsonb; docs jsonb:='{}';
BEGIN
 d:=private.assembly_guide_base_v1(p_token,p_code);
 FOR x IN SELECT value FROM jsonb_array_elements(d->'parts') LOOP
  docs:=docs||jsonb_build_object(x->'piece'->>'id',private.piece_technical_document_v2((x->'piece'->>'id')::uuid,true));
 END LOOP;
 RETURN d||jsonb_build_object('technical_by_piece',docs);
END $$;
DO $$ DECLARE p record; BEGIN
 FOR p IN SELECT oid::regprocedure AS sig FROM pg_proc WHERE pronamespace='private'::regnamespace AND (proname LIKE 'piece_reference_%v2' OR proname LIKE 'piece_technical_%v2' OR proname IN('validate_piece_technical_v2','process_piece_references_v2','assembly_guide_base_v1','assembly_guide_v1')) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',p.sig);
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN
  PERFORM cron.schedule('leoflow-piece-reference-index-v2','10 seconds','SET statement_timeout=''3s''; SELECT private.process_piece_references_v2();');
 ELSE RAISE EXCEPTION 'O agendador existente pg_cron é necessário para os arquivos aceitos.'; END IF;
END $$;
COMMIT;
