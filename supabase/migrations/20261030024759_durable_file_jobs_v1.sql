BEGIN;

-- This is a transactional work queue, not another production decision engine.
-- Bytes/staging/receipts are private and retained if the industrial batch is
-- deleted. Existing PCP commits and reconciliation decisions remain canonical.
CREATE TABLE private.file_job_settings_v1 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 external_enabled boolean NOT NULL DEFAULT false,
 pcp_enabled boolean NOT NULL DEFAULT false,
 consumer_enabled boolean NOT NULL DEFAULT false,
 max_global integer NOT NULL DEFAULT 2 CHECK(max_global BETWEEN 1 AND 8),
 max_per_class integer NOT NULL DEFAULT 1 CHECK(max_per_class BETWEEN 1 AND 4)
);
INSERT INTO private.file_job_settings_v1 DEFAULT VALUES;
CREATE TABLE private.file_jobs_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 accepted_sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 kind text NOT NULL CHECK(kind IN('pcp','external','external_preview')),
 batch_id uuid NOT NULL, resource_id uuid NOT NULL,
 sector_id uuid NOT NULL, created_by uuid NOT NULL,
 contract_version integer NOT NULL DEFAULT 1 CHECK(contract_version=1),
 state text NOT NULL CHECK(state IN('receiving','queued','validating','processing','waiting_pcp','completed','conflict','stopped','recoverable','failed')),
 phase text NOT NULL CHECK(phase IN('receive','preview','confirm','apply','commit','done')),
 file_hash text NOT NULL CHECK(file_hash ~ '^[a-f0-9]{64}$'),
 source_bytes bigint NOT NULL CHECK(source_bytes>0),
 original_path text, original_bytes bytea,
 parser_version text NOT NULL, mapping jsonb NOT NULL DEFAULT '{}',
 source_key text CHECK(source_key IS NULL OR source_key ~ '^[a-f0-9]{64}$'),
 total integer NOT NULL CHECK(total>=0), processed integer NOT NULL DEFAULT 0 CHECK(processed>=0),
 payload jsonb NOT NULL DEFAULT '{}',
 execution_token bigint NOT NULL DEFAULT 0, lease_until timestamptz,
 attempts integer NOT NULL DEFAULT 0, consecutive_failures integer NOT NULL DEFAULT 0,
 next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), accepted_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(), completed_at timestamptz,
 last_error_code text, last_error text,
 UNIQUE(sector_id,kind,resource_id,file_hash,parser_version),
 CHECK(processed<=total)
);
CREATE UNIQUE INDEX file_jobs_v1_active_resource ON private.file_jobs_v1(kind,resource_id)
 WHERE state IN('receiving','queued','validating','processing','waiting_pcp','recoverable');
CREATE UNIQUE INDEX file_jobs_v1_active_source ON private.file_jobs_v1(source_key)
 WHERE source_key IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable');
CREATE INDEX file_jobs_v1_ready ON private.file_jobs_v1(next_attempt_at,accepted_sequence)
 WHERE state IN('queued','validating','processing','waiting_pcp','recoverable');
