-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261106104326 / nome piece_reference_fidelity_v2_p5_workspace. Registro histórico: NÃO reaplicar.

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
