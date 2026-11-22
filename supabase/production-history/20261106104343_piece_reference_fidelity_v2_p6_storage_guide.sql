-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261106104343 / nome piece_reference_fidelity_v2_p6_storage_guide. Registro histórico: NÃO reaplicar.

SET LOCAL lock_timeout='3s';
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