CREATE INDEX file_jobs_v1_batch ON private.file_jobs_v1(sector_id,batch_id,accepted_sequence DESC);
CREATE TABLE private.file_job_parts_v1 (
 job_id uuid NOT NULL REFERENCES private.file_jobs_v1(id),
 kind text NOT NULL CHECK(kind IN('original','rows')),
 part_number integer NOT NULL CHECK(part_number>=0),
 bytes bytea, rows jsonb,
 part_hash text NOT NULL,
 PRIMARY KEY(job_id,kind,part_number),
 CHECK((kind='original' AND bytes IS NOT NULL AND rows IS NULL AND octet_length(bytes) BETWEEN 1 AND 262144)
  OR (kind='rows' AND bytes IS NULL AND jsonb_typeof(rows)='array' AND jsonb_array_length(rows) BETWEEN 1 AND 50))
);
CREATE TABLE private.file_job_context_v1 (
 txid bigint PRIMARY KEY,job_id uuid NOT NULL REFERENCES private.file_jobs_v1(id),execution_token bigint NOT NULL
);
CREATE TABLE private.file_job_function_journal_v1 (
 identity text PRIMARY KEY, definition text NOT NULL, before_hash text NOT NULL, after_hash text,
 metadata jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE private.file_job_contract_journal_v1 (
 name text PRIMARY KEY,before_snapshot jsonb NOT NULL,after_snapshot jsonb
);
ALTER TABLE private.file_job_settings_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.file_jobs_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.file_job_parts_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.file_job_context_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.file_job_function_journal_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.file_job_contract_journal_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.file_job_settings_v1,private.file_jobs_v1,private.file_job_parts_v1,
 private.file_job_context_v1,private.file_job_function_journal_v1,private.file_job_contract_journal_v1 FROM PUBLIC,anon,authenticated,service_role;

-- The baseline has three known stale body seals from earlier ownership
-- rollouts. Repair only those exact body-hash transitions with identical
-- ownership, ACLs and options, after journaling the complete historical
-- snapshot. The real validator proves every other object and privilege before
-- the principal bridge changes any function.
DO $collection_before$
DECLARE saved jsonb; expected jsonb; actual jsonb; revised jsonb; known record;
BEGIN
 IF to_regclass('private.collection_piece_status_scope_contract_v1') IS NULL
  OR to_regprocedure('private.collection_piece_status_contract_valid_v1()') IS NULL
  OR to_regprocedure('private.collection_piece_details_contract_valid_v1()') IS NULL THEN
  RAISE EXCEPTION 'FILE_JOB_COLLECTION_CONTRACT_REQUIRED'; END IF;
 SELECT to_jsonb(c) INTO saved FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 IF saved IS NULL OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'FILE_JOB_COLLECTION_BASELINE_DRIFT'; END IF;
 INSERT INTO private.file_job_contract_journal_v1 VALUES('collection_piece_status_scope_contract_v1',saved,NULL);
 IF NOT private.collection_piece_status_contract_valid_v1() THEN
  SELECT value INTO expected FROM jsonb_array_elements(saved->'contract'->'functions') WHERE value->>'signature'='private.ws_candidate_sectors(text,jsonb)';
  SELECT jsonb_build_object('signature','private.ws_candidate_sectors(text,jsonb)','body_md5',md5(pg_get_functiondef(p.oid)),
   'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile)
  INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure('private.ws_candidate_sectors(text,jsonb)');
  IF expected IS DISTINCT FROM actual THEN
   IF expected->>'body_md5' IS DISTINCT FROM '053700c980ce36b0e1cc6036df331acc'
    OR actual->>'body_md5' IS DISTINCT FROM '5a973d9df5347207882078da045028d0'
    OR expected-'body_md5' IS DISTINCT FROM actual-'body_md5' THEN
    RAISE EXCEPTION 'FILE_JOB_COLLECTION_BASELINE_FUNCTION_DRIFT'; END IF;
   SELECT jsonb_agg(CASE WHEN entry->>'signature'='private.ws_candidate_sectors(text,jsonb)' THEN actual ELSE entry END ORDER BY ord)
   INTO revised FROM jsonb_array_elements(saved->'contract'->'functions') WITH ORDINALITY rows(entry,ord);
   UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',revised) WHERE singleton;
  END IF;
  FOR known IN SELECT * FROM (VALUES
   ('private.ws_authorized_ownership_v2','23cdd7e8ac3e9c39ff938e3f2f63da5e','24afd3e8c462486e3238c284a36619f8'),
   ('sector_workspace.production_pieces','fb8ce77657bef3e48a6830de13dd8361','e29aaeeb0a630596f2319dc432746f7b')) transitions(name,before_hash,after_hash) LOOP
   SELECT value INTO expected FROM jsonb_array_elements(saved->'contract'->'views') WHERE value->>'name'=known.name;
   SELECT jsonb_build_object('name',known.name,'body_md5',md5(pg_get_viewdef(c.oid,true)),
    'owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'options',c.reloptions)
   INTO actual FROM pg_class c WHERE c.oid=to_regclass(known.name);
   IF expected IS DISTINCT FROM actual THEN
    IF expected->>'body_md5' IS DISTINCT FROM known.before_hash OR actual->>'body_md5' IS DISTINCT FROM known.after_hash
     OR expected-'body_md5' IS DISTINCT FROM actual-'body_md5' THEN
     RAISE EXCEPTION 'FILE_JOB_COLLECTION_BASELINE_VIEW_DRIFT: %',known.name; END IF;
    SELECT jsonb_agg(CASE WHEN entry->>'name'=known.name THEN actual ELSE entry END ORDER BY ord)
    INTO revised FROM private.collection_piece_status_scope_contract_v1 CROSS JOIN LATERAL jsonb_array_elements(contract->'views') WITH ORDINALITY rows(entry,ord) WHERE singleton;
    UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{views}',revised) WHERE singleton;
   END IF;
  END LOOP;
 END IF;
 IF NOT private.collection_piece_status_contract_valid_v1() OR NOT private.collection_piece_details_contract_valid_v1() THEN
  RAISE EXCEPTION 'FILE_JOB_COLLECTION_BASELINE_DRIFT'; END IF;
END $collection_before$;

CREATE FUNCTION private.file_job_context_trusted_v1() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT count(*)=6 AND coalesce(bool_and(c.oid IS NOT NULL AND pg_get_userbyid(c.relowner)='postgres' AND c.relrowsecurity AND NOT c.relforcerowsecurity
  AND NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid)
  AND NOT (has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))),false)
 FROM (VALUES('private.file_jobs_v1'),('private.file_job_parts_v1'),('private.file_job_context_v1'),
  ('private.file_job_settings_v1'),('private.file_job_function_journal_v1'),('private.file_job_contract_journal_v1')) names(name)
 LEFT JOIN pg_class c ON c.oid=to_regclass(names.name)
$fn$;

-- No user-supplied actor or JWT is accepted. Only the private consumer can
-- establish this context; the principal and sector are derived from its locked
-- job. Normal browser requests continue to resolve exactly auth.uid().
CREATE FUNCTION private.file_job_actor_v1() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT coalesce((SELECT j.created_by FROM private.file_job_context_v1 c
 JOIN private.file_jobs_v1 j ON j.id=c.job_id AND j.execution_token=c.execution_token
 WHERE c.txid=txid_current() AND j.lease_until>clock_timestamp()
 AND j.state IN('validating','processing') AND private.file_job_context_trusted_v1()),auth.uid())
$fn$;
CREATE FUNCTION private.file_job_sector_v1() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT j.sector_id FROM private.file_job_context_v1 c JOIN private.file_jobs_v1 j
 ON j.id=c.job_id AND j.execution_token=c.execution_token
 WHERE c.txid=txid_current() AND j.lease_until>clock_timestamp()
 AND j.state IN('validating','processing') AND private.file_job_context_trusted_v1()
$fn$;
CREATE FUNCTION private.file_job_authorize_v1(p_batch uuid,p_kind text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid:=private.ws_requested_sector(); actor public.profiles; batch public.promob_import_batches;
BEGIN
 SELECT * INTO actor FROM public.profiles WHERE id=private.file_job_actor_v1() AND active IS TRUE;
 IF actor.id IS NULL OR selected IS NULL OR NOT private.sector_can_read(selected) THEN
  RAISE EXCEPTION 'Sem autorização atual para o setor do trabalho.' USING errcode='42501'; END IF;
 SELECT * INTO batch FROM public.promob_import_batches WHERE id=p_batch;
 IF NOT FOUND OR batch.status='cancelled' OR NOT private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(batch)) THEN
  RAISE EXCEPTION 'O lote foi excluído, cancelado ou não pertence ao setor.' USING errcode='42501'; END IF;
 IF p_kind='external_preview' THEN
  IF NOT public.can_view_order_consultation() OR NOT private.external_packaging_can_manage() THEN
   RAISE EXCEPTION 'Sem autorização para preparar o relatório oficial.' USING errcode='42501'; END IF;
 ELSIF p_kind='external' THEN PERFORM private.external_packaging_authorize(p_batch,true);
 ELSIF p_kind='pcp' THEN
  IF NOT coalesce(actor.role IN('admin','manager','supervisor') OR (actor.permissions->>'manage_pcp')::boolean,false) THEN
   RAISE EXCEPTION 'Sem autorização atual para confirmar PCP.' USING errcode='42501'; END IF;
 ELSE RAISE EXCEPTION 'Classe de trabalho inválida.' USING errcode='22023'; END IF;
 RETURN selected;
END $fn$;
CREATE FUNCTION private.file_job_receipt_v1(p_job uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('job_id',j.id,'kind',j.kind,'batch_id',j.batch_id,'resource_id',j.resource_id,'sector_id',j.sector_id,
 'file_name',coalesce(j.payload->>'file_name',(SELECT b.file_name FROM public.promob_import_batches b WHERE b.id=j.batch_id),'Arquivo recebido'),
 'lot_code',coalesce((SELECT b.general_lot_code FROM public.promob_import_batches b WHERE b.id=j.batch_id),j.payload->>'lot_code'),
 'contract_version',j.contract_version,'durable',j.accepted_at IS NOT NULL,'state',j.state,'phase',j.phase,
 'processed',j.processed,'total',j.total,'accepted_sequence',j.accepted_sequence::text,'execution_token',j.execution_token::text,
 'attempts',j.attempts,'retrying',j.consecutive_failures>0,'next_attempt_at',j.next_attempt_at,
 'created_at',j.created_at,'accepted_at',j.accepted_at,'updated_at',j.updated_at,'completed_at',j.completed_at,
 'error_code',j.last_error_code,'error',j.last_error,'images_durable',false)
 FROM private.file_jobs_v1 j WHERE j.id=p_job
$fn$;
CREATE FUNCTION private.file_job_require_owner_v1(p_resource uuid,p_kind text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE job private.file_jobs_v1;
BEGIN
 SELECT * INTO job FROM private.file_jobs_v1 WHERE kind=p_kind
 AND (p_kind='pcp' AND resource_id=p_resource OR p_kind='external'
  AND batch_id=(SELECT batch_id FROM private.external_packaging_imports WHERE id=p_resource))
 AND (state IN('receiving','queued','validating','processing','waiting_pcp','recoverable','failed','conflict')
  OR state='stopped' AND last_error_code='42501')
 ORDER BY CASE WHEN state IN('receiving','queued','validating','processing','waiting_pcp','recoverable') THEN 0 ELSE 1 END,accepted_sequence DESC LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 IF NOT private.file_job_context_trusted_v1() THEN
  RAISE EXCEPTION 'O contrato privado do executor mudou. Trabalho preservado para revisão.' USING errcode='55000'; END IF;
 IF NOT EXISTS(SELECT 1 FROM private.file_job_context_v1 c WHERE c.txid=txid_current()
  AND c.job_id=job.id AND c.execution_token=job.execution_token AND job.lease_until>clock_timestamp()
  AND job.state IN('validating','processing')) THEN
  RAISE EXCEPTION 'Este trabalho pertence ao executor durável. Consulte o recibo; nenhum bloco foi reenviado.' USING errcode='55000'; END IF;
END $fn$;

CREATE FUNCTION public.file_processing_capabilities_v1() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE settings private.file_job_settings_v1;
BEGIN
 IF auth.uid() IS NULL OR private.ws_requested_sector() IS NULL OR NOT private.sector_can_read(private.ws_requested_sector()) THEN
  RAISE EXCEPTION 'Sem autorização para consultar o processamento.' USING errcode='42501'; END IF;
 SELECT * INTO settings FROM private.file_job_settings_v1 WHERE singleton;
 RETURN jsonb_build_object('contract_version',1,'external',settings.external_enabled AND settings.consumer_enabled,
  'pcp',settings.pcp_enabled AND settings.consumer_enabled,'original_part_bytes',262144,'rows_per_part',50);
END $fn$;
CREATE FUNCTION public.queue_external_packaging_v1(p_import_id uuid,p_confirmation text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='500ms' AS $fn$
DECLARE imported private.external_packaging_imports; selected uuid; job uuid; code text; v_source_key text;
BEGIN
 SELECT * INTO imported FROM private.external_packaging_imports WHERE id=p_import_id AND source_kind='official_csv';
 IF NOT FOUND THEN RAISE EXCEPTION 'Prévia oficial não localizada.' USING errcode='22023'; END IF;
 selected:=private.file_job_authorize_v1(imported.batch_id,'external');
 SELECT general_lot_code INTO code FROM public.promob_import_batches WHERE id=imported.batch_id FOR SHARE;
 IF imported.created_by IS DISTINCT FROM auth.uid() OR p_confirmation IS DISTINCT FROM code THEN
  RAISE EXCEPTION 'Confirme a sua prévia com o número completo do lote.' USING errcode='42501'; END IF;
 SELECT id INTO job FROM private.file_jobs_v1 WHERE kind='external' AND resource_id=imported.id;
 IF job IS NOT NULL THEN RETURN private.file_job_receipt_v1(job); END IF;
 IF NOT EXISTS(SELECT 1 FROM private.file_job_settings_v1 WHERE singleton AND external_enabled AND consumer_enabled) THEN
  RAISE EXCEPTION 'O executor durável está desabilitado.' USING errcode='55000'; END IF;
 IF imported.state<>'preview' OR (imported.summary->>'can_apply')::boolean IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Revise uma prévia válida antes de confirmar.' USING errcode='40001'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('file-job/external/'||imported.batch_id::text,0)) THEN
  RAISE EXCEPTION 'Outra confirmação está sendo recebida para este lote.' USING errcode='55P03'; END IF;
 v_source_key:=encode(sha256(convert_to(jsonb_build_array(selected,'external',imported.batch_id,imported.file_hash,
  imported.mapping,'external_packaging_v1',imported.fingerprint)::text,'UTF8')),'hex');
 SELECT j.id INTO job FROM private.file_jobs_v1 j WHERE j.source_key=v_source_key AND j.state IN('queued','validating','processing','waiting_pcp','recoverable','completed');
 IF job IS NOT NULL THEN
  INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
  VALUES(auth.uid(),'external_packaging.duplicate_confirmation','promob_import_batches',imported.batch_id::text,
   jsonb_build_object('job_id',job,'preview_id',imported.id,'file_hash',imported.file_hash),true);
  RETURN private.file_job_receipt_v1(job);
 END IF;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE kind='external' AND batch_id=imported.batch_id
  AND state IN('queued','validating','processing','waiting_pcp','recoverable')) THEN
  RAISE EXCEPTION 'Já há um relatório confirmado para este lote. Revise a sequência antes de substituir.' USING errcode='40001'; END IF;
 PERFORM private.external_packaging_validate_request_age_v1(imported.id);
 INSERT INTO private.file_jobs_v1(kind,batch_id,resource_id,sector_id,created_by,state,phase,file_hash,source_bytes,
 parser_version,mapping,source_key,total,payload,accepted_at)
 VALUES('external',imported.batch_id,imported.id,selected,auth.uid(),'queued','confirm',imported.file_hash,
 octet_length(imported.file_bytes),'external_packaging_v1',imported.mapping,v_source_key,(imported.summary->>'total')::integer,
 jsonb_build_object('confirmation',p_confirmation,'preview_fingerprint',imported.fingerprint),clock_timestamp()) RETURNING id INTO job;
 RETURN private.file_job_receipt_v1(job);
END $fn$;

CREATE FUNCTION public.queue_external_packaging_preview_v1(p_batch_id uuid,p_file_name text,p_file_base64 text,p_mapping jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='500ms' AS $fn$
DECLARE selected uuid; bytes bytea; hash text; job uuid;
BEGIN
 selected:=private.file_job_authorize_v1(p_batch_id,'external_preview');
 IF NOT EXISTS(SELECT 1 FROM private.file_job_settings_v1 WHERE singleton AND external_enabled AND consumer_enabled) THEN
  RAISE EXCEPTION 'O executor durável está desabilitado.' USING errcode='55000'; END IF;
 IF p_file_name IS NULL OR length(p_file_name) NOT BETWEEN 1 AND 240 OR p_file_base64 IS NULL OR length(p_file_base64)>2796204 THEN
  RAISE EXCEPTION 'Selecione um CSV não vazio de até 2 MB.' USING errcode='22023'; END IF;
 bytes:=decode(p_file_base64,'base64');
 IF octet_length(bytes) NOT BETWEEN 1 AND 2097152 OR jsonb_typeof(p_mapping) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'Arquivo ou mapeamento inválido.' USING errcode='22023'; END IF;
 hash:=encode(sha256(bytes),'hex');
 PERFORM 1 FROM public.promob_import_batches WHERE id=p_batch_id FOR SHARE;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('file-job/preview/'||p_batch_id::text,0)) THEN
  RAISE EXCEPTION 'Outra transferência está sendo recebida para este lote.' USING errcode='55P03'; END IF;
 SELECT id INTO job FROM private.file_jobs_v1 WHERE kind='external_preview' AND batch_id=p_batch_id
 AND sector_id=selected AND created_by=auth.uid() AND file_hash=hash AND mapping=p_mapping
 AND state NOT IN('failed','stopped','conflict') ORDER BY accepted_sequence DESC LIMIT 1;
 IF job IS NOT NULL THEN RETURN private.file_job_receipt_v1(job); END IF;
 INSERT INTO private.file_jobs_v1(kind,batch_id,resource_id,sector_id,created_by,state,phase,file_hash,source_bytes,
 original_bytes,parser_version,mapping,total,payload,accepted_at)
 VALUES('external_preview',p_batch_id,gen_random_uuid(),selected,auth.uid(),'queued','preview',hash,octet_length(bytes),
 bytes,'external_packaging_preview_v1',p_mapping,0,jsonb_build_object('file_name',p_file_name),clock_timestamp()) RETURNING id INTO job;
 RETURN private.file_job_receipt_v1(job);
END $fn$;

CREATE FUNCTION public.begin_pcp_file_job_v1(p_batch_id uuid,p_file_hash text,p_file_bytes bigint,p_rows integer,p_metadata jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='500ms' AS $fn$
DECLARE selected uuid; batch public.promob_import_batches; job uuid;
BEGIN
 selected:=private.file_job_authorize_v1(p_batch_id,'pcp');
 SELECT * INTO batch FROM public.promob_import_batches WHERE id=p_batch_id FOR UPDATE;
 IF batch.imported_by IS DISTINCT FROM auth.uid() OR batch.status NOT IN('pending','processing')
 OR p_rows<=0 OR p_file_bytes<=0 OR p_file_hash !~ '^[a-f0-9]{64}$'
 OR batch.file_size IS DISTINCT FROM p_file_bytes OR nullif(batch.raw_xml_storage_path,'') IS NULL THEN
  RAISE EXCEPTION 'Arquivo, conta ou lote inválido para transferência durável.' USING errcode='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.pcp_import_rows WHERE batch_id=p_batch_id) THEN
  RAISE EXCEPTION 'Drene a importação iniciada pelo navegador antes de migrar o executor.' USING errcode='55000'; END IF;
 SELECT id INTO job FROM private.file_jobs_v1 WHERE kind='pcp' AND resource_id=p_batch_id
 AND file_hash=p_file_hash AND parser_version='pcp_promob_semicolon_v2';
 IF job IS NOT NULL THEN RETURN private.file_job_receipt_v1(job); END IF;
 IF NOT EXISTS(SELECT 1 FROM private.file_job_settings_v1 WHERE singleton AND pcp_enabled AND consumer_enabled) THEN
  RAISE EXCEPTION 'O executor durável está desabilitado.' USING errcode='55000'; END IF;
 INSERT INTO private.file_jobs_v1(kind,batch_id,resource_id,sector_id,created_by,state,phase,file_hash,source_bytes,
 original_path,parser_version,mapping,total,payload)
 VALUES('pcp',p_batch_id,p_batch_id,selected,auth.uid(),'receiving','receive',p_file_hash,p_file_bytes,
 batch.raw_xml_storage_path,'pcp_promob_semicolon_v2',jsonb_build_object('mapping_version',2),p_rows,
 jsonb_build_object('order_code',p_metadata->>'order_code','lot_code',p_metadata->>'lot_code',
 'customer',p_metadata->>'customer','project_name',p_metadata->>'project_name')) RETURNING id INTO job;
 RETURN private.file_job_receipt_v1(job);
END $fn$;
CREATE FUNCTION public.stage_pcp_file_job_part_v1(p_job_id uuid,p_kind text,p_part integer,p_base64 text DEFAULT NULL,p_rows jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE job private.file_jobs_v1; bytes bytea; hash text; old_hash text;
BEGIN
 SELECT * INTO job FROM private.file_jobs_v1 WHERE id=p_job_id AND kind='pcp' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Transferência não localizada.' USING errcode='22023'; END IF;
 PERFORM private.file_job_authorize_v1(job.batch_id,'pcp');
 IF job.created_by IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Transferência pertence a outra conta.' USING errcode='42501'; END IF;
 IF p_part IS NULL OR p_part<0 OR p_kind NOT IN('original','rows') THEN RAISE EXCEPTION 'Bloco inválido.' USING errcode='22023'; END IF;
 IF p_kind='original' THEN
  IF p_base64 IS NULL OR length(p_base64)>349528 OR p_rows IS NOT NULL THEN RAISE EXCEPTION 'Bloco original inválido.' USING errcode='22023'; END IF;
  bytes:=decode(p_base64,'base64');
  IF octet_length(bytes) NOT BETWEEN 1 AND 262144 OR p_part*262144::bigint+octet_length(bytes)>job.source_bytes THEN
   RAISE EXCEPTION 'Tamanho do bloco original inválido.' USING errcode='22023'; END IF;
  hash:=encode(sha256(bytes),'hex');
 ELSE
  IF p_base64 IS NOT NULL OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 50
  OR p_part*50::bigint+jsonb_array_length(p_rows)>job.total THEN RAISE EXCEPTION 'Bloco de composição inválido.' USING errcode='22023'; END IF;
  hash:=encode(sha256(convert_to(p_rows::text,'UTF8')),'hex');
 END IF;
 SELECT part_hash INTO old_hash FROM private.file_job_parts_v1 WHERE job_id=job.id AND kind=p_kind AND part_number=p_part;
 IF old_hash IS NOT NULL THEN
  IF old_hash<>hash THEN RAISE EXCEPTION 'O bloco reenviado diverge do arquivo salvo.' USING errcode='40001'; END IF;
  RETURN private.file_job_receipt_v1(job.id);
 END IF;
 IF job.state<>'receiving' THEN RAISE EXCEPTION 'A transferência já foi selada; seus bytes são imutáveis.' USING errcode='55000'; END IF;
 INSERT INTO private.file_job_parts_v1(job_id,kind,part_number,bytes,rows,part_hash) VALUES(job.id,p_kind,p_part,bytes,p_rows,hash);
 UPDATE private.file_jobs_v1 SET updated_at=clock_timestamp() WHERE id=job.id;
 RETURN private.file_job_receipt_v1(job.id);
END $fn$;

CREATE FUNCTION public.list_pcp_file_jobs_v1(p_batch_id uuid DEFAULT NULL,p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid:=private.ws_requested_sector(); job record; receipts jsonb:='[]';
BEGIN
 IF auth.uid() IS NULL OR selected IS NULL OR NOT private.sector_can_read(selected) THEN
  RAISE EXCEPTION 'Sem autorização para consultar trabalhos deste setor.' USING errcode='42501'; END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Página de trabalhos inválida.' USING errcode='22023'; END IF;
 IF p_batch_id IS NOT NULL THEN PERFORM private.file_job_authorize_v1(p_batch_id,'pcp'); END IF;
 FOR job IN SELECT id,batch_id FROM private.file_jobs_v1 WHERE kind='pcp' AND sector_id=selected
  AND (created_by=auth.uid() AND p_batch_id IS NULL OR batch_id=p_batch_id)
  ORDER BY accepted_sequence DESC LIMIT p_limit LOOP
  BEGIN
   PERFORM private.file_job_authorize_v1(job.batch_id,'pcp');
   receipts:=receipts||jsonb_build_array(private.file_job_receipt_v1(job.id));
  EXCEPTION WHEN insufficient_privilege THEN CONTINUE;
  END;
 END LOOP;
 RETURN jsonb_build_object('contract_version',1,'jobs',receipts);
END $fn$;
CREATE FUNCTION public.accept_pcp_file_job_v1(p_job_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE job private.file_jobs_v1; bytes bytea; rows_count bigint; chunks bigint; max_part integer;
BEGIN
 SELECT * INTO job FROM private.file_jobs_v1 WHERE id=p_job_id AND kind='pcp' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Transferência não localizada.' USING errcode='22023'; END IF;
 PERFORM private.file_job_authorize_v1(job.batch_id,'pcp');
 IF job.created_by IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Transferência pertence a outra conta.' USING errcode='42501'; END IF;
 IF job.accepted_at IS NOT NULL THEN RETURN private.file_job_receipt_v1(job.id); END IF;
 IF job.state<>'receiving' THEN RAISE EXCEPTION 'Transferência interrompida.' USING errcode='55000'; END IF;
 SELECT string_agg(p.bytes,''::bytea ORDER BY p.part_number),count(*),max(p.part_number) INTO bytes,chunks,max_part
 FROM private.file_job_parts_v1 p WHERE p.job_id=job.id AND p.kind='original';
 IF chunks IS DISTINCT FROM ceil(job.source_bytes/262144.0)::bigint OR max_part IS DISTINCT FROM (chunks-1)::integer
 OR octet_length(bytes) IS DISTINCT FROM job.source_bytes OR encode(sha256(bytes),'hex') IS DISTINCT FROM job.file_hash THEN
  RAISE EXCEPTION 'Transferência incompleta ou hash do original divergente. Reselecione o mesmo arquivo.' USING errcode='22023'; END IF;
 SELECT sum(jsonb_array_length(rows)),count(*),max(part_number) INTO rows_count,chunks,max_part
 FROM private.file_job_parts_v1 WHERE job_id=job.id AND kind='rows';
 IF rows_count IS DISTINCT FROM job.total::bigint OR chunks IS DISTINCT FROM ceil(job.total/50.0)::bigint
 OR max_part IS DISTINCT FROM (chunks-1)::integer
 OR EXISTS(SELECT 1 FROM private.file_job_parts_v1 p WHERE p.job_id=job.id AND p.kind='rows'
  AND p.part_number<max_part AND jsonb_array_length(p.rows)<>50) THEN
  RAISE EXCEPTION 'Transferência da composição incompleta. Nenhum trabalho foi aceito.' USING errcode='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.pcp_import_rows WHERE batch_id=job.batch_id) THEN
  RAISE EXCEPTION 'Outro executor iniciou esta composição; revise o lote.' USING errcode='40001'; END IF;
 UPDATE private.file_jobs_v1 SET original_bytes=bytes,state='queued',phase='commit',accepted_at=clock_timestamp(),updated_at=clock_timestamp()
 WHERE id=job.id;
 RETURN private.file_job_receipt_v1(job.id);
END $fn$;
CREATE FUNCTION public.get_file_job_v1(p_job_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE job record;
BEGIN
 SELECT id,batch_id,kind,sector_id INTO job FROM private.file_jobs_v1 WHERE id=p_job_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Trabalho não localizado.' USING errcode='42501'; END IF;
 PERFORM private.file_job_authorize_v1(job.batch_id,job.kind);
 IF private.ws_requested_sector() IS DISTINCT FROM job.sector_id THEN RAISE EXCEPTION 'Trabalho de outro setor.' USING errcode='42501'; END IF;
 RETURN private.file_job_receipt_v1(job.id);
END $fn$;

CREATE FUNCTION public.stop_file_job_v1(p_job_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='500ms' AS $fn$
DECLARE job private.file_jobs_v1;
BEGIN
 SELECT * INTO job FROM private.file_jobs_v1 WHERE id=p_job_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Trabalho não localizado.' USING errcode='42501'; END IF;
 PERFORM private.file_job_authorize_v1(job.batch_id,job.kind);
 PERFORM 1 FROM public.promob_import_batches WHERE id=job.batch_id FOR UPDATE;
 SELECT * INTO job FROM private.file_jobs_v1 WHERE id=p_job_id FOR UPDATE;
 IF job.state='completed' OR job.state='stopped' AND job.last_error_code='USER_STOPPED' THEN RETURN private.file_job_receipt_v1(job.id); END IF;
 IF job.kind='external' AND EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE id=job.resource_id AND state='applying') THEN
  PERFORM private.external_packaging_stop(job.resource_id); END IF;
 UPDATE private.file_jobs_v1 SET state='stopped',execution_token=execution_token+1,lease_until=NULL,updated_at=clock_timestamp(),
 last_error_code='USER_STOPPED',last_error='Restante interrompido pelo responsável. Efeitos confirmados preservados.' WHERE id=job.id;
 RETURN private.file_job_receipt_v1(job.id);
END $fn$;

CREATE FUNCTION public.resume_file_job_v1(p_job_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='500ms' AS $fn$
DECLARE job private.file_jobs_v1;
BEGIN
 SELECT * INTO job FROM private.file_jobs_v1 WHERE id=p_job_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Trabalho não localizado.' USING errcode='42501'; END IF;
 PERFORM private.file_job_authorize_v1(job.batch_id,job.kind);
 IF job.created_by IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'A retomada exige o responsável original, com autorização atual.' USING errcode='42501'; END IF;
 PERFORM 1 FROM public.promob_import_batches WHERE id=job.batch_id FOR UPDATE;
 SELECT * INTO job FROM private.file_jobs_v1 WHERE id=p_job_id FOR UPDATE;
 IF job.state IN('queued','validating','processing','waiting_pcp','recoverable','completed') THEN RETURN private.file_job_receipt_v1(job.id); END IF;
 IF NOT (job.state='failed' AND job.last_error_code IN('55P03','40P01','57014') OR job.state='stopped' AND job.last_error_code='42501')
 OR NOT EXISTS(SELECT 1 FROM private.file_job_settings_v1 WHERE singleton AND consumer_enabled) THEN
  RAISE EXCEPTION 'Este trabalho exige revisão ou uma nova prévia. Não será retomado automaticamente.' USING errcode='40001'; END IF;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE id<>job.id AND kind=job.kind AND batch_id=job.batch_id
  AND state IN('receiving','queued','validating','processing','waiting_pcp','recoverable')) THEN
  RAISE EXCEPTION 'Outro trabalho assumiu este recurso. Revise a sequência.' USING errcode='40001'; END IF;
 IF job.kind='pcp' AND (SELECT count(*) FROM public.pcp_import_rows WHERE batch_id=job.batch_id)<>job.processed THEN
  RAISE EXCEPTION 'Outro executor alterou o progresso PCP. Reconcilie os recibos antes de retomar.' USING errcode='40001'; END IF;
 IF job.kind='external' AND (SELECT state FROM private.external_packaging_imports WHERE id=job.resource_id)
  IS DISTINCT FROM (CASE WHEN job.phase='confirm' THEN 'preview' ELSE 'applying' END) THEN
  RAISE EXCEPTION 'A conciliação foi alterada após a interrupção; gere nova prévia.' USING errcode='40001'; END IF;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
 VALUES(auth.uid(),'file_job.explicit_resume','promob_import_batches',job.batch_id::text,
  jsonb_build_object('job_id',job.id,'previous_state',job.state,'previous_error_code',job.last_error_code,'processed',job.processed,'execution_token',job.execution_token),true);
 UPDATE private.file_jobs_v1 SET state='queued',execution_token=execution_token+1,lease_until=NULL,consecutive_failures=0,
  next_attempt_at=clock_timestamp(),last_error_code=NULL,last_error=NULL,updated_at=clock_timestamp() WHERE id=job.id;
 RETURN private.file_job_receipt_v1(job.id);
END $fn$;

-- One transaction performs one existing canonical checkpoint. A lost consumer
-- transaction rolls back claim and effects together; committed receipts survive
-- browser closure. SKIP LOCKED and class/global advisory slots bound execution.
CREATE FUNCTION private.process_file_job_v1() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='500ms' SET statement_timeout='25s' AS $fn$
DECLARE settings private.file_job_settings_v1; job private.file_jobs_v1; candidate private.file_jobs_v1;
 slot integer; global_slot boolean:=false; class_slot boolean:=false; result jsonb; rows jsonb; err_code text; err_message text;
BEGIN
 SELECT * INTO settings FROM private.file_job_settings_v1 WHERE singleton;
 IF NOT settings.consumer_enabled THEN RETURN jsonb_build_object('state','disabled'); END IF;
 FOR slot IN 0..settings.max_global-1 LOOP
  IF pg_try_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)) THEN global_slot:=true; EXIT; END IF;
 END LOOP;
 IF NOT global_slot THEN RETURN jsonb_build_object('state','busy'); END IF;
 FOR candidate IN SELECT * FROM private.file_jobs_v1
  WHERE state IN('queued','waiting_pcp','recoverable','validating','processing') AND next_attempt_at<=clock_timestamp()
   AND (lease_until IS NULL OR lease_until<clock_timestamp())
  ORDER BY next_attempt_at,accepted_sequence LIMIT 20 FOR UPDATE SKIP LOCKED LOOP
  class_slot:=false;
  FOR slot IN 0..settings.max_per_class-1 LOOP
   IF pg_try_advisory_xact_lock(hashtextextended('file-job/class/'||CASE WHEN candidate.kind='external_preview' THEN 'external' ELSE candidate.kind END||'/'||slot,0)) THEN class_slot:=true; EXIT; END IF;
  END LOOP;
  IF class_slot THEN job:=candidate; EXIT; END IF;
 END LOOP;
 IF job.id IS NULL THEN RETURN jsonb_build_object('state','idle'); END IF;
 UPDATE private.file_jobs_v1 SET execution_token=execution_token+1,lease_until=clock_timestamp()+interval '60 seconds',
 state=CASE WHEN phase IN('confirm','preview') THEN 'validating' ELSE 'processing' END,attempts=attempts+1,updated_at=clock_timestamp()
 WHERE id=job.id RETURNING * INTO job;
 BEGIN
  INSERT INTO private.file_job_context_v1 VALUES(txid_current(),job.id,job.execution_token);
  PERFORM private.file_job_authorize_v1(job.batch_id,job.kind);
  PERFORM 1 FROM public.promob_import_batches WHERE id=job.batch_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lote excluído.' USING errcode='42501'; END IF;
  IF job.kind='external_preview' THEN
   IF NOT EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=job.batch_id AND lower(btrim(status)) IN('completed','processed','imported'))
    OR EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE batch_id=job.batch_id AND state='applying') THEN
    DELETE FROM private.file_job_context_v1 WHERE txid=txid_current();
    UPDATE private.file_jobs_v1 SET state=CASE WHEN EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=job.batch_id AND lower(btrim(status)) IN('completed','processed','imported')) THEN 'queued' ELSE 'waiting_pcp' END,
     lease_until=NULL,next_attempt_at=clock_timestamp()+interval '3 seconds',updated_at=clock_timestamp() WHERE id=job.id;
    RETURN private.file_job_receipt_v1(job.id);
   END IF;
   -- Preparation invokes the existing planner and writes only its existing
   -- preview/decisions. It never confirms, completes pieces or requests stock.
   result:=private.external_packaging_preview(job.batch_id,job.payload->>'file_name',encode(job.original_bytes,'base64'),job.mapping);
   UPDATE private.file_jobs_v1 SET resource_id=(result->>'id')::uuid,
    state='completed',phase='done',completed_at=clock_timestamp() WHERE id=job.id;
  ELSIF job.kind='external' THEN
   IF job.phase='confirm' THEN
    IF (SELECT fingerprint FROM private.external_packaging_imports WHERE id=job.resource_id)
      IS DISTINCT FROM job.payload->>'preview_fingerprint' THEN RAISE EXCEPTION 'A prévia mudou após a confirmação.' USING errcode='40001'; END IF;
    result:=private.external_packaging_confirm(job.resource_id,job.payload->>'confirmation');
    UPDATE private.file_jobs_v1 SET phase='apply' WHERE id=job.id;
   ELSE result:=private.external_packaging_apply(job.resource_id); END IF;
   UPDATE private.file_jobs_v1 SET processed=(result->>'processed')::integer,
    state=CASE WHEN result->>'state'='completed' THEN 'completed' WHEN result->>'state'='stopped' THEN 'stopped' ELSE 'queued' END,
    phase=CASE WHEN result->>'state'='completed' THEN 'done' ELSE phase END,
    completed_at=CASE WHEN result->>'state'='completed' THEN clock_timestamp() ELSE NULL END WHERE id=job.id;
  ELSE
   IF NOT EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id=job.batch_id
    AND b.imported_by=job.created_by AND b.raw_xml_storage_path=job.original_path AND b.file_size=job.source_bytes
    AND b.status IN('pending','processing','parsed')) THEN
    RAISE EXCEPTION 'A origem ou o estado PCP mudou após a selagem. Revise os recibos antes de continuar.' USING errcode='40001'; END IF;
   SELECT p.rows INTO rows FROM private.file_job_parts_v1 p WHERE p.job_id=job.id AND p.kind='rows' AND p.part_number=job.processed/50;
   IF rows IS NULL THEN RAISE EXCEPTION 'Checkpoint sem composição persistida.' USING errcode='22023'; END IF;
   result:=public.commit_pcp_import(job.batch_id,job.payload->>'order_code',job.payload->>'lot_code',job.payload->>'customer',
    job.payload->>'project_name',job.parser_version,2,rows,job.processed+jsonb_array_length(rows)=job.total);
   IF result->>'success' IS DISTINCT FROM 'true' OR (result->>'batch_id')::uuid IS DISTINCT FROM job.batch_id
    OR (result->>'rows_imported')::integer<job.processed+jsonb_array_length(rows)
    OR (result->>'finalized')::boolean IS DISTINCT FROM (job.processed+jsonb_array_length(rows)=job.total) THEN
    RAISE EXCEPTION 'O motor PCP não confirmou o checkpoint.' USING errcode='40001'; END IF;
   UPDATE private.file_jobs_v1 SET processed=processed+jsonb_array_length(rows),
    state=CASE WHEN processed+jsonb_array_length(rows)=total THEN 'completed' ELSE 'queued' END,
    phase=CASE WHEN processed+jsonb_array_length(rows)=total THEN 'done' ELSE 'commit' END,
    completed_at=CASE WHEN processed+jsonb_array_length(rows)=total THEN clock_timestamp() ELSE NULL END WHERE id=job.id;
  END IF;
  -- Checking the token is mandatory even if a future consumer separates claim
  -- and execution into independent connections.
  IF NOT EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE id=job.id AND execution_token=job.execution_token AND lease_until>clock_timestamp()) THEN
   RAISE EXCEPTION 'Executor perdeu a posse do trabalho.' USING errcode='55000'; END IF;
  DELETE FROM private.file_job_context_v1 WHERE txid=txid_current();
  UPDATE private.file_jobs_v1 SET lease_until=NULL,consecutive_failures=0,last_error_code=NULL,last_error=NULL,
   next_attempt_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=job.id AND execution_token=job.execution_token;
 EXCEPTION WHEN query_canceled OR OTHERS THEN
  GET STACKED DIAGNOSTICS err_code=RETURNED_SQLSTATE,err_message=MESSAGE_TEXT;
  -- The subtransaction rolls back business effects and the private context.
  -- Only bounded transient failures are retried; domain conflicts are explicit.
  UPDATE private.file_jobs_v1 SET state=CASE WHEN err_code='40001' THEN 'conflict' WHEN err_code='42501' THEN 'stopped'
   WHEN err_code IN('55P03','40P01','57014') AND consecutive_failures<4 AND created_at>clock_timestamp()-interval '24 hours' THEN 'recoverable' ELSE 'failed' END,
   consecutive_failures=consecutive_failures+1,lease_until=NULL,last_error_code=err_code,
   last_error=CASE WHEN err_code='40001' THEN 'A composição, a prévia ou o estado industrial mudou. Revise antes de continuar.'
    WHEN err_code='42501' THEN 'A autorização atual ou o lote deixou de permitir este trabalho. Efeitos confirmados preservados.'
    WHEN err_code IN('55P03','40P01','57014') THEN 'O checkpoint não foi confirmado. Tentativa recuperável preservada.'
    ELSE 'O trabalho exige revisão técnica. Consulte o código do erro e os recibos preservados.' END,
   next_attempt_at=clock_timestamp()+make_interval(secs=>least(60,power(2,consecutive_failures+1)::integer))*(0.5+random()),
   updated_at=clock_timestamp() WHERE id=job.id AND execution_token=job.execution_token;
 END;
 RETURN private.file_job_receipt_v1(job.id);
END $fn$;

CREATE FUNCTION private.external_packaging_status_summary_v2(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT i.summary||jsonb_build_object('id',i.id,'file_name',i.file_name,'file_hash',i.file_hash,'state',i.state,
 'created_at',i.created_at,'created_by',i.created_by,'confirmed_at',i.confirmed_at,'completed_at',i.completed_at,'is_active',i.is_active,
 'processed',coalesce(j.processed,CASE WHEN i.state='completed' THEN (i.summary->>'total')::integer ELSE (i.summary->>'progress_checkpoint')::integer END,0),
 'execution',private.file_job_receipt_v1(j.id))
 FROM private.external_packaging_official_imports i LEFT JOIN private.file_jobs_v1 j ON j.kind='external' AND j.resource_id=i.id WHERE i.id=p_id
$fn$;

CREATE FUNCTION private.pending_pcp_file_metadata_allowed_v1(p_batch_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT coalesce(auth.uid() IS NOT NULL AND private.ws_requested_sector() IS NOT NULL
 AND public.can_view_order_consultation() AND private.external_packaging_can_manage()
 AND EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE)
 AND EXISTS(SELECT 1 FROM private.file_jobs_v1 j
  JOIN public.promob_import_batches b ON b.id=j.batch_id AND b.imported_by=j.created_by AND b.raw_xml_storage_path=j.original_path
  JOIN public.profiles author ON author.id=j.created_by AND author.active IS TRUE
  JOIN private.ws_ownership ownership ON ownership.relation_name='promob_import_batches' AND ownership.resource_id::text=b.id::text AND ownership.sector_id=j.sector_id
  WHERE j.batch_id=p_batch_id AND j.kind='pcp' AND j.state IN('receiving','queued','processing','recoverable')
   AND j.sector_id=private.ws_requested_sector() AND private.sector_can_read(j.sector_id)
   AND coalesce(author.role IN('admin','manager','supervisor') OR (author.permissions->>'manage_pcp')::boolean,false)
   AND (author.role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles grant_row WHERE grant_row.profile_id=author.id AND grant_row.sector_id=j.sector_id))
   AND b.status IN('pending','processing','parsed')
   AND NOT EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.pcp_import_batch_id=b.id)),false)
