-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261106104118 / nome piece_reference_fidelity_v2_p2_access. Registro histórico: NÃO reaplicar.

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
