-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261106104231 / nome piece_reference_fidelity_v2_p4_validate. Registro histórico: NÃO reaplicar.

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