$fn$;
REVOKE ALL ON FUNCTION private.pending_pcp_file_metadata_allowed_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.external_packaging_status_v2(p_batch_id uuid, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare selected uuid; latest_id uuid; active_id uuid; can_mutate boolean; code text; data jsonb;
begin
 IF private.pending_pcp_file_metadata_allowed_v1(p_batch_id) THEN
  selected:=private.file_job_authorize_v1(p_batch_id,'external_preview');
  IF p_offset IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'Aguarde a composição PCP para consultar as peças.' USING errcode='42501'; END IF;
  SELECT general_lot_code INTO code FROM public.promob_import_batches WHERE id=p_batch_id;
  RETURN jsonb_build_object('sector_id',selected,'batch_id',p_batch_id,'lot_code',code,'can_mutate',true,
   'metadata_only',true,'waiting_pcp',true,'durable_processing',(SELECT external_enabled AND consumer_enabled FROM private.file_job_settings_v1 WHERE singleton),
   'active',null,'latest',null,'history','[]'::jsonb,'rows','[]'::jsonb,'has_more',false,
   'preparation',(SELECT private.file_job_receipt_v1(j.id) FROM private.file_jobs_v1 j WHERE j.kind='external_preview' AND j.batch_id=p_batch_id
    AND j.sector_id=selected AND j.created_by=auth.uid() AND j.state IN('queued','validating','waiting_pcp','recoverable') ORDER BY accepted_sequence DESC LIMIT 1));
 END IF;
 selected:=private.external_packaging_authorize(p_batch_id,false);
 if p_offset is null or p_offset<0 or p_offset>20000 then raise exception 'Página inválida.';end if;
 select general_lot_code into code from public.promob_import_batches where id=p_batch_id;
 select private.external_packaging_can_manage() into can_mutate from public.profiles where id=auth.uid();
 select id into active_id from private.external_packaging_official_imports where batch_id=p_batch_id and is_active;
 select id into latest_id from private.external_packaging_official_imports where batch_id=p_batch_id and (state<>'preview' or created_by=auth.uid()) order by (state='applying') desc,created_at desc,id desc limit 1;
 -- View-only profiles see the accepted file. Mutation users also see their current preview/run.
 if not coalesce(can_mutate,false) then latest_id:=active_id;end if;
 select coalesce(jsonb_agg(row),'[]') into data from (
  select d.piece_id,coalesce(p.traceability_code,d.identifier) traceability_code,d.identifier source_identifier,d.source_machining,d.source_description,d.source_customer,d.source_quantity,d.source_unit,d.match_method,d.match_context,coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number,d.match_context->>'source_order') order_number,p.piece_name,d.source_row,
   d.replacement_order_id,r.replacement_code,coalesce(d.result,d.action) result,d.reason
  from private.external_packaging_decisions d left join public.production_pieces p on p.id=d.piece_id
  left join public.production_lots l on l.id=p.lot_id
  left join public.production_orders o on o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
  left join public.replacement_orders r on r.id=d.replacement_order_id
  where d.import_id=latest_id and d.source_row is not null order by d.source_row,d.id limit 100 offset p_offset
 ) row;
 return jsonb_build_object('sector_id',selected,'batch_id',p_batch_id,'lot_code',code,'can_mutate',coalesce(can_mutate,false),
  'durable_processing',(SELECT external_enabled AND consumer_enabled FROM private.file_job_settings_v1 WHERE singleton),
  'preparation',(SELECT private.file_job_receipt_v1(j.id) FROM private.file_jobs_v1 j WHERE j.kind='external_preview' AND j.batch_id=p_batch_id AND j.created_by=auth.uid() AND j.state IN('queued','validating','waiting_pcp','recoverable') ORDER BY accepted_sequence DESC LIMIT 1),
  'active',private.external_packaging_status_summary_v2(active_id),'latest',private.external_packaging_status_summary_v2(latest_id),
  'history',(select coalesce(jsonb_agg(private.external_packaging_status_summary_v2(id) order by created_at desc),'[]') from (select id,created_at from private.external_packaging_official_imports where batch_id=p_batch_id and state in('completed','stopped') order by created_at desc limit 20) h),
  'rows',data,'has_more',(select exists(select 1 from private.external_packaging_decisions where import_id=latest_id and source_row is not null offset p_offset+100 limit 1)));
