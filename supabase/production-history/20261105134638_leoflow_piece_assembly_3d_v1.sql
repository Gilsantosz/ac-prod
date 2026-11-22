-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261105134638 / nome leoflow_piece_assembly_3d_v1. Registro histórico: NÃO reaplicar.

-- Assembly coordinates are authored separately from PCP production data. Millimetres,
-- right-handed axes: +X right, +Y up, +Z toward a viewer in front. XYZ Euler degrees.
BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE private.piece_assembly_modules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sector_id uuid NOT NULL REFERENCES public.sectors(id),
 production_order_id uuid NOT NULL REFERENCES public.production_orders(id) ON DELETE CASCADE,
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 120), environment text NOT NULL DEFAULT '',
 part_count integer NOT NULL DEFAULT 0, source text NOT NULL CHECK(length(source) BETWEEN 1 AND 500), version integer NOT NULL DEFAULT 1,
 validated_version integer, validated_by uuid REFERENCES public.profiles(id), validated_at timestamptz,
 created_by uuid NOT NULL REFERENCES public.profiles(id), updated_by uuid NOT NULL REFERENCES public.profiles(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE private.piece_assembly_parts (
 module_id uuid NOT NULL REFERENCES private.piece_assembly_modules(id) ON DELETE CASCADE,
 piece_id uuid PRIMARY KEY REFERENCES public.production_pieces(id) ON DELETE CASCADE,
 position jsonb NOT NULL, rotation jsonb NOT NULL, location text NOT NULL DEFAULT '', snapshot jsonb NOT NULL
);
CREATE INDEX assembly_parts_module_idx ON private.piece_assembly_parts(module_id);
CREATE INDEX assembly_modules_scope_idx ON private.piece_assembly_modules(sector_id,production_order_id);
CREATE TABLE private.piece_assembly_versions (
 module_id uuid NOT NULL REFERENCES private.piece_assembly_modules(id) ON DELETE CASCADE,
 version integer NOT NULL, document jsonb NOT NULL, author uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(module_id,version)
);
CREATE TABLE private.piece_assembly_shares (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), module_id uuid NOT NULL REFERENCES private.piece_assembly_modules(id) ON DELETE CASCADE,
 version integer NOT NULL, token_hash bytea UNIQUE NOT NULL, expires_at timestamptz NOT NULL,
 revoked_at timestamptz, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.piece_assembly_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.piece_assembly_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.piece_assembly_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.piece_assembly_shares ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.piece_assembly_modules,private.piece_assembly_parts,private.piece_assembly_versions,private.piece_assembly_shares FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.assembly_piece_snapshot(p public.production_pieces) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_build_object('id',p.id,'traceability_code',CASE WHEN p.traceability_code ~ '^[0-9]{8}$' THEN p.traceability_code END,
 'piece_name',p.piece_name,'length',p.length,'width',p.width,'height',p.height,'thickness',p.thickness,'material',p.material,
 'environment',p.environment,'production_order_id',p.production_order_id,'batch_id',p.pcp_import_batch_id,
 'lot_id',p.lot_id,'quantity',p.quantity,'is_active',p.is_active)
$$;


CREATE FUNCTION private.assembly_document(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE m private.piece_assembly_modules; parts jsonb; valid boolean;
BEGIN
 SELECT * INTO m FROM private.piece_assembly_modules WHERE id=p_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('piece',a.snapshot,'position',a.position,'rotation',a.rotation,'location',a.location) ORDER BY a.piece_id),'[]'::jsonb)
 INTO parts FROM private.piece_assembly_parts a WHERE a.module_id=m.id;
 valid:=m.validated_version=m.version AND jsonb_array_length(parts)=m.part_count AND m.part_count>0 AND NOT EXISTS (
  SELECT 1 FROM private.piece_assembly_parts a LEFT JOIN public.production_pieces p ON p.id=a.piece_id
  WHERE a.module_id=m.id AND (p.id IS NULL OR p.is_active IS DISTINCT FROM true
   OR a.snapshot IS DISTINCT FROM private.assembly_piece_snapshot(p)
   OR NOT EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='production_pieces' AND w.resource_id=p.id::text AND w.sector_id=m.sector_id))
 ) AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=m.validated_by AND p.active IS TRUE
  AND (p.role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles s WHERE s.profile_id=p.id AND s.sector_id=m.sector_id)))
 AND EXISTS(SELECT 1 FROM public.sectors s WHERE s.id=m.sector_id AND s.active);
 RETURN jsonb_build_object('id',m.id,'name',m.name,'environment',m.environment,'version',m.version,
  'source',m.source,'validated',coalesce(valid,false),'validated_by',m.validated_by,'validated_at',m.validated_at,
  'axis','X direita; Y cima; Z frente; posição do centro em mm; rotação XYZ em graus','parts',parts);
