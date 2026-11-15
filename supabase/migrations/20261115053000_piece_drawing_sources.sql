-- Read only, one authorized physical occurrence. P/Q identify files, not parameters.
CREATE OR REPLACE FUNCTION public.piece_drawing_sources_v1(p_piece_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE p public.production_pieces; r public.pcp_import_rows; matches integer; refs jsonb;
BEGIN
  IF NOT coalesce(private.piece_technical_access_v2(p_piece_id, false), false) THEN
    RAISE EXCEPTION 'Ocorrência fora do acesso autorizado.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO p FROM public.production_pieces WHERE id = p_piece_id AND is_active;
  IF NOT FOUND THEN RETURN jsonb_build_object('references', '[]'::jsonb); END IF;
  SELECT count(*) INTO matches FROM public.pcp_import_rows WHERE batch_id = p.pcp_import_batch_id AND barcode_normalized = p.traceability_code;
  IF matches <> 1 THEN RETURN jsonb_build_object('references', '[]'::jsonb, 'reason', 'Linha PCP ausente ou ambígua.'); END IF;
  SELECT * INTO r FROM public.pcp_import_rows WHERE batch_id = p.pcp_import_batch_id AND barcode_normalized = p.traceability_code;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.original_name, 'hash', f.sha256, 'revision', f.revision,
    'face', CASE WHEN regexp_replace(upper(f.file_key), '\.[^.]*$', '') = upper(r.raw_cells->>15) THEN 'A' ELSE 'B' END,
    'analysis', f.analysis - 'preview_data_url')), '[]'::jsonb) INTO refs
  FROM (SELECT f0.* FROM private.piece_reference_files_v2 f0
    WHERE f0.sector_id = private.ws_requested_sector() AND f0.batch_id = p.pcp_import_batch_id AND f0.is_current
      AND f0.kind = 'machining' AND f0.state IN ('ready', 'review_required', 'conflict', 'unsupported')
      AND regexp_replace(upper(f0.file_key), '\.[^.]*$', '') IN (nullif(upper(r.raw_cells->>15), ''), nullif(upper(r.raw_cells->>16), ''))
      AND EXISTS (SELECT 1 FROM private.piece_reference_links_v2 l WHERE l.file_id = f0.id AND l.piece_id = p.id)
    ORDER BY f0.file_key, f0.id LIMIT 12) f;
  RETURN jsonb_build_object('row_id', r.id, 'row_hash', r.row_hash, 'row_number', r.row_number,
    'programs', jsonb_build_object('A', r.raw_cells->>15, 'B', r.raw_cells->>16), 'references', refs);
END $$;
REVOKE ALL ON FUNCTION public.piece_drawing_sources_v1(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.piece_drawing_sources_v1(uuid) TO authenticated;
COMMENT ON FUNCTION public.piece_drawing_sources_v1(uuid) IS 'Current linked P/Q references for one sector-authorized occurrence. No storage URL, raw source, or manufacturing validation.';
