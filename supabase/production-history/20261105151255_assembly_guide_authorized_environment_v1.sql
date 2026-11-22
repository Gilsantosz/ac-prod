-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261105151255 / nome assembly_guide_authorized_environment_v1. Registro histórico: NÃO reaplicar.

-- External environments come only from the module field reviewed by its validator.
-- Raw exporter context can include internal customer references.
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
 SELECT jsonb_agg(jsonb_build_object('piece',(x->'piece')-'production_order_id'-'batch_id'-'lot_id'-'environment',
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