END $$;

CREATE FUNCTION private.assembly_workspace_v1(p_action text,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE sid uuid; actor uuid:=auth.uid(); mid uuid; m private.piece_assembly_modules;
 doc jsonb; item jsonb; piece public.production_pieces; n integer; code text; share_id uuid;
BEGIN
 sid:=private.ws_requested_sector();
 IF actor IS NULL OR sid IS NULL OR NOT coalesce(public.can_view_order_consultation(),false)
  OR NOT private.sector_can_read(sid) THEN RAISE EXCEPTION 'Acesso à montagem indisponível no setor.' USING ERRCODE='42501'; END IF;
 IF p_action='piece' THEN
  SELECT module_row.id INTO mid FROM private.piece_assembly_modules module_row JOIN private.piece_assembly_parts a ON a.module_id=module_row.id
   WHERE a.piece_id=(p_payload->>'piece_id')::uuid AND module_row.sector_id=sid;
  RETURN private.assembly_document(mid);
 END IF;
 IF p_action NOT IN ('save','validate','share','revoke') THEN RAISE EXCEPTION 'Ação de montagem inválida.' USING ERRCODE='22023'; END IF;
 IF NOT coalesce(public.has_permission('manage_pcp') OR public.get_my_role() IN ('admin','manager'),false) THEN
  RAISE EXCEPTION 'Somente responsáveis pelo PCP podem editar e validar montagens.' USING ERRCODE='42501'; END IF;
 mid:=nullif(p_payload->>'id','')::uuid;
 IF mid IS NOT NULL THEN
  SELECT * INTO m FROM private.piece_assembly_modules WHERE id=mid AND sector_id=sid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Montagem não disponível.' USING ERRCODE='42501'; END IF;
  IF m.version IS DISTINCT FROM (p_payload->>'version')::integer THEN RAISE EXCEPTION 'Montagem alterada. Recarregue antes de salvar.' USING ERRCODE='40001'; END IF;
 ELSIF p_action<>'save' THEN RAISE EXCEPTION 'Salve a montagem antes de continuar.'; END IF;
 IF p_action='save' THEN
  IF jsonb_typeof(p_payload->'parts') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'parts') NOT BETWEEN 1 AND 300
   OR length(coalesce(p_payload->>'name','')) NOT BETWEEN 1 AND 120 OR length(coalesce(p_payload->>'source','')) NOT BETWEEN 1 AND 500
   OR length(coalesce(p_payload->>'environment',''))>200 THEN RAISE EXCEPTION 'Confira nome, origem e composição (1 a 300 peças).'; END IF;
  IF mid IS NULL THEN
   SELECT p.* INTO piece FROM sector_workspace.production_pieces p
    WHERE p.id=(p_payload->'parts'->0->>'piece_id')::uuid AND p.is_active IS TRUE;
   IF piece.production_order_id IS NULL THEN RAISE EXCEPTION 'Peça sem pedido válido no setor.' USING ERRCODE='42501'; END IF;
   INSERT INTO private.piece_assembly_modules(sector_id,production_order_id,name,environment,source,created_by,updated_by)
    VALUES(sid,piece.production_order_id,p_payload->>'name',coalesce(p_payload->>'environment',''),p_payload->>'source',actor,actor) RETURNING * INTO m;
   mid:=m.id;
  ELSE
   UPDATE private.piece_assembly_modules SET name=p_payload->>'name',environment=coalesce(p_payload->>'environment',''),source=p_payload->>'source',
    version=version+1,validated_version=NULL,validated_by=NULL,validated_at=NULL,updated_by=actor,updated_at=now() WHERE id=mid RETURNING * INTO m;
  END IF;
  DELETE FROM private.piece_assembly_parts WHERE module_id=mid;
  FOR item IN SELECT * FROM jsonb_array_elements(p_payload->'parts') LOOP
   IF jsonb_typeof(item->'position') IS DISTINCT FROM 'array' OR jsonb_array_length(item->'position')<>3
    OR jsonb_typeof(item->'rotation') IS DISTINCT FROM 'array' OR jsonb_array_length(item->'rotation')<>3
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(item->'position') x WHERE jsonb_typeof(x)<>'number' OR abs(x::text::numeric)>100000)
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(item->'rotation') x WHERE jsonb_typeof(x)<>'number' OR abs(x::text::numeric)>360)
    OR length(coalesce(item->>'location',''))>300 THEN RAISE EXCEPTION 'Posição em mm ou rotação em graus inválida.'; END IF;
   SELECT p.* INTO piece FROM sector_workspace.production_pieces p WHERE p.id=(item->>'piece_id')::uuid AND p.is_active IS TRUE;
   IF NOT FOUND OR piece.production_order_id IS DISTINCT FROM m.production_order_id
    OR NOT coalesce(piece.length>0 AND piece.width>0 AND piece.thickness>0 AND piece.length<=100000 AND piece.width<=100000 AND piece.thickness<=100000,false) OR piece.quantity IS DISTINCT FROM 1
    OR NOT EXISTS(SELECT 1 FROM private.ws_ownership w WHERE w.relation_name='production_pieces' AND w.resource_id=piece.id::text AND w.sector_id=sid)
    THEN RAISE EXCEPTION 'A composição exige ocorrências individuais ativas do mesmo pedido e setor, com medidas válidas.' USING ERRCODE='42501'; END IF;
   INSERT INTO private.piece_assembly_parts(module_id,piece_id,position,rotation,location,snapshot)
    VALUES(mid,piece.id,item->'position',item->'rotation',coalesce(item->>'location',''),private.assembly_piece_snapshot(piece));
  END LOOP;
  UPDATE private.piece_assembly_modules SET part_count=jsonb_array_length(p_payload->'parts') WHERE id=mid;
  doc:=private.assembly_document(mid);
  INSERT INTO private.piece_assembly_versions(module_id,version,document,author) VALUES(mid,m.version,doc,actor);
 ELSIF p_action='validate' THEN
  IF EXISTS(SELECT 1 FROM private.piece_assembly_parts WHERE module_id=mid AND btrim(location)='') THEN RAISE EXCEPTION 'Informe a localização de cada peça antes de validar.'; END IF;
  UPDATE private.piece_assembly_modules SET validated_version=version,validated_by=actor,validated_at=now() WHERE id=mid;
  doc:=private.assembly_document(mid);
  IF NOT (doc->>'validated')::boolean THEN RAISE EXCEPTION 'As peças mudaram. Confira e salve uma nova versão.'; END IF;
  UPDATE private.piece_assembly_versions SET document=doc WHERE module_id=mid AND version=m.version;
 ELSIF p_action='share' THEN
  doc:=private.assembly_document(mid);
  IF NOT (doc->>'validated')::boolean THEN RAISE EXCEPTION 'Valide a montagem atual antes de compartilhar.'; END IF;
  -- Two independent UUIDs supply 244 random bits. Only their SHA-256 is persisted.
  code:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  INSERT INTO private.piece_assembly_shares(module_id,version,token_hash,expires_at,created_by)
   VALUES(mid,m.version,sha256(convert_to(code,'UTF8')),now()+interval '7 days',actor) RETURNING id INTO share_id;
  RETURN jsonb_build_object('token',code,'id',share_id,'expires_in_days',7);
 ELSE
  UPDATE private.piece_assembly_shares SET revoked_at=now() WHERE module_id=mid AND revoked_at IS NULL;
 END IF;
 RETURN private.assembly_document(mid);
