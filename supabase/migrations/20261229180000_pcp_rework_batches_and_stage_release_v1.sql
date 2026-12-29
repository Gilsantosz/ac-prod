BEGIN;
SET LOCAL lock_timeout='8s';

-- Assistência técnica e complemento + trava de etapas por lote.
--   * Assistência/complemento: o arquivo de um lote já fabricado entra como uma nova ordem de
--     produção. Lote, pedido e peça ganham o sufixo -AT1, -AT2 (assistência) ou -CP1, -CP2
--     (complemento); a etiqueta continua com o mesmo código de rastreabilidade de 8 dígitos e a
--     coleta encontra a peça nova.
--   * Trava por lote: 'obrigatorio' (padrão dos lotes normais) ou 'livre' (padrão de assistência e
--     complemento). No livre a coleta não é recusada por etapa anterior pendente e a coleta na
--     Embalagem dá baixa nas etapas anteriores que faltavam. Essa baixa não vira leitura de
--     produção de Corte, Bordo etc.: fica em tabela própria, com a etapa que a gerou.
-- Rollback: supabase/rollbacks/20261229180000_pcp_rework_batches_and_stage_release_v1.sql

CREATE TABLE IF NOT EXISTS private.pcp_rework_batches_v1 (
 batch_id uuid PRIMARY KEY REFERENCES public.promob_import_batches(id) ON DELETE CASCADE,
 sector_id uuid NOT NULL REFERENCES public.sectors(id),
 kind text NOT NULL CHECK (kind IN ('assistencia','complemento')),
 suffix text NOT NULL CHECK (suffix ~ '^(AT|CP)[1-9][0-9]{0,2}$'),
 original_lot_code text NOT NULL CHECK (btrim(original_lot_code)<>''),
 reason text CHECK (reason IS NULL OR length(reason)<=500),
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT pcp_rework_batches_v1_kind_suffix CHECK (left(suffix,2)=CASE kind WHEN 'assistencia' THEN 'AT' ELSE 'CP' END),
 CONSTRAINT pcp_rework_batches_v1_unique UNIQUE (sector_id,original_lot_code,suffix)
);
CREATE TABLE IF NOT EXISTS private.production_lot_flow_modes_v1 (
 batch_id uuid PRIMARY KEY REFERENCES public.promob_import_batches(id) ON DELETE CASCADE,
 mode text NOT NULL CHECK (mode IN ('obrigatorio','livre')),
 reason text CHECK (reason IS NULL OR length(reason)<=500),
 updated_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS private.production_auto_release_evidence_v1 (
 piece_id uuid NOT NULL REFERENCES public.production_pieces(id) ON DELETE CASCADE,
 step_code text NOT NULL,
 released_by_step text NOT NULL,
 batch_id uuid NOT NULL,
 released_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (piece_id,step_code)
);
ALTER TABLE private.pcp_rework_batches_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.production_lot_flow_modes_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.production_auto_release_evidence_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.pcp_rework_batches_v1,private.production_lot_flow_modes_v1,private.production_auto_release_evidence_v1
 FROM PUBLIC,anon,authenticated,service_role;

-- Só as peças de assistência/complemento entram no índice: a coleta comum paga uma busca vazia.
CREATE INDEX IF NOT EXISTS production_pieces_rework_code_v1
 ON public.production_pieces ((upper(regexp_replace(piece_uid,'-(AT|CP)[0-9]{1,3}$',''))))
 WHERE piece_uid ~ '-(AT|CP)[0-9]{1,3}$';
COMMIT;

-- As travas em production_pieces (chave e índice) acabam aqui; as funções entram em outra transação
-- para a coleta não esperar.
BEGIN;
SET LOCAL lock_timeout='8s';

-- Peça de assistência/complemento que responde por um código lido. Primeiro a que está em
-- produção; sem nenhuma aberta, a mais recente. NULL = segue a regra de sempre.
CREATE OR REPLACE FUNCTION private.pcp_rework_piece_for_scan_v1(p_code text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid; v_piece uuid;
BEGIN
 IF p_code IS NULL OR NOT EXISTS(SELECT 1 FROM public.production_pieces p
   WHERE p.piece_uid ~ '-(AT|CP)[0-9]{1,3}$'
    AND upper(regexp_replace(p.piece_uid,'-(AT|CP)[0-9]{1,3}$',''))=upper(btrim(p_code))) THEN RETURN NULL; END IF;
 v_sector:=private.ws_requested_sector();
 SELECT p.id INTO v_piece FROM public.production_pieces p
 JOIN private.pcp_rework_batches_v1 w ON w.batch_id=p.pcp_import_batch_id
 JOIN public.promob_import_batches b ON b.id=w.batch_id AND lower(btrim(b.status)) IN ('processed','imported','completed')
 WHERE p.piece_uid ~ '-(AT|CP)[0-9]{1,3}$'
  AND upper(regexp_replace(p.piece_uid,'-(AT|CP)[0-9]{1,3}$',''))=upper(btrim(p_code))
  AND (v_sector IS NULL OR w.sector_id=v_sector)
  AND coalesce(p.status,'')<>'cancelled'
 ORDER BY (coalesce(p.status,'') IN ('completed','replaced')),w.created_at DESC,p.id LIMIT 1;
 RETURN v_piece;
END $fn$;

CREATE OR REPLACE FUNCTION private.lot_flow_released_v1(p_batch_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_mode text;
BEGIN
 IF p_batch_id IS NULL THEN RETURN false; END IF;
 SELECT m.mode INTO v_mode FROM private.production_lot_flow_modes_v1 m WHERE m.batch_id=p_batch_id;
 IF v_mode IS NOT NULL THEN RETURN v_mode='livre'; END IF;
 RETURN EXISTS(SELECT 1 FROM private.pcp_rework_batches_v1 w WHERE w.batch_id=p_batch_id);
END $fn$;

CREATE OR REPLACE FUNCTION private.piece_step_auto_released_v1(p_piece_id uuid,p_step text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT EXISTS(SELECT 1 FROM private.production_auto_release_evidence_v1 e
  WHERE e.piece_id=p_piece_id AND lower(e.step_code)=lower(btrim(p_step)));
$fn$;

-- Etapas baixadas pela coleta da Embalagem. Vale enquanto existir a leitura aprovada da Embalagem:
-- estornou a leitura, a baixa automática cai junto.
CREATE OR REPLACE FUNCTION private.sync_auto_release_evidence_v1(p_piece_id uuid,p_batch_id uuid,p_route text[]) RETURNS text[]
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_free boolean:=private.lot_flow_released_v1(p_batch_id); v_index integer;
BEGIN
 IF NOT v_free AND NOT EXISTS(SELECT 1 FROM private.production_auto_release_evidence_v1 e WHERE e.piece_id=p_piece_id) THEN
  RETURN '{}'::text[];
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.production_stage_readings r WHERE r.piece_id=p_piece_id AND r.status='approved'
   AND public.normalize_route_step_code(r.step_name)='packaging') THEN
  DELETE FROM private.production_auto_release_evidence_v1 e WHERE e.piece_id=p_piece_id;
  RETURN '{}'::text[];
 END IF;
 IF v_free THEN
  SELECT max(ord)::integer INTO v_index FROM unnest(p_route) WITH ORDINALITY s(step,ord)
  WHERE public.normalize_route_step_code(step)='packaging';
  INSERT INTO private.production_auto_release_evidence_v1(piece_id,step_code,released_by_step,batch_id)
  SELECT DISTINCT p_piece_id,s.step,'packaging',p_batch_id FROM unnest(p_route) WITH ORDINALITY s(step,ord)
  WHERE s.ord<v_index
   AND NOT EXISTS(SELECT 1 FROM public.production_stage_readings r WHERE r.piece_id=p_piece_id AND r.status='approved'
     AND public.normalize_route_step_code(r.step_name)=s.step)
   AND NOT EXISTS(SELECT 1 FROM private.external_packaging_evidence e WHERE e.piece_id=p_piece_id
     AND e.step_code=public.normalize_route_step_code(s.step))
  ON CONFLICT DO NOTHING;
 END IF;
 RETURN coalesce((SELECT array_agg(e.step_code) FROM private.production_auto_release_evidence_v1 e WHERE e.piece_id=p_piece_id),'{}'::text[]);
END $fn$;

-- CSV de faltantes do Promob traz o lote, o pedido e o código originais. No lote de assistência ou
-- complemento eles passam a apontar para a ordem nova antes da conferência.
CREATE OR REPLACE FUNCTION private.pcp_rework_rewrite_csv_v1(p_batch_id uuid,p_mapping jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_suffix text; v_key text; v_index integer;
BEGIN
 SELECT '-'||w.suffix INTO v_suffix FROM private.pcp_rework_batches_v1 w WHERE w.batch_id=p_batch_id;
 IF v_suffix IS NULL THEN RETURN; END IF;
 FOREACH v_key IN ARRAY ARRAY['lot','order','identifier'] LOOP
  v_index:=coalesce((p_mapping->>v_key)::integer,-1);
  CONTINUE WHEN v_index<0;
  UPDATE pg_temp.external_packaging_csv c SET cells=jsonb_set(c.cells,ARRAY[v_index::text],to_jsonb(btrim(c.cells->>v_index)||v_suffix),false)
  WHERE c.row_number>1 AND nullif(btrim(c.cells->>v_index),'') IS NOT NULL AND right(btrim(c.cells->>v_index),length(v_suffix))<>v_suffix;
 END LOOP;
END $fn$;

CREATE OR REPLACE FUNCTION private.pcp_rework_authorize_v1() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid:=private.ws_requested_sector();
BEGIN
 IF auth.uid() IS NULL OR v_sector IS NULL OR NOT private.sector_can_read(v_sector)
  OR NOT coalesce(public.has_permission('manage_pcp') OR public.get_my_role() IN ('admin','manager'),false) THEN
  RAISE EXCEPTION 'Sem permissão para importar PCP neste setor.' USING ERRCODE='42501';
 END IF;
 RETURN v_sector;
END $fn$;

CREATE OR REPLACE FUNCTION public.prepare_pcp_rework_v1(p_kind text,p_lot text,p_orders text[],p_codes text[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid:=private.pcp_rework_authorize_v1(); v_lot text:=btrim(coalesce(p_lot,'')); v_suffix text; v_number integer:=0;
 v_prefix text:=CASE p_kind WHEN 'assistencia' THEN 'AT' WHEN 'complemento' THEN 'CP' END;
 v_orders text[]:=coalesce(p_orders,'{}'); v_codes text[]:=coalesce(p_codes,'{}'); v_result jsonb;
BEGIN
 IF v_prefix IS NULL OR v_lot='' OR length(v_lot)>80 OR cardinality(v_orders)>2000 OR cardinality(v_codes)>20000 THEN
  RAISE EXCEPTION 'Arquivo de assistência ou complemento inválido.' USING ERRCODE='22023';
 END IF;
 LOOP
  v_number:=v_number+1;
  IF v_number>999 THEN RAISE EXCEPTION 'Limite de carregamentos deste lote atingido.' USING ERRCODE='22023'; END IF;
  v_suffix:=v_prefix||v_number;
  EXIT WHEN NOT EXISTS(SELECT 1 FROM private.pcp_rework_batches_v1 w WHERE w.sector_id=v_sector AND w.original_lot_code=v_lot AND w.suffix=v_suffix)
   AND NOT EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.general_lot_code=v_lot||'-'||v_suffix)
   AND NOT EXISTS(SELECT 1 FROM public.production_lots l WHERE l.lot_code=ANY(SELECT btrim(o)||'-'||v_suffix FROM unnest(v_orders) o))
   AND NOT EXISTS(SELECT 1 FROM public.production_orders o WHERE o.order_code=ANY(SELECT btrim(x)||'-'||v_suffix FROM unnest(v_orders) x))
   AND NOT EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.piece_uid=ANY(SELECT upper(btrim(c))||'-'||v_suffix FROM unnest(v_codes) c));
 END LOOP;
 WITH codes AS MATERIALIZED (SELECT DISTINCT upper(btrim(c)) code FROM unnest(v_codes) c WHERE nullif(btrim(c),'') IS NOT NULL),
 originals AS MATERIALIZED (
  SELECT p.piece_uid,p.status,b.id batch_id,b.general_lot_code,b.production_closed_at IS NOT NULL closed
  FROM codes JOIN public.production_pieces p ON p.piece_uid=codes.code
  JOIN private.ws_ownership own ON own.relation_name='promob_import_batches' AND own.resource_id=p.pcp_import_batch_id::text AND own.sector_id=v_sector
  LEFT JOIN public.promob_import_batches b ON b.id=p.pcp_import_batch_id),
 opened AS (
  SELECT codes.code,b.general_lot_code lot FROM codes
  JOIN public.production_pieces p ON p.piece_uid ~ '-(AT|CP)[0-9]{1,3}$' AND upper(regexp_replace(p.piece_uid,'-(AT|CP)[0-9]{1,3}$',''))=codes.code
  JOIN private.pcp_rework_batches_v1 w ON w.batch_id=p.pcp_import_batch_id AND w.sector_id=v_sector
  JOIN public.promob_import_batches b ON b.id=w.batch_id
  WHERE coalesce(p.status,'') NOT IN ('completed','cancelled','replaced'))
 SELECT jsonb_build_object('suffix',v_suffix,'number',v_number,
  'known',(SELECT count(*) FROM originals),
  'in_production',(SELECT count(*) FROM originals WHERE NOT closed AND coalesce(status,'') NOT IN ('completed','cancelled','replaced')),
  'original_lots',coalesce((SELECT jsonb_agg(jsonb_build_object('lot',x.general_lot_code,'closed',x.closed,'pieces',x.pieces) ORDER BY x.pieces DESC)
    FROM (SELECT general_lot_code,bool_and(closed) closed,count(*) pieces FROM originals GROUP BY 1 ORDER BY 3 DESC LIMIT 10) x),'[]'::jsonb),
  'open',coalesce((SELECT jsonb_agg(jsonb_build_object('code',code,'lot',lot)) FROM opened),'[]'::jsonb)) INTO v_result;
 RETURN v_result;
END $fn$;

CREATE OR REPLACE FUNCTION public.register_pcp_rework_batch_v1(p_batch_id uuid,p_kind text,p_suffix text,p_original_lot text,p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid:=private.pcp_rework_authorize_v1(); v_batch record; v_saved private.pcp_rework_batches_v1; v_lot text:=btrim(coalesce(p_original_lot,''));
BEGIN
 SELECT b.id,b.general_lot_code,b.status,b.imported_by INTO v_batch FROM public.promob_import_batches b
 JOIN private.ws_ownership own ON own.relation_name='promob_import_batches' AND own.resource_id=b.id::text AND own.sector_id=v_sector
 WHERE b.id=p_batch_id FOR UPDATE OF b;
 IF v_batch.id IS NULL THEN RAISE EXCEPTION 'Importação não encontrada neste setor.' USING ERRCODE='42501'; END IF;
 IF coalesce(p_kind,'') NOT IN ('assistencia','complemento') OR coalesce(p_suffix,'') !~ '^(AT|CP)[1-9][0-9]{0,2}$'
  OR left(p_suffix,2)<>(CASE p_kind WHEN 'assistencia' THEN 'AT' ELSE 'CP' END)
  OR v_batch.general_lot_code IS DISTINCT FROM v_lot||'-'||p_suffix THEN
  RAISE EXCEPTION 'Identificação da assistência ou do complemento inválida.' USING ERRCODE='22023';
 END IF;
 SELECT * INTO v_saved FROM private.pcp_rework_batches_v1 w WHERE w.batch_id=p_batch_id;
 IF v_saved.batch_id IS NULL THEN
  IF v_batch.imported_by IS DISTINCT FROM auth.uid() AND public.get_my_role()<>'admin' THEN
   RAISE EXCEPTION 'Esta importação pertence a outra conta.' USING ERRCODE='42501';
  END IF;
  IF EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.pcp_import_batch_id=p_batch_id) THEN
   RAISE EXCEPTION 'Esta importação já tem peças gravadas como lote normal.' USING ERRCODE='22023';
  END IF;
  BEGIN
   INSERT INTO private.pcp_rework_batches_v1(batch_id,sector_id,kind,suffix,original_lot_code,reason,created_by)
   VALUES(p_batch_id,v_sector,p_kind,p_suffix,v_lot,left(nullif(btrim(p_reason),''),500),auth.uid()) RETURNING * INTO v_saved;
  EXCEPTION WHEN unique_violation THEN
   RAISE EXCEPTION 'Outro carregamento deste lote usou o número % agora há pouco. Selecione o arquivo novamente.',p_suffix USING ERRCODE='22023';
  END;
  INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,entity_label,metadata,success)
  VALUES(auth.uid(),'pcp.rework_registered','promob_import_batches',p_batch_id::text,v_batch.general_lot_code,
   jsonb_build_object('kind',p_kind,'original_lot',v_lot,'reason',v_saved.reason),true);
 ELSIF v_saved.kind<>p_kind OR v_saved.suffix<>p_suffix OR v_saved.original_lot_code<>v_lot THEN
  RAISE EXCEPTION 'Esta importação já foi registrada com outra identificação.' USING ERRCODE='22023';
 END IF;
 RETURN jsonb_build_object('batch_id',v_saved.batch_id,'kind',v_saved.kind,'suffix',v_saved.suffix,'original_lot',v_saved.original_lot_code);
END $fn$;

CREATE OR REPLACE FUNCTION private.lot_flow_authorize_v1() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid:=private.ws_requested_sector();
BEGIN
 IF auth.uid() IS NULL OR v_sector IS NULL OR NOT private.sector_can_read(v_sector)
  OR NOT coalesce(public.get_my_role() IN ('admin','manager'),false) THEN
  RAISE EXCEPTION 'Somente administradores e gerentes mudam a trava das etapas.' USING ERRCODE='42501';
 END IF;
 RETURN v_sector;
END $fn$;

CREATE OR REPLACE FUNCTION public.get_lot_flow_modes_v1(p_search text DEFAULT NULL,p_filter text DEFAULT 'all',p_limit integer DEFAULT 60) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid:=private.lot_flow_authorize_v1(); v_search text:=nullif(btrim(coalesce(p_search,'')),''); v_limit integer:=least(greatest(coalesce(p_limit,60),1),200); v_result jsonb;
BEGIN
 WITH lots AS MATERIALIZED (
  SELECT b.id,b.general_lot_code lot,b.file_name,b.imported_at,b.total_parts,b.completed_parts,b.progress_percent,b.production_closed_at IS NOT NULL closed,
   coalesce(w.kind,'normal') kind,w.original_lot_code,m.mode saved_mode,m.reason,m.updated_at,pr.name updated_by,
   CASE WHEN w.batch_id IS NULL THEN 'obrigatorio' ELSE 'livre' END default_mode
  FROM public.promob_import_batches b
  JOIN private.ws_ownership own ON own.relation_name='promob_import_batches' AND own.resource_id=b.id::text AND own.sector_id=v_sector
  LEFT JOIN private.pcp_rework_batches_v1 w ON w.batch_id=b.id
  LEFT JOIN private.production_lot_flow_modes_v1 m ON m.batch_id=b.id
  LEFT JOIN public.profiles pr ON pr.id=m.updated_by
  WHERE lower(btrim(b.status)) IN ('processed','imported','completed') AND nullif(btrim(b.general_lot_code),'') IS NOT NULL
 ), current_lots AS MATERIALIZED (SELECT l.*,coalesce(l.saved_mode,l.default_mode) mode FROM lots l
 ), visible AS (
  SELECT * FROM current_lots l
  WHERE (v_search IS NULL OR strpos(upper(l.lot),upper(v_search))>0)
   AND CASE coalesce(p_filter,'all') WHEN 'livre' THEN l.mode='livre' WHEN 'open' THEN NOT l.closed ELSE true END
  ORDER BY l.imported_at DESC NULLS LAST,l.id LIMIT v_limit)
 SELECT jsonb_build_object('total',(SELECT count(*) FROM current_lots),
  'released',(SELECT count(*) FROM current_lots WHERE mode='livre' AND NOT closed),
  'rework',(SELECT count(*) FROM current_lots WHERE kind<>'normal' AND NOT closed),
  'lots',coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id',v.id,'lot',v.lot,'file_name',v.file_name,'imported_at',v.imported_at,
    'pieces',v.total_parts,'completed',v.completed_parts,'progress',v.progress_percent,'closed',v.closed,'kind',v.kind,'original_lot',v.original_lot_code,
    'mode',v.mode,'default_mode',v.default_mode,'reason',v.reason,'updated_at',v.updated_at,'updated_by',v.updated_by)
    ORDER BY v.imported_at DESC NULLS LAST,v.id) FROM visible v),'[]'::jsonb)) INTO v_result;
 RETURN v_result;