end $function$

;
CREATE FUNCTION public.get_external_packaging_status_v2(p_batch_id uuid,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT private.external_packaging_status_v2(p_batch_id,p_offset)
$fn$;
REVOKE ALL ON FUNCTION private.external_packaging_status_summary_v2(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION private.external_packaging_status_v2(uuid,integer),public.get_external_packaging_status_v2(uuid,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.external_packaging_status_v2(uuid,integer),public.get_external_packaging_status_v2(uuid,integer) TO authenticated;

CREATE FUNCTION private.configure_file_job_executor_v1(p_external boolean,p_pcp boolean,p_consumer boolean,p_global integer DEFAULT 2,p_per_class integer DEFAULT 1) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE slot integer; scheduled bigint;
BEGIN
 IF p_external IS NULL OR p_pcp IS NULL OR p_consumer IS NULL OR p_global NOT BETWEEN 1 AND 8 OR p_per_class NOT BETWEEN 1 AND 4 THEN
  RAISE EXCEPTION 'Configuração de concorrência inválida.' USING errcode='22023'; END IF;
 IF p_consumer AND NOT EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN
  RAISE EXCEPTION 'O executor requer pg_cron instalado e validado.' USING errcode='55000'; END IF;
 IF EXISTS(SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN
  FOR slot IN 0..7 LOOP
   FOR scheduled IN EXECUTE 'SELECT jobid FROM cron.job WHERE jobname=$1' USING 'leoflow-file-jobs-v1-'||slot LOOP
    EXECUTE 'SELECT cron.unschedule($1)' USING scheduled;
   END LOOP;
  END LOOP;
  IF p_consumer THEN
   FOR slot IN 0..p_global-1 LOOP
    -- The timeout is set before SELECT starts, so PostgreSQL arms its request
    -- timer. A function SET alone is not a substitute for that outer budget.
    EXECUTE 'SELECT cron.schedule($1,$2,$3)' USING 'leoflow-file-jobs-v1-'||slot,'1 second',
     'SET statement_timeout=''25s''; SELECT private.process_file_job_v1();';
   END LOOP;
  END IF;
 END IF;
 UPDATE private.file_job_settings_v1 SET external_enabled=p_external,pcp_enabled=p_pcp,consumer_enabled=p_consumer,
  max_global=p_global,max_per_class=p_per_class WHERE singleton;
END $fn$;
REVOKE ALL ON FUNCTION private.configure_file_job_executor_v1(boolean,boolean,boolean,integer,integer) FROM PUBLIC,anon,authenticated,service_role;

-- Explicit grants, including sequence privileges, are deliberately absent for
-- private queue data. Only guarded APIs are callable by authenticated clients.
DO $acl$ DECLARE f record; BEGIN
 FOR f IN SELECT oid::regprocedure identity FROM pg_proc WHERE pronamespace='private'::regnamespace
  AND (proname LIKE 'file_job_%v1' OR proname='process_file_job_v1') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f.identity);
 END LOOP;
 FOR f IN SELECT oid::regprocedure identity FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN(
  'file_processing_capabilities_v1','queue_external_packaging_v1','queue_external_packaging_preview_v1','begin_pcp_file_job_v1','stage_pcp_file_job_part_v1',
  'accept_pcp_file_job_v1','get_file_job_v1','stop_file_job_v1','resume_file_job_v1','list_pcp_file_jobs_v1') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,service_role',f.identity);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f.identity);
 END LOOP;
END $acl$;

DO $summary$
DECLARE source text; after_source text;
BEGIN
 source:=pg_get_functiondef('private.external_packaging_summary(uuid)'::regprocedure);
 IF md5(source)<>'6a837e421c0ee65cc3cee3d520e1191e' THEN RAISE EXCEPTION 'FILE_JOB_SUMMARY_SOURCE_DRIFT'; END IF;
 INSERT INTO private.file_job_function_journal_v1 VALUES('private.external_packaging_summary(uuid)',source,md5(source),NULL);
 after_source:=replace(source,'select i.summary||jsonb_build_object',
  'select i.summary||coalesce((select jsonb_build_object(''execution'',private.file_job_receipt_v1(j.id)) from private.file_jobs_v1 j where j.kind=''external'' and j.resource_id=i.id),''{}''::jsonb)||jsonb_build_object');
 IF after_source=source THEN RAISE EXCEPTION 'FILE_JOB_SUMMARY_PATCH_NOOP'; END IF;
 EXECUTE after_source;
 UPDATE private.file_job_function_journal_v1 SET after_hash=md5(pg_get_functiondef('private.external_packaging_summary(uuid)'::regprocedure)) WHERE identity='private.external_packaging_summary(uuid)';
END $summary$;

-- The compatible full-data endpoint also exposes an in-flight preparation
-- receipt, so a reload can rediscover an accepted upload before its preview
-- exists. No extra key is added when there is no preparation to observe.
DO $preparation_status$
DECLARE source text; after_source text;
BEGIN
 source:=pg_get_functiondef('private.external_packaging_get(uuid,integer)'::regprocedure);
 IF md5(source)<>'6f1931f93da33d8b6cf866246a586846' THEN RAISE EXCEPTION 'FILE_JOB_GET_SOURCE_DRIFT'; END IF;
 INSERT INTO private.file_job_function_journal_v1 VALUES('private.external_packaging_get(uuid,integer)',source,md5(source),NULL);
 after_source:=replace(source,' return jsonb_build_object(''sector_id'',selected',
  ' return coalesce((select jsonb_build_object(''preparation'',private.file_job_receipt_v1(j.id)) from private.file_jobs_v1 j where j.kind=''external_preview'' and j.batch_id=p_batch_id and j.sector_id=selected and j.created_by=auth.uid() and j.state in(''queued'',''validating'',''waiting_pcp'',''recoverable'') order by j.accepted_sequence desc limit 1),''{}''::jsonb)||jsonb_build_object(''sector_id'',selected');
 IF after_source=source THEN RAISE EXCEPTION 'FILE_JOB_GET_PATCH_NOOP'; END IF;
 EXECUTE after_source;
 UPDATE private.file_job_function_journal_v1 SET after_hash=md5(pg_get_functiondef('private.external_packaging_get(uuid,integer)'::regprocedure)) WHERE identity='private.external_packaging_get(uuid,integer)';
END $preparation_status$;

-- Bridge exactly the audited principal dependencies; never alter auth.uid().
DO $bridge$
DECLARE expected jsonb; source text; target_identity text; replacement text;
BEGIN
 FOR expected IN SELECT value FROM jsonb_array_elements('[{"identity":"private.external_packaging_preview(uuid,text,text,jsonb)","hash":"7d819c0d48cdf2a61c81f199423f1c00"},{"identity":"private.external_packaging_apply(uuid)","hash":"980bb71157fd5d5951ac3e381a329b91"},{"identity":"private.external_packaging_authorize(uuid,boolean)","hash":"1465e036b086c8e395f5e782771d5b78"},{"identity":"private.external_packaging_can_manage()","hash":"f52e7a30823557de750e6502aa6f4713"},{"identity":"private.external_packaging_confirm(uuid,text)","hash":"c3b4fad952775a10734ccdd186394c28"},{"identity":"private.has_external_packaging_evidence_v1(uuid,text)","hash":"5239b98382e505b11ee7d91d616d7799"},{"identity":"private.sector_can_read(uuid)","hash":"baddc672517c00eacdc9c56a76ba7582"},{"identity":"private.ws_guard_write()","hash":"d6aa69421e6923596647bf7c29e407cf"},{"identity":"private.ws_requested_sector()","hash":"f536a58c3268f186082c00e9173f7930"},{"identity":"public.audit_table_changes()","hash":"c491c43458b7b41f11f1c900c3abe4a0"},{"identity":"public.can_view_order_consultation()","hash":"81747225a5165a66104b9216bb07a6b5"},{"identity":"public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)","hash":"c4827e064003b8308936db2221349085"},{"identity":"public.current_profile_readable_lot_ids()","hash":"302558b0dc8d922ed9c382d4ab87f389"},{"identity":"public.enforce_replacement_approval_permission()","hash":"1ccf8bd7086cdf2ffeaa5044ee579210"},{"identity":"public.get_my_role()","hash":"1b25e848326a4c591eece843552a64d7"},{"identity":"public.has_permission(text)","hash":"4d0dd342c2349e2b12456c96869c0acc"},{"identity":"public.request_piece_replacement_impl(jsonb)","hash":"0565efc1cc6f3b2555e6e32dd3db6585"},{"identity":"public.sync_pcp_batch_progress_from_piece()","hash":"8f158b5fd51ebf37aac763b932ce3405"}]'::jsonb) LOOP
  target_identity:=expected->>'identity';
  source:=pg_get_functiondef(to_regprocedure(target_identity));
  IF source IS NULL OR md5(source) IS DISTINCT FROM expected->>'hash' OR (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=to_regprocedure(target_identity))<>'postgres' THEN
   RAISE EXCEPTION 'FILE_JOB_AUTH_SOURCE_DRIFT: %',target_identity; END IF;
  INSERT INTO private.file_job_function_journal_v1(identity,definition,before_hash) VALUES(target_identity,source,md5(source));
  replacement:=replace(source,'auth.uid()','private.file_job_actor_v1()');
  IF target_identity='private.ws_requested_sector()' THEN
   replacement:=replace(replacement,E'BEGIN\n',E'BEGIN\nIF private.file_job_sector_v1() IS NOT NULL THEN RETURN private.file_job_sector_v1(); END IF;\n');
   replacement:=replace(replacement,'baddc672517c00eacdc9c56a76ba7582',md5(pg_get_functiondef('private.sector_can_read(uuid)'::regprocedure)));
  ELSIF target_identity='private.external_packaging_confirm(uuid,text)' THEN
   replacement:=replace(replacement,E'begin\n',E'begin\n perform private.file_job_require_owner_v1(p_import_id,\'external\');\n');
  ELSIF target_identity='private.external_packaging_apply(uuid)' THEN
   replacement:=replace(replacement,E'begin\n',E'begin\n perform private.file_job_require_owner_v1(p_import_id,\'external\');\n');
   replacement:=replace(replacement,'declare chunk_started','declare file_job_source_preparation jsonb; chunk_started');
   replacement:=replace(replacement,' perform private.external_packaging_validate_request_age_v1(i.id);',$preparation$
 perform private.external_packaging_validate_request_age_v1(i.id);
 if to_regprocedure('private.prepare_consultation_source_features_v2(uuid,integer)') is not null then
  execute 'select private.prepare_consultation_source_features_v2($1,$2)' into file_job_source_preparation using i.id,250;
  if coalesce((file_job_source_preparation->>'ready')::boolean,false) is not true then
   if jsonb_typeof(file_job_source_preparation->'prepared') is distinct from 'number'
    or jsonb_typeof(file_job_source_preparation->'remaining') is distinct from 'number'
    or (file_job_source_preparation->>'prepared')::numeric not between 0 and 20000
    or (file_job_source_preparation->>'remaining')::numeric not between 1 and 20000
    or (file_job_source_preparation->>'prepared')::numeric<>trunc((file_job_source_preparation->>'prepared')::numeric)
    or (file_job_source_preparation->>'remaining')::numeric<>trunc((file_job_source_preparation->>'remaining')::numeric)
    or (file_job_source_preparation->>'prepared')::integer<=coalesce((i.summary->>'projection_prepared')::integer,-1)
    or (file_job_source_preparation->>'remaining')::integer>=coalesce((i.summary->>'projection_remaining')::integer,20001) then
    raise exception 'A preparação das consultas não confirmou avanço verificável.' using errcode='40001'; end if;
   update private.external_packaging_imports set summary=summary||jsonb_build_object(
    'projection_prepared',(file_job_source_preparation->>'prepared')::integer,
    'projection_remaining',(file_job_source_preparation->>'remaining')::integer) where id=i.id;
   return private.external_packaging_summary(i.id)||jsonb_build_object('preparing_projection',true,
    'projection_prepared',(file_job_source_preparation->>'prepared')::integer,
    'projection_remaining',(file_job_source_preparation->>'remaining')::integer);
  end if;
  update private.external_packaging_imports set summary=summary-array['preparing_projection','projection_prepared','projection_remaining']::text[] where id=i.id;
 end if;$preparation$);
  ELSIF target_identity='public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)' THEN
   replacement:=replace(replacement,E'BEGIN\n',E'BEGIN\n  PERFORM private.file_job_require_owner_v1(p_batch_id,\'pcp\');\n');
  END IF;
  IF replacement=source THEN RAISE EXCEPTION 'FILE_JOB_AUTH_PATCH_NOOP: %',target_identity; END IF;
  EXECUTE replacement;
  UPDATE private.file_job_function_journal_v1 SET after_hash=md5(pg_get_functiondef(to_regprocedure(target_identity))) WHERE file_job_function_journal_v1.identity=expected->>'identity';
 END LOOP;
END $bridge$;
GRANT EXECUTE ON FUNCTION private.file_job_actor_v1() TO authenticated;

UPDATE private.file_job_function_journal_v1 journal SET metadata=(
 SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,
 'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof)
 FROM pg_proc p WHERE p.oid=to_regprocedure(journal.identity));

-- Preserve the point-read optimization's real sealed dependency graph. Only
-- audited body hashes change; its envelope, views, policies and table authority
-- stay byte-for-byte equal. New principal helpers become sealed dependencies.
DO $collection_after$
DECLARE saved jsonb; revised jsonb:='[]'; entry jsonb; actual jsonb;
 fn private.file_job_function_journal_v1; signature text;
BEGIN
 SELECT contract INTO saved FROM private.collection_piece_status_scope_contract_v1 WHERE singleton FOR UPDATE;
 FOR entry IN SELECT value FROM jsonb_array_elements(saved->'functions') LOOP
  signature:=entry->>'signature';
  SELECT * INTO fn FROM private.file_job_function_journal_v1 WHERE identity=signature;
  IF FOUND THEN
   SELECT jsonb_build_object('signature',signature,'body_md5',md5(pg_get_functiondef(p.oid)),
    'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile)
   INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure(signature);
   IF actual->>'body_md5' IS DISTINCT FROM fn.after_hash
    OR jsonb_set(actual,'{body_md5}',to_jsonb(fn.before_hash)) IS DISTINCT FROM entry THEN
    RAISE EXCEPTION 'FILE_JOB_COLLECTION_DEPENDENCY_DRIFT: %',signature; END IF;
   revised:=revised||jsonb_build_array(jsonb_set(entry,'{body_md5}',to_jsonb(fn.after_hash)));
  ELSE revised:=revised||jsonb_build_array(entry); END IF;
 END LOOP;
 FOREACH signature IN ARRAY ARRAY['private.file_job_actor_v1()','private.file_job_sector_v1()',
  'private.file_job_context_trusted_v1()','private.file_job_require_owner_v1(uuid,text)'] LOOP
  SELECT jsonb_build_object('signature',signature,'body_md5',md5(pg_get_functiondef(p.oid)),
   'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile)
  INTO actual FROM pg_proc p WHERE p.oid=to_regprocedure(signature);
  IF actual IS NULL OR actual->>'owner'<>'postgres' THEN RAISE EXCEPTION 'FILE_JOB_COLLECTION_PRINCIPAL_DRIFT'; END IF;
  revised:=revised||jsonb_build_array(actual);
 END LOOP;
 SELECT jsonb_agg(value ORDER BY value->>'signature') INTO revised FROM jsonb_array_elements(revised);
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',revised) WHERE singleton;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
  OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'FILE_JOB_COLLECTION_POSTFLIGHT_FAILED'; END IF;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=(SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton)
 WHERE name='collection_piece_status_scope_contract_v1';
END $collection_after$;


-- Scheduler and feature flags are activated together only after the release
-- gates, database regressions and staging capacity run. No job is accepted by
-- default; installing this migration cannot silently move an existing runner.
COMMIT;