END $$;


CREATE FUNCTION private.assembly_guide_v1(p_token text,p_code text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s private.piece_assembly_shares; doc jsonb; parts jsonb; selected jsonb; n integer;
BEGIN
 IF p_token IS NULL OR p_token !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Acesso ao guia inválido ou expirado.' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM private.piece_assembly_shares WHERE token_hash=sha256(convert_to(p_token,'UTF8')) AND revoked_at IS NULL AND expires_at>now();
 IF NOT FOUND THEN RAISE EXCEPTION 'Acesso ao guia inválido ou expirado.' USING ERRCODE='42501'; END IF;
 doc:=private.assembly_document(s.module_id);
 IF doc IS NULL OR NOT (doc->>'validated')::boolean OR (doc->>'version')::integer<>s.version THEN
  RAISE EXCEPTION 'Montagem alterada ou indisponível. Solicite um guia atualizado.' USING ERRCODE='42501'; END IF;
 SELECT jsonb_agg(jsonb_build_object('piece',(x->'piece')-'production_order_id'-'batch_id'-'lot_id',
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
-- Public wrappers preserve the established invoker/definer boundary.
CREATE FUNCTION public.assembly_workspace_v1(p_action text,p_payload jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT private.assembly_workspace_v1(p_action,p_payload) $$;
CREATE FUNCTION public.assembly_guide_v1(p_token text,p_code text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT private.assembly_guide_v1(p_token,p_code) $$;
REVOKE ALL ON FUNCTION private.assembly_piece_snapshot(public.production_pieces),private.assembly_document(uuid),private.assembly_workspace_v1(text,jsonb),private.assembly_guide_v1(text,text),public.assembly_workspace_v1(text,jsonb),public.assembly_guide_v1(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.assembly_workspace_v1(text,jsonb),public.assembly_workspace_v1(text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.assembly_guide_v1(text,text) TO anon,authenticated;
COMMIT;