END $fn$;

CREATE OR REPLACE FUNCTION public.set_lot_flow_mode_v1(p_batch_id uuid,p_mode text,p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE v_sector uuid:=private.lot_flow_authorize_v1(); v_lot text; v_before text; v_reason text:=left(nullif(btrim(p_reason),''),500);
BEGIN
 SELECT b.general_lot_code INTO v_lot FROM public.promob_import_batches b
 JOIN private.ws_ownership own ON own.relation_name='promob_import_batches' AND own.resource_id=b.id::text AND own.sector_id=v_sector
 WHERE b.id=p_batch_id;
 IF v_lot IS NULL THEN RAISE EXCEPTION 'Lote não encontrado neste setor.' USING ERRCODE='42501'; END IF;
 IF coalesce(p_mode,'') NOT IN ('obrigatorio','livre') THEN RAISE EXCEPTION 'Escolha se o lote segue a trava ou coleta sem ela.' USING ERRCODE='22023'; END IF;
 v_before:=CASE WHEN private.lot_flow_released_v1(p_batch_id) THEN 'livre' ELSE 'obrigatorio' END;
 IF p_mode='livre' AND v_before<>'livre' AND length(coalesce(v_reason,''))<5 THEN
  RAISE EXCEPTION 'Informe o motivo para coletar este lote sem a trava das etapas.' USING ERRCODE='22023';
 END IF;
 INSERT INTO private.production_lot_flow_modes_v1(batch_id,mode,reason,updated_by,updated_at)
 VALUES(p_batch_id,p_mode,v_reason,auth.uid(),now())
 ON CONFLICT (batch_id) DO UPDATE SET mode=EXCLUDED.mode,reason=EXCLUDED.reason,updated_by=EXCLUDED.updated_by,updated_at=EXCLUDED.updated_at;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,entity_label,old_value,new_value,metadata,success)
 VALUES(auth.uid(),'production.lot_flow_mode_changed','promob_import_batches',p_batch_id::text,v_lot,
  jsonb_build_object('mode',v_before),jsonb_build_object('mode',p_mode),jsonb_build_object('reason',v_reason),true);
 RETURN jsonb_build_object('batch_id',p_batch_id,'lot',v_lot,'mode',p_mode);
