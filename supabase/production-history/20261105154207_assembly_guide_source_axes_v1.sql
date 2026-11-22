-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261105154207 / nome assembly_guide_source_axes_v1. Registro histórico: NÃO reaplicar.

-- Normalize the external dimensions before removing the private PCP batch identity.
-- Internal snapshots and production records retain their original source values.
CREATE OR REPLACE FUNCTION private.assembly_guide_v1(p_token text,p_code text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s private.piece_assembly_shares; doc jsonb; parts jsonb; selected jsonb; n integer;
BEGIN
 IF p_token IS NULL OR p_token !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Acesso ao guia inválido ou expirado.' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM private.piece_assembly_shares WHERE token_hash=sha256(convert_to(p_token,'UTF8')) AND revoked_at IS NULL AND expires_at>now();
 IF NOT FOUND THEN RAISE EXCEPTION 'Acesso ao guia inválido ou expirado.' USING ERRCODE='42501'; END IF;
 doc:=private.assembly_document(s.module_id);
 IF doc IS NULL OR NOT (doc->>'validated')::boolean OR (doc->>'version')::integer<>s.version THEN
  RAISE EXCEPTION 'Montagem alterada ou indisponível. Solicite um guia atualizado.' USING ERRCODE='42501'; END IF;
 SELECT jsonb_agg(jsonb_build_object('piece',((x->'piece')-'production_order_id'-'batch_id'-'lot_id'-'environment'-'height') ||
  CASE WHEN nullif(x->'piece'->>'batch_id','') IS NOT NULL AND (x->'piece'->>'height')::numeric>0
   THEN jsonb_build_object('length',x->'piece'->'width','width',x->'piece'->'height') ELSE '{}'::jsonb END,
  'position',x->'position','rotation',x->'rotation','location',x->'location')) INTO parts FROM jsonb_array_elements(doc->'parts') x;
 doc:=(doc-'validated_by'-'source')||jsonb_build_object('parts',parts);
 IF p_code IS NOT NULL THEN
  IF p_code !~ '^[0-9]{8}$' THEN RAISE EXCEPTION 'Digite os oito dígitos da etiqueta física.'; END IF;
  SELECT count(*),jsonb_agg(x)->0 INTO n,selected FROM jsonb_array_elements(parts) x WHERE x->'piece'->>'traceability_code'=p_code;
  IF n=0 THEN RAISE EXCEPTION 'Etiqueta não encontrada neste guia. Confira o código ou solicite o projeto correto.'; END IF;
  IF n>1 THEN RAISE EXCEPTION 'Código ambíguo neste módulo. Solicite a correção do vínculo.'; END IF;
  doc:=doc||jsonb_build_object('selected_piece_id',selected->'piece'->>'id');
 END IF;
 RETURN doc;
END $$;
