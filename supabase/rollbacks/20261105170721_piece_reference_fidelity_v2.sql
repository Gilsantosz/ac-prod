-- Rollback of 20261105170721_piece_reference_fidelity_v2.
-- Removes the reference library, technical profiles and material catalogue.
-- Production pieces, quantities, statuses, PCP rows and original drawings are untouched.
-- Uploaded reference objects are kept in storage; the bucket is removed only when empty.
BEGIN;
SET LOCAL lock_timeout = '3s';

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     AND EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'leoflow-piece-reference-index-v2') THEN
    PERFORM cron.unschedule('leoflow-piece-reference-index-v2');
  END IF;
END $$;

DROP POLICY IF EXISTS piece_reference_insert_v2 ON storage.objects;
DROP POLICY IF EXISTS piece_reference_select_v2 ON storage.objects;
DROP TRIGGER IF EXISTS piece_reference_original_changed_v2 ON public.pcp_piece_images;

DROP FUNCTION IF EXISTS public.piece_technical_workspace_v1(text, jsonb);
DROP FUNCTION IF EXISTS public.piece_reference_storage_access_v2(text, boolean);

-- Restore the external guide that existed before V2 (the public wrapper resolves by name).
DO $$ BEGIN
  IF to_regprocedure('private.assembly_guide_base_v1(text,text)') IS NOT NULL THEN
    DROP FUNCTION IF EXISTS private.assembly_guide_v1(text, text);
    ALTER FUNCTION private.assembly_guide_base_v1(text, text) RENAME TO assembly_guide_v1;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION private.assembly_piece_snapshot(p public.production_pieces) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT jsonb_build_object('id',p.id,'traceability_code',CASE WHEN p.traceability_code ~ '^[0-9]{8}$' THEN p.traceability_code END,
 'piece_name',p.piece_name,'length',p.length,'width',p.width,'height',p.height,'thickness',p.thickness,'material',p.material,
 'environment',p.environment,'production_order_id',p.production_order_id,'batch_id',p.pcp_import_batch_id,
 'lot_id',p.lot_id,'quantity',p.quantity,'is_active',p.is_active)
$$;
REVOKE ALL ON FUNCTION private.assembly_piece_snapshot(public.production_pieces) FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS private.piece_technical_workspace_v1(text, jsonb);
DROP FUNCTION IF EXISTS private.process_piece_references_v2();
DROP FUNCTION IF EXISTS private.piece_reference_original_changed_v2();
DROP FUNCTION IF EXISTS private.validate_piece_technical_v2(jsonb, public.production_pieces);
DROP FUNCTION IF EXISTS private.piece_technical_document_v2(uuid, boolean);
DROP FUNCTION IF EXISTS private.piece_technical_fingerprint_v2(public.production_pieces);
DROP FUNCTION IF EXISTS private.piece_technical_access_v2(uuid, boolean);
DROP FUNCTION IF EXISTS private.piece_reference_batch_access_v2(uuid, boolean);
DROP FUNCTION IF EXISTS private.piece_reference_dimensions_v2(uuid, text);
DROP FUNCTION IF EXISTS private.piece_reference_public_v2(private.piece_reference_files_v2);
DROP FUNCTION IF EXISTS private.piece_technical_segment_in_face_v2(jsonb, jsonb, numeric, numeric);
DROP FUNCTION IF EXISTS private.piece_technical_segments_cross_v2(jsonb, jsonb, jsonb, jsonb);
DROP FUNCTION IF EXISTS private.piece_technical_on_segment_v2(jsonb, jsonb, jsonb);
DROP FUNCTION IF EXISTS private.piece_technical_cross_v2(jsonb, jsonb, jsonb);
DROP FUNCTION IF EXISTS private.piece_technical_polygon_v2(jsonb);
DROP FUNCTION IF EXISTS private.piece_technical_path_v2(jsonb, integer);
DROP FUNCTION IF EXISTS private.piece_technical_number_v2(jsonb, boolean);
DROP FUNCTION IF EXISTS private.piece_technical_source_v2(jsonb);

DROP TABLE IF EXISTS private.piece_reference_links_v2;
DROP TABLE IF EXISTS private.piece_technical_profiles_v2;
DROP TABLE IF EXISTS private.piece_material_catalog_v2;
DROP TABLE IF EXISTS private.piece_reference_files_v2;

DELETE FROM storage.buckets b
WHERE b.id = 'piece-references'
  AND NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = b.id);

COMMIT;