END $fn$;

REVOKE ALL ON FUNCTION private.pcp_rework_piece_for_scan_v1(text),private.lot_flow_released_v1(uuid),private.piece_step_auto_released_v1(uuid,text),
 private.sync_auto_release_evidence_v1(uuid,uuid,text[]),private.pcp_rework_rewrite_csv_v1(uuid,jsonb),private.pcp_rework_authorize_v1(),private.lot_flow_authorize_v1(),
 public.prepare_pcp_rework_v1(text,text,text[],text[]),public.register_pcp_rework_batch_v1(uuid,text,text,text,text),
 public.get_lot_flow_modes_v1(text,text,integer),public.set_lot_flow_mode_v1(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
-- validar_fluxo_da_peca roda com o papel de quem chama e precisa destas duas perguntas (sim/não).
GRANT EXECUTE ON FUNCTION private.lot_flow_released_v1(uuid),private.piece_step_auto_released_v1(uuid,text) TO anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.prepare_pcp_rework_v1(text,text,text[],text[]),public.register_pcp_rework_batch_v1(uuid,text,text,text,text),
 public.get_lot_flow_modes_v1(text,text,integer),public.set_lot_flow_mode_v1(uuid,text,text) TO authenticated;

-- Código lido: além dos 8 dígitos e das etiquetas geradas, aceita o código completo da peça de
-- assistência/complemento (ex.: 09950001-AT1), que aparece nas telas.
CREATE OR REPLACE FUNCTION public.normalize_collection_scan_code(p_value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='pg_catalog','public','pg_temp' AS $function$
  WITH normalized AS (
    SELECT
      upper(regexp_replace(p_value, '[[:space:][:cntrl:]]', '', 'g')) AS label,
      regexp_replace(p_value, '[^0-9]', '', 'g') AS digits
  )
  SELECT CASE
    WHEN label ~ '^(MARCENARIA|PCP-SEM-ETIQUETA)-' THEN
      CASE
        WHEN length(label) <= 64
         AND label ~ '^(MARCENARIA|PCP-SEM-ETIQUETA)(-[A-Z0-9]+){3,}$'
          THEN label
        ELSE NULL
      END
    WHEN label ~ '^[0-9]{8}-(AT|CP)[0-9]{1,3}$' THEN label
    -- "0609001-AT1" tem 7 dígitos: o 1 da ordem não pode completar o código de outra peça.
    WHEN label ~ '^[0-9]+-(AT|CP)[0-9]*$' THEN NULL
    WHEN digits ~ '^[0-9]{8}$' THEN digits
    ELSE NULL
  END
  FROM normalized;
$function$;

DO $patch$
DECLARE body text; anchor text; before_ready boolean; old_processor text; new_processor text; audit_hash text; changed integer;
BEGIN
 -- 1) Validação de fluxo: lote sem trava aprova com etapa anterior pendente.
 body:=pg_get_functiondef('public.validar_fluxo_da_peca(uuid,text)'::regprocedure);
 IF position('lot_flow_released_v1' IN body)=0 THEN
  IF md5(body)<>'0450bea58098aa1eed426560200bd7c0' THEN RAISE EXCEPTION 'STAGE_RELEASE_VALIDATOR_CHANGED'; END IF;
  anchor:='  IF array_length(v_pending_stages, 1) > 0 THEN'||E'\n';
  IF (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'STAGE_RELEASE_VALIDATOR_SHAPE'; END IF;
  body:=replace(body,anchor,anchor||$new$    IF private.lot_flow_released_v1(v_piece.pcp_import_batch_id) THEN
      RETURN jsonb_build_object(
        'success', true,
        'status', 'approved',
        'alert_level', 'blue',
        'flow_released', true,
        'released_stages', to_jsonb(v_pending_stages),
        'message', CASE WHEN public.normalize_route_step_code(p_target_stage) = 'packaging'
          THEN 'Lote sem trava de etapas: baixa automática em ' ELSE 'Lote sem trava de etapas: coleta liberada com pendência em ' END
          || (SELECT string_agg(coalesce(policy.stage_label, initcap(replace(stage.code, '_', ' '))), ', ' ORDER BY stage.ord)
              FROM unnest(v_pending_stages) WITH ORDINALITY stage(code, ord)
              LEFT JOIN public.production_stage_policies policy ON policy.stage_code = stage.code) || '.'
      );
    END IF;
$new$);
  anchor:='        ELSE ''ATENÇÃO — Peça já foi processada e aprovada nesta estação.'' END';
  IF (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'STAGE_RELEASE_VALIDATOR_SHAPE'; END IF;
  body:=replace(body,anchor,$new$        WHEN private.piece_step_auto_released_v1(v_piece.id,p_target_stage)
        THEN 'ATENÇÃO — Etapa já baixada automaticamente pela coleta da Embalagem.'
$new$||anchor);
  EXECUTE body;
 END IF;

 -- 2) Estado do roteiro: soma as etapas baixadas pela coleta da Embalagem.
 body:=pg_get_functiondef('public.enforce_piece_route_state()'::regprocedure);
 IF position('sync_auto_release_evidence_v1' IN body)=0 THEN
  IF md5(body)<>'9dce01638590c228f847d84fabf18782' THEN RAISE EXCEPTION 'STAGE_RELEASE_ROUTE_CHANGED'; END IF;
  body:=replace(body,'v_special_status boolean;'||E'\n','v_special_status boolean; v_released text[];'||E'\n');
  body:=replace(body,'  SELECT COALESCE(array_agg(route_step ORDER BY ord),''{}''::text[]) INTO v_completed','  v_released:=private.sync_auto_release_evidence_v1(NEW.id,NEW.pcp_import_batch_id,NEW.route_steps);
  SELECT COALESCE(array_agg(route_step ORDER BY ord),''{}''::text[]) INTO v_completed');
  body:=replace(body,'e.step_code=public.normalize_route_step_code(route_step));'||E'\n','e.step_code=public.normalize_route_step_code(route_step)) OR route_step=ANY(v_released);'||E'\n');
  IF (length(body)-length(replace(body,'v_released','')))/length('v_released')<>3 THEN RAISE EXCEPTION 'STAGE_RELEASE_ROUTE_SHAPE'; END IF;
  EXECUTE body;
 END IF;

 -- 3) Busca por identificador (reposição, volumes, expedição e coleta avulsa).
 body:=pg_get_functiondef('public.resolve_piece_by_identifier(text)'::regprocedure);
 IF position('pcp_rework_piece_for_scan_v1' IN body)=0 THEN
  IF md5(body)<>'f91387810fe1b4ccc191f25c4d00b4d0' THEN RAISE EXCEPTION 'STAGE_RELEASE_RESOLVER_CHANGED'; END IF;
  anchor:='  SELECT count(DISTINCT t.piece_id)'||E'\n';
  IF (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'STAGE_RELEASE_RESOLVER_SHAPE'; END IF;
  body:=replace(body,anchor,$new$  -- Assistência/complemento: a etiqueta repete o código original e aponta para a ordem nova.
  v_piece.id := private.pcp_rework_piece_for_scan_v1(v_normalized);
  IF v_piece.id IS NOT NULL THEN
    SELECT * INTO v_piece FROM sector_workspace.production_pieces WHERE id = v_piece.id;
    IF v_piece.id IS NOT NULL THEN RETURN v_piece; END IF;
  END IF;

$new$||anchor);
  EXECUTE body;
 END IF;

 -- 4) CSV de faltantes do Promob no lote de assistência/complemento.
 body:=pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure);
 IF position('pcp_rework_rewrite_csv_v1' IN body)=0 THEN
  IF md5(body)<>'c88ed5c50eeab46a79c215045bad22ab' THEN RAISE EXCEPTION 'STAGE_RELEASE_CSV_PLAN_CHANGED'; END IF;
  anchor:=' drop table if exists pg_temp.external_packaging_population;'||E'\n';
  IF (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'STAGE_RELEASE_CSV_PLAN_SHAPE'; END IF;
  body:=replace(body,anchor,' perform private.pcp_rework_rewrite_csv_v1(p_batch_id,p_mapping);'||E'\n'||anchor);
  EXECUTE body;
 END IF;

 -- 5) Decisão da coleta: a peça de assistência/complemento responde pelo código original. O selo da
 --    versão aprovada da coleta é atualizado junto e precisa continuar igual ao que estava.
 body:=pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure);
 IF position('pcp_rework_piece_for_scan_v1' IN body)=0 THEN
  old_processor:=md5(body);
  IF old_processor<>'6c9dd231cf9c763e119de95d6760050e' THEN RAISE EXCEPTION 'STAGE_RELEASE_PROCESSOR_CHANGED'; END IF;
  before_ready:=coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false);
  anchor:='  ) resolution ON true'||E'\n';
  IF (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'STAGE_RELEASE_PROCESSOR_SHAPE'; END IF;
  body:=replace(body,anchor,$new$  ) base_resolution ON true
  -- Assistência/complemento repete o código original na etiqueta: a ordem nova responde por ele.
  LEFT JOIN LATERAL (
    SELECT CASE WHEN rework.piece_id IS NULL THEN base_resolution.match_count ELSE 1 END AS match_count,
      coalesce(rework.piece_id, base_resolution.piece_id) AS piece_id
    FROM (SELECT private.pcp_rework_piece_for_scan_v1(receipt.tag_lida) AS piece_id OFFSET 0) rework
  ) resolution ON true
$new$);
  EXECUTE body;
  new_processor:=md5(pg_get_functiondef('private.process_collection_batch_v3(text,jsonb)'::regprocedure));

  body:=pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure);
  IF (length(body)-length(replace(body,old_processor,'')))/32<>1 THEN RAISE EXCEPTION 'STAGE_RELEASE_AUDIT_SHAPE'; END IF;
  audit_hash:=md5(body);
  EXECUTE replace(body,old_processor,new_processor);
  UPDATE private.collection_immediate_release_snapshot_v1
  SET expected_audit_function_hash=md5(pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure))
  WHERE singleton AND expected_audit_function_hash=audit_hash;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>1 OR coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) IS DISTINCT FROM before_ready THEN
   RAISE EXCEPTION 'STAGE_RELEASE_COLLECTION_AUDIT_FAILED';
  END IF;
 END IF;
END $patch$;
COMMIT;
