-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261102004559 / nome leoflow_file_consultation_release_afc4065. Registro histórico: NÃO reaplicar.

BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='55s';
DO $identity$ BEGIN IF current_user<>'postgres' OR current_database()<>'postgres' OR to_regclass('private.file_jobs_v1') IS NOT NULL OR to_regclass('private.consultation_paging_config_v2') IS NOT NULL THEN RAISE EXCEPTION 'PRODUCTION_FUNCTIONAL_RELEASE_BASELINE_REQUIRED'; END IF; END $identity$;
-- SOURCE 20261030024759_durable_file_jobs_v1.sql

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

-- SOURCE 20261030024837_leoflow_consultation_paging_v2.sql
-- Read-only V2 contracts. Existing mutation engines and V1 exports remain valid.
-- A synchronous resource revision fences every page. as_of is informational.

SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';

CREATE TABLE private.consultation_paging_config_v2(id boolean PRIMARY KEY DEFAULT true CHECK(id),enabled boolean NOT NULL DEFAULT false,capture_enabled boolean NOT NULL DEFAULT false,generation bigint NOT NULL DEFAULT 0,CHECK(NOT enabled OR capture_enabled));
INSERT INTO private.consultation_paging_config_v2(id,enabled) VALUES(true,false);
ALTER TABLE private.consultation_paging_config_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.consultation_paging_config_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION private.consultation_paging_enabled_v2() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
 SELECT coalesce((SELECT enabled FROM private.consultation_paging_config_v2 WHERE id),false)
$f$;
REVOKE ALL ON FUNCTION private.consultation_paging_enabled_v2() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.consultation_paging_enabled_v2() TO authenticated;


CREATE FUNCTION private.consultation_projection_generation_v2() RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
 SELECT generation FROM private.consultation_paging_config_v2 WHERE id
$f$;
REVOKE ALL ON FUNCTION private.consultation_projection_generation_v2() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.consultation_projection_generation_v2() TO authenticated;

CREATE TABLE private.consultation_resource_revisions_v2(
 kind text NOT NULL CHECK(kind IN('general_lot','lot','order','authority')),
 target_id uuid NOT NULL,
 revision bigint NOT NULL DEFAULT 1,
 transaction_id bigint NOT NULL DEFAULT txid_current(),
 PRIMARY KEY(kind,target_id)
);
ALTER TABLE private.consultation_resource_revisions_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.consultation_resource_revisions_v2 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON private.consultation_resource_revisions_v2 TO authenticated;
CREATE POLICY consultation_revision_read_v2 ON private.consultation_resource_revisions_v2 FOR SELECT TO authenticated
 USING((SELECT public.can_view_order_consultation()) AND (SELECT private.ws_requested_sector()) IS NOT NULL
  AND private.sector_can_read((SELECT private.ws_requested_sector())) AND
 (kind='authority'
 OR kind='general_lot' AND EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id=target_id AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'promob_import_batches',to_jsonb(b)))
 OR kind='lot' AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=target_id AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_lots',to_jsonb(l)))
 OR kind='order' AND EXISTS(SELECT 1 FROM public.production_orders o WHERE o.id=target_id AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_orders',to_jsonb(o)))));

CREATE FUNCTION private.bump_consultation_revision_v2(p_kind text,p_id uuid) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $f$
 INSERT INTO private.consultation_resource_revisions_v2(kind,target_id) SELECT p_kind,p_id WHERE p_id IS NOT NULL
 ON CONFLICT(kind,target_id) DO UPDATE
 SET revision=consultation_resource_revisions_v2.revision+1,transaction_id=txid_current()
 WHERE consultation_resource_revisions_v2.transaction_id<>txid_current()
$f$;
REVOKE ALL ON FUNCTION private.bump_consultation_revision_v2(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.consultation_scope_keys_v2(p_row jsonb,p_relation text) RETURNS TABLE(kind text,target_id uuid)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE lot uuid; ord uuid; batch uuid; related record; piece uuid;
BEGIN
 IF p_row IS NULL THEN RETURN; END IF;
 IF p_relation IN('profiles','sector_profiles','sector_cells','cells','sectors','sector_access_config') THEN
  RETURN QUERY SELECT 'authority'::text,'00000000-0000-0000-0000-000000000000'::uuid WHERE '00000000-0000-0000-0000-000000000000' IS NOT NULL; RETURN;
 END IF;
 IF p_relation='ws_ownership' THEN
  IF p_row->>'relation_name' IN('profiles','cells','operators') THEN
   RETURN QUERY SELECT 'authority'::text,'00000000-0000-0000-0000-000000000000'::uuid WHERE '00000000-0000-0000-0000-000000000000' IS NOT NULL; RETURN;
  END IF;
  IF p_row->>'relation_name'='production_pieces' THEN
   SELECT to_jsonb(p) INTO p_row FROM public.production_pieces p WHERE p.id=(p_row->>'resource_id')::uuid;
   p_relation:='production_pieces';
  ELSIF p_row->>'relation_name'='production_lots' THEN
   SELECT to_jsonb(l) INTO p_row FROM public.production_lots l WHERE l.id=(p_row->>'resource_id')::uuid;
   p_relation:='production_lots';
  ELSIF p_row->>'relation_name'='production_orders' THEN
   SELECT to_jsonb(o) INTO p_row FROM public.production_orders o WHERE o.id=(p_row->>'resource_id')::uuid;
   p_relation:='production_orders';
  ELSIF p_row->>'relation_name'='promob_import_batches' THEN
   SELECT to_jsonb(b) INTO p_row FROM public.promob_import_batches b WHERE b.id=(p_row->>'resource_id')::uuid;
   p_relation:='promob_import_batches';
  ELSE RETURN; END IF;
 END IF;
 IF p_relation='external_packaging_decisions' THEN
  SELECT i.batch_id INTO batch FROM private.external_packaging_imports i WHERE i.id=(p_row->>'import_id')::uuid;
  IF batch IS NOT NULL THEN RETURN QUERY SELECT * FROM private.consultation_scope_keys_v2(jsonb_build_object('batch_id',batch),'external_packaging_imports'); END IF;
  RETURN;
 END IF;
 IF p_relation='production_orders' THEN
  ord:=(p_row->>'id')::uuid;
  RETURN QUERY SELECT 'order'::text,ord::uuid WHERE ord IS NOT NULL;
  FOR related IN SELECT l.id,l.pcp_import_batch_id FROM public.production_lots l
   WHERE l.production_order_id=ord OR l.order_id=ord ORDER BY l.id LOOP
   RETURN QUERY SELECT 'lot'::text,related.id::uuid WHERE related.id IS NOT NULL;
   RETURN QUERY SELECT 'general_lot'::text,related.pcp_import_batch_id::uuid WHERE related.pcp_import_batch_id IS NOT NULL;
  END LOOP;
  RETURN;
 END IF;
 IF p_relation IN('promob_import_batches','external_packaging_imports') THEN
  batch:=CASE WHEN p_relation='promob_import_batches' THEN (p_row->>'id')::uuid ELSE (p_row->>'batch_id')::uuid END;
  RETURN QUERY SELECT 'general_lot'::text,batch::uuid WHERE batch IS NOT NULL;
  FOR related IN SELECT l.id,coalesce(l.production_order_id,l.order_id) order_id FROM public.production_lots l
   WHERE l.pcp_import_batch_id=batch ORDER BY l.id LOOP
   RETURN QUERY SELECT 'lot'::text,related.id::uuid WHERE related.id IS NOT NULL;
   RETURN QUERY SELECT 'order'::text,related.order_id::uuid WHERE related.order_id IS NOT NULL;
  END LOOP;
  RETURN;
 END IF;
 lot:=CASE WHEN p_relation='production_lots' THEN (p_row->>'id')::uuid ELSE (p_row->>'lot_id')::uuid END;
 ord:=coalesce((p_row->>'production_order_id')::uuid,(p_row->>'order_id')::uuid);
 batch:=(p_row->>'pcp_import_batch_id')::uuid;
 piece:=(p_row->>'piece_id')::uuid;
 IF lot IS NULL AND piece IS NOT NULL THEN
  SELECT p.lot_id,coalesce(ord,p.production_order_id),coalesce(batch,p.pcp_import_batch_id) INTO lot,ord,batch
  FROM public.production_pieces p WHERE p.id=piece;
 END IF;
 IF lot IS NOT NULL THEN
  SELECT l.production_order_id,l.order_id,l.pcp_import_batch_id INTO related FROM public.production_lots l WHERE l.id=lot;
  IF FOUND THEN ord:=coalesce(ord,related.production_order_id,related.order_id);batch:=coalesce(batch,related.pcp_import_batch_id); END IF;
 END IF;
 RETURN QUERY SELECT 'lot'::text,lot::uuid WHERE lot IS NOT NULL;
 RETURN QUERY SELECT 'order'::text,ord::uuid WHERE ord IS NOT NULL;
 RETURN QUERY SELECT 'general_lot'::text,batch::uuid WHERE batch IS NOT NULL;
END $f$;
REVOKE ALL ON FUNCTION private.consultation_scope_keys_v2(jsonb,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.track_consultation_revision_v2() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE rows_sql text; key record;
BEGIN
 IF NOT private.consultation_paging_enabled_v2() THEN RETURN NULL; END IF;
 rows_sql:=CASE TG_OP WHEN 'INSERT' THEN 'SELECT to_jsonb(n) data FROM consultation_new_rows n'
 WHEN 'DELETE' THEN 'SELECT to_jsonb(o) data FROM consultation_old_rows o'
 ELSE 'SELECT to_jsonb(o) data FROM consultation_old_rows o UNION ALL SELECT to_jsonb(n) data FROM consultation_new_rows n' END;
 -- One ordered, deduplicated resource set per SQL statement. Reads do not
 -- acquire these row locks and never wait for an import's revision update.
 FOR key IN EXECUTE 'SELECT DISTINCT k.kind,k.target_id FROM ('||rows_sql||') bodies
  CROSS JOIN LATERAL private.consultation_scope_keys_v2(bodies.data,$1) k WHERE k.target_id IS NOT NULL ORDER BY k.kind,k.target_id'
 USING TG_TABLE_NAME LOOP
  PERFORM private.bump_consultation_revision_v2(key.kind,key.target_id);
 END LOOP;
 RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION private.track_consultation_revision_v2() FROM PUBLIC,anon,authenticated,service_role;
DO $triggers$
DECLARE relation text;
BEGIN
 FOREACH relation IN ARRAY ARRAY['public.production_pieces','public.production_lots','public.production_orders',
 'public.promob_import_batches','private.external_packaging_decisions','private.external_packaging_imports',
 'public.production_lot_items','public.production_stage_readings','public.production_routes',
 'public.production_collection_events','public.production_entries','public.profiles','public.sector_profiles','public.sector_cells',
 'public.cells','public.sectors','private.sector_access_config','private.ws_ownership'] LOOP
  IF to_regclass(relation) IS NOT NULL THEN
   EXECUTE format('CREATE TRIGGER consultation_revision_insert_v2 AFTER INSERT ON %s REFERENCING NEW TABLE AS consultation_new_rows FOR EACH STATEMENT EXECUTE FUNCTION private.track_consultation_revision_v2()',relation);
   EXECUTE format('CREATE TRIGGER consultation_revision_update_v2 AFTER UPDATE ON %s REFERENCING OLD TABLE AS consultation_old_rows NEW TABLE AS consultation_new_rows FOR EACH STATEMENT EXECUTE FUNCTION private.track_consultation_revision_v2()',relation);
   EXECUTE format('CREATE TRIGGER consultation_revision_delete_v2 AFTER DELETE ON %s REFERENCING OLD TABLE AS consultation_old_rows FOR EACH STATEMENT EXECUTE FUNCTION private.track_consultation_revision_v2()',relation);
  END IF;
 END LOOP;
END $triggers$;

CREATE FUNCTION private.consultation_fold_v2(value text) RETURNS text
 LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $f$
 SELECT regexp_replace(normalize(lower(coalesce(value,'')),NFD),'[̀-ͯ]','','g')
$f$;
CREATE FUNCTION private.consultation_step_v2(value text) RETURNS text
 LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $f$
 SELECT CASE replace(replace(regexp_replace(btrim(private.consultation_fold_v2(value)),'\s+','_','g'),'_',''),'-','')
 WHEN 'corte' THEN 'cut' WHEN 'cutting' THEN 'cut' WHEN 'borda' THEN 'edge' WHEN 'bordo' THEN 'edge' WHEN 'edging' THEN 'edge'
 WHEN 'drilling' THEN 'drill' WHEN 'fura' THEN 'drill' WHEN 'furacao' THEN 'drill' WHEN 'furadeira' THEN 'drill'
 WHEN 'usinagem' THEN 'cnc' WHEN 'usinagemcnc' THEN 'cnc' WHEN 'marcenaria' THEN 'joinery'
 WHEN 'separacao' THEN 'separation' WHEN 'packing' THEN 'packaging' WHEN 'embalagem' THEN 'packaging'
 WHEN 'dispatch' THEN 'shipping' WHEN 'expedition' THEN 'shipping' WHEN 'expedicao' THEN 'shipping'
 ELSE regexp_replace(btrim(private.consultation_fold_v2(value)),'\s+','_','g') END
$f$;
CREATE FUNCTION private.consultation_features_v2(p jsonb)
 RETURNS TABLE(categories text[],quantity numeric,state text,needs_review boolean,invalid_quantity boolean)
 LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $f$
DECLARE txt text:=private.consultation_fold_v2(coalesce(p->>'piece_name','')||' '||coalesce(p->>'description',''));
 mat text:=private.consultation_fold_v2(p->>'material'); item record; required text[]; completed text[];
BEGIN
 categories:='{}'; needs_review:=false;
 FOR item IN SELECT * FROM (VALUES
 ('tamburato','\mtamburato\M'),('sorrento','\msorrento\M'),('pivotante','\mpivotantes?\M'),
 ('mao_francesa','\mmao[\s-]+francesa\M'),('mao_amiga','\mmao[\s-]+amiga\M'),('gallardo','\mgallardos?\M'),
 ('maranello','\mmaranell?os?\M'),('regua','\mreguas?\M'),('paileo','\mpaileos?\M'),('painel_edi','\mpaine(l|is)[\s_-]+edi\M')) rules(code,pattern) LOOP
  IF txt~item.pattern THEN categories:=array_append(categories,item.code);
  ELSIF mat~item.pattern THEN needs_review:=true; END IF;
 END LOOP;
 IF coalesce((p->>'manual_joinery')::boolean,false) OR coalesce((p->>'requires_joinery')::boolean,false)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(nullif(p->'route_steps','null'),'[]')) s WHERE private.consultation_step_v2(s)='joinery')
 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(nullif(p->'completed_steps','null'),'[]')) s WHERE private.consultation_step_v2(s)='joinery')
 OR private.consultation_step_v2(p->>'current_stage')='joinery'
 OR categories && ARRAY['tamburato','sorrento','pivotante','mao_francesa','gallardo','maranello','regua','paileo','painel_edi']
 THEN categories:=array_append(categories,'joinery'); END IF;
 IF coalesce((p->>'length')::numeric,0)<=0 OR coalesce((p->>'width')::numeric,0)<=0 THEN needs_review:=true; END IF;
 IF coalesce((p->>'length')::numeric,0)>1200 AND coalesce((p->>'width')::numeric,0)>1200 THEN
  IF txt~'\m(painel|paineis)\M' THEN categories:=array_append(categories,'painel_grande');
  ELSE
   IF cardinality(array_remove(categories,'joinery'))=0 THEN needs_review:=true; END IF;
   categories:=array_append(categories,'dimensao_especial');
  END IF;
 END IF;
 IF categories @> ARRAY['paileo','painel_edi'] OR btrim(txt)='' THEN needs_review:=true; END IF;
 invalid_quantity:=coalesce((p->>'quantity')::numeric,0)<=0;
 quantity:=greatest(coalesce((p->>'quantity')::numeric,0),0);
 SELECT coalesce(array_agg(DISTINCT step) FILTER(WHERE step<>'' AND step NOT IN('packaging','shipping')),'{}')
 INTO required FROM (SELECT private.consultation_step_v2(s) step FROM jsonb_array_elements_text(coalesce(nullif(p->'route_steps','null'),'[]')) s) v;
 SELECT coalesce(array_agg(private.consultation_step_v2(s)),'{}') INTO completed FROM jsonb_array_elements_text(coalesce(nullif(p->'completed_steps','null'),'[]')) s;
 state:=CASE WHEN coalesce((p->>'is_documented_missing')::boolean,false) THEN 'pending'
  WHEN coalesce((p->>'is_blocked')::boolean,false) THEN 'blocked'
  WHEN cardinality(required)=0 THEN 'unknown' WHEN required<@completed THEN 'completed' ELSE 'pending' END;
 IF coalesce((p->>'is_documented_missing')::boolean,false) IS NOT TRUE THEN needs_review:=needs_review OR state='unknown' OR invalid_quantity; END IF;
 RETURN NEXT;
END $f$;

CREATE FUNCTION private.consultation_measures_v2(p jsonb) RETURNS numeric[]
 LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $f$
DECLARE descr text; sequences text[]; values numeric[]; token text; result numeric[]; doc boolean:=coalesce((p->>'is_documented_missing')::boolean,false);
BEGIN
 FOR descr IN SELECT value FROM unnest(CASE WHEN doc THEN ARRAY[coalesce(p->>'source_description',p->>'piece_name',p->>'description')] ELSE ARRAY[p->>'piece_name',p->>'description'] END) value LOOP
  SELECT array_agg(parts[1]) INTO sequences FROM regexp_matches(coalesce(descr,''),'(?<![\d.,])(\d+(?:[.,]\d+)?\s*[x×]\s*\d+(?:[.,]\d+)?\s*[x×]\s*\d+(?:[.,]\d+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?)*)(?![\d.,])','gi') parts;
  IF cardinality(sequences)=1 THEN
   values:='{}';
   FOREACH token IN ARRAY regexp_split_to_array(sequences[1],'[x×]','i') LOOP values:=array_append(values,replace(btrim(token),',','.')::numeric); END LOOP;
   IF NOT EXISTS(SELECT 1 FROM unnest(values) v WHERE v<=0) THEN RETURN values; END IF;
  END IF;
 END LOOP;
 IF doc AND coalesce((p->>'physical_identity_available')::boolean,false) IS NOT TRUE THEN RETURN '{}'; END IF;
 SELECT array_agg(CASE WHEN v>0 THEN v ELSE NULL END ORDER BY ord) INTO result
 FROM unnest(ARRAY[coalesce((p->>'length')::numeric,(p->>'height')::numeric),(p->>'width')::numeric,(p->>'thickness')::numeric]) WITH ORDINALITY s(v,ord);
 RETURN result;
END $f$;
CREATE FUNCTION private.consultation_matches_v2(p jsonb,categories text[],state text,needs_review boolean,filters jsonb) RETURNS boolean
 LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path=pg_catalog AS $f$
DECLARE cat text:=coalesce(filters->>'category','all'); status text:=coalesce(filters->>'status','all');
 terms text[]; term text; seq numeric[]; completed numeric[]; prefix text; pos integer; n integer; ok boolean; part numeric;
BEGIN
 IF coalesce(filters->>'population','original') NOT IN('original','replacement') OR cat NOT IN('all','special','large','tamburato','sorrento','pivotante','mao_francesa','mao_amiga','gallardo','maranello','regua','paileo','painel_edi','joinery','painel_grande','dimensao_especial')
 OR status NOT IN('all','pending','completed','blocked','unknown','review') OR jsonb_typeof(filters)<>'object'
 OR length(coalesce(filters->>'descriptionSearch',''))>240 OR length(coalesce(filters->>'search',''))>240 THEN
  RAISE EXCEPTION 'CONSULTATION_FILTER_INVALID' USING errcode='22023';
 END IF;
 IF (coalesce((p->>'is_replacement')::boolean,false)) IS DISTINCT FROM (coalesce(filters->>'population','original')='replacement') THEN RETURN false; END IF;
 IF cat<>'all' AND NOT (cat='special' AND cardinality(categories)>0 OR cat='large' AND categories&&ARRAY['painel_grande','dimensao_especial'] OR cat=ANY(categories)) THEN RETURN false; END IF;
 IF status<>'all' AND NOT (status='review' AND needs_review OR status='pending' AND state<>'completed' OR status=state) THEN RETURN false; END IF;
 terms:=regexp_split_to_array(btrim(private.consultation_fold_v2(filters->>'descriptionSearch')),'\s+');
 FOREACH term IN ARRAY terms LOOP
  IF term<>'' AND strpos(coalesce(p->>'_consultation_description_text',private.consultation_fold_v2(coalesce(p->>'piece_name','')||' '||coalesce(p->>'description','')||' '||coalesce(p->>'source_description',''))),term)=0 THEN RETURN false; END IF;
 END LOOP;
 FOREACH term IN ARRAY regexp_split_to_array(btrim(private.consultation_fold_v2(filters->>'search')),'\s+') LOOP
  IF term<>'' AND strpos(coalesce(p->>'_consultation_search_text',private.consultation_fold_v2(concat_ws(' ',p->>'piece_name',p->>'description',p->>'traceability_code',p->>'piece_code',p->>'machining_code',p->>'machining_side_a',p->>'machining_side_b',p->>'order_number',p->>'lot_code',p->>'general_lot_code'))),term)=0 THEN RETURN false; END IF;
 END LOOP;
 IF filters ? 'measure' AND filters->'measure'<>'null'::jsonb THEN
  IF jsonb_typeof(filters->'measure')<>'object' OR jsonb_typeof(filters->'measure'->'completed')<>'array'
   OR jsonb_array_length(filters->'measure'->'completed')>8 THEN RAISE EXCEPTION 'CONSULTATION_MEASURE_INVALID' USING errcode='22023'; END IF;
  SELECT coalesce(array_agg(value::numeric),'{}') INTO completed FROM jsonb_array_elements_text(filters->'measure'->'completed');
  prefix:=filters->'measure'->>'prefix'; n:=cardinality(completed)+CASE WHEN prefix IS NULL THEN 0 ELSE 1 END;
  IF n>0 THEN
   IF jsonb_typeof(p->'_consultation_measures')='array' THEN SELECT coalesce(array_agg(v::numeric),'{}') INTO seq FROM jsonb_array_elements_text(p->'_consultation_measures') v; ELSE seq:=private.consultation_measures_v2(p); END IF; ok:=false;
   FOR pos IN 1..greatest(cardinality(seq)-n+1,0) LOOP
    ok:=true;
    FOR j IN 1..cardinality(completed) LOOP IF seq[pos+j-1] IS DISTINCT FROM completed[j] THEN ok:=false;EXIT;END IF; END LOOP;
    IF ok AND prefix IS NOT NULL THEN
     part:=seq[pos+cardinality(completed)];
     ok:=part>0 AND (starts_with(trim_scale(part)::text,prefix) OR prefix~'^[0-9]+([.][0-9]*)?$' AND nullif(prefix,'')::numeric=part);
    END IF;
    IF ok THEN RETURN true; END IF;
   END LOOP;
   RETURN false;
  END IF;
 END IF;
 RETURN true;
END $f$;


-- Derived read features are maintained once per changed piece. They do not
-- alter any physical piece, routing, quantity, operation, audit or source row.
CREATE TABLE private.consultation_piece_features_v2(
 piece_id uuid PRIMARY KEY REFERENCES public.production_pieces(id) ON DELETE CASCADE,
 generation bigint NOT NULL,
 is_replacement boolean NOT NULL,
 categories text[] NOT NULL,quantity numeric NOT NULL,state text NOT NULL,
 needs_review boolean NOT NULL,invalid_quantity boolean NOT NULL,filter_body jsonb NOT NULL
);
ALTER TABLE private.consultation_piece_features_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.consultation_piece_features_v2 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON private.consultation_piece_features_v2 TO authenticated;
CREATE POLICY consultation_feature_read_v2 ON private.consultation_piece_features_v2 FOR SELECT TO authenticated
 USING((SELECT public.can_view_order_consultation()) AND EXISTS(
 SELECT 1 FROM public.production_pieces p WHERE p.id=piece_id
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))));

CREATE FUNCTION private.upsert_consultation_feature_v2(p jsonb,p_generation bigint) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE f record; filter jsonb; old_hash text; new_hash text;
BEGIN
 SELECT * INTO f FROM private.consultation_features_v2(p);
 SELECT jsonb_object_agg(key,value) INTO filter FROM jsonb_each(p)
 WHERE key=ANY(ARRAY['id','piece_name','description','length','height','width','thickness','quantity','is_replacement',
 'traceability_code','piece_code','machining_code','machining_side_a','machining_side_b','order_number','lot_code','general_lot_code']);
 filter:=filter||jsonb_build_object('_consultation_description_text',private.consultation_fold_v2(coalesce(p->>'piece_name','')||' '||coalesce(p->>'description','')),
 '_consultation_search_text',private.consultation_fold_v2(concat_ws(' ',p->>'piece_name',p->>'description',p->>'traceability_code',p->>'piece_code',p->>'machining_code',p->>'machining_side_a',p->>'machining_side_b',p->>'order_number',p->>'lot_code',p->>'general_lot_code')),
 '_consultation_measures',to_jsonb(private.consultation_measures_v2(p)));

 SELECT c.filter_body->>'_source_enrichment_hash' INTO old_hash FROM private.consultation_piece_features_v2 c WHERE c.piece_id=(p->>'id')::uuid;
 new_hash:=md5(jsonb_build_array(p->'length',p->'height',p->'width',p->'thickness',p->'material',
 p->'manual_joinery',p->'requires_joinery',p->'is_active',p->'is_replacement',
 private.consultation_fold_v2(btrim(p->>'status')) IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida'),
 private.consultation_step_v2(p->>'current_stage')='joinery' OR EXISTS(
 SELECT 1 FROM jsonb_array_elements_text(coalesce(nullif(p->'route_steps','null'),'[]')||coalesce(nullif(p->'completed_steps','null'),'[]')) s
 WHERE private.consultation_step_v2(s)='joinery'))::text);
 filter:=filter||jsonb_build_object('_source_enrichment_hash',new_hash);

 INSERT INTO private.consultation_piece_features_v2(piece_id,generation,is_replacement,categories,quantity,state,needs_review,invalid_quantity,filter_body)
 VALUES((p->>'id')::uuid,p_generation,coalesce((p->>'is_replacement')::boolean,false),f.categories,f.quantity,f.state,f.needs_review,f.invalid_quantity,filter)
 ON CONFLICT(piece_id) DO UPDATE SET generation=excluded.generation,is_replacement=excluded.is_replacement,
 categories=excluded.categories,quantity=excluded.quantity,state=excluded.state,needs_review=excluded.needs_review,invalid_quantity=excluded.invalid_quantity,filter_body=excluded.filter_body;
 IF old_hash IS DISTINCT FROM new_hash AND to_regprocedure('private.refresh_consultation_source_reference_v2(uuid)') IS NOT NULL THEN
  PERFORM private.refresh_consultation_source_reference_v2((p->>'id')::uuid);
 END IF;
END $f$;
REVOKE ALL ON FUNCTION private.upsert_consultation_feature_v2(jsonb,bigint) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION private.capture_consultation_features_v2() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE cfg private.consultation_paging_config_v2; row record;
BEGIN
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id;
 IF NOT cfg.capture_enabled THEN RETURN NULL; END IF;
 IF TG_OP='DELETE' THEN
  FOR row IN SELECT o.id FROM consultation_feature_old_rows o LOOP
   IF to_regprocedure('private.refresh_consultation_source_reference_v2(uuid)') IS NOT NULL THEN PERFORM private.refresh_consultation_source_reference_v2(row.id); END IF;
  END LOOP;
 ELSE
  FOR row IN SELECT to_jsonb(n) body FROM consultation_feature_new_rows n LOOP
   PERFORM private.upsert_consultation_feature_v2(row.body,cfg.generation);
  END LOOP;
 END IF;
 RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION private.capture_consultation_features_v2() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER consultation_features_insert_v2 AFTER INSERT ON public.production_pieces
 REFERENCING NEW TABLE AS consultation_feature_new_rows FOR EACH STATEMENT EXECUTE FUNCTION private.capture_consultation_features_v2();
CREATE TRIGGER consultation_features_update_v2 AFTER UPDATE ON public.production_pieces
 REFERENCING NEW TABLE AS consultation_feature_new_rows FOR EACH STATEMENT EXECUTE FUNCTION private.capture_consultation_features_v2();
CREATE TRIGGER consultation_features_delete_v2 AFTER DELETE ON public.production_pieces
 REFERENCING OLD TABLE AS consultation_feature_old_rows FOR EACH STATEMENT EXECUTE FUNCTION private.capture_consultation_features_v2();

-- Maintenance-only rollout. Capture first, backfill small locked chunks, then
-- activate only when every active piece has a current projection generation.
-- Re-enabling after capture was stopped always starts a new generation.
CREATE FUNCTION private.start_consultation_projection_v2() RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE cfg private.consultation_paging_config_v2;
BEGIN
 UPDATE private.consultation_paging_config_v2 SET enabled=false,capture_enabled=true,generation=generation+1 WHERE id RETURNING * INTO cfg;
 RETURN jsonb_build_object('generation',cfg.generation,'enabled',false,'capture_enabled',true);
END $f$;
CREATE FUNCTION private.backfill_consultation_projection_v2(p_limit integer DEFAULT 250) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE cfg private.consultation_paging_config_v2; row record; n integer:=0; pending boolean;
BEGIN
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id;
 IF NOT cfg.capture_enabled OR cfg.enabled OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'CONSULTATION_PROJECTION_PREPARATION_REQUIRED'; END IF;
 FOR row IN SELECT to_jsonb(p) body FROM public.production_pieces p
  WHERE NOT EXISTS(SELECT 1 FROM private.consultation_piece_features_v2 c WHERE c.piece_id=p.id AND c.generation=cfg.generation)
  ORDER BY p.id LIMIT p_limit FOR SHARE OF p SKIP LOCKED LOOP
  PERFORM private.upsert_consultation_feature_v2(row.body,cfg.generation); n:=n+1;
 END LOOP;
 SELECT EXISTS(SELECT 1 FROM public.production_pieces p WHERE NOT EXISTS(
  SELECT 1 FROM private.consultation_piece_features_v2 c WHERE c.piece_id=p.id AND c.generation=cfg.generation)) INTO pending;
 RETURN jsonb_build_object('processed',n,'pending',pending,'generation',cfg.generation);
END $f$;
CREATE FUNCTION private.activate_consultation_paging_v2() RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE cfg private.consultation_paging_config_v2;
BEGIN
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id FOR UPDATE;
 IF NOT cfg.capture_enabled OR EXISTS(SELECT 1 FROM public.production_pieces p
  WHERE NOT EXISTS(SELECT 1 FROM private.consultation_piece_features_v2 c WHERE c.piece_id=p.id AND c.generation=cfg.generation))
 THEN RAISE EXCEPTION 'CONSULTATION_PROJECTION_INCOMPLETE'; END IF;
 IF to_regclass('private.consultation_source_features_v2') IS NOT NULL AND EXISTS(
 SELECT 1 FROM private.external_packaging_imports i WHERE i.is_active AND i.state='completed' AND i.source_kind='official_csv'
 AND coalesce((i.summary->>'source_row_count')::integer,-1)<>(SELECT count(*) FROM private.consultation_source_features_v2 c
 WHERE c.import_id=i.id AND c.generation=cfg.generation AND c.fingerprint=i.fingerprint))
 THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_PROJECTION_INCOMPLETE'; END IF;
 UPDATE private.consultation_paging_config_v2 SET enabled=true WHERE id;
 RETURN jsonb_build_object('enabled',true,'generation',cfg.generation);
END $f$;
REVOKE ALL ON FUNCTION private.start_consultation_projection_v2(),private.backfill_consultation_projection_v2(integer),private.activate_consultation_paging_v2()
 FROM PUBLIC,anon,authenticated,service_role;


CREATE FUNCTION private.consultation_feature_query_v2(p_kind text) RETURNS text
 LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $f$
DECLARE base text:=$query$
 SELECT p.id,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity,c.is_replacement
 FROM public.production_pieces p JOIN private.consultation_piece_features_v2 c ON c.piece_id=p.id
 WHERE __SCOPE__ AND p.is_active IS TRUE
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND p.id>=coalesce($3,'00000000-0000-0000-0000-000000000000'::uuid) AND ($3 IS NULL OR p.id>$3)
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))
 AND ($5 IS NULL OR private.consultation_matches_v2(c.filter_body,c.categories,c.state,c.needs_review,$5))
 ORDER BY p.id LIMIT $4
$query$; direct text; legacy text;
BEGIN
 IF p_kind='general_lot' THEN
  direct:='p.pcp_import_batch_id=$2';
  legacy:='p.pcp_import_batch_id IS NULL AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p.lot_id AND l.pcp_import_batch_id=$2)';
 ELSIF p_kind='lot' THEN direct:='p.lot_id=$2';
 ELSIF p_kind='order' THEN
  direct:='p.production_order_id=$2';
  legacy:='p.production_order_id IS NULL AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p.lot_id AND coalesce(l.production_order_id,l.order_id)=$2)';
 ELSE RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 IF legacy IS NULL THEN RETURN replace(base,'__SCOPE__',direct); END IF;
 -- Bound each disjoint branch after its filters, before merging candidates.
 -- A normal cursor click cannot sort/serialize the entire direct batch.
 RETURN 'SELECT * FROM ('||replace(base,'__SCOPE__',direct)||') direct_rows UNION ALL SELECT * FROM ('||
 replace(base,'__SCOPE__',legacy)||') legacy_rows ORDER BY 1 LIMIT $4';
END $f$;

-- The measured RLS selectivity estimates chose Bitmap+Sort for 5k rows even
-- with LIMIT 51. Keep these planner preferences local to bounded cursor reads;
-- full aggregations retain the normal planner choices and every RLS predicate.
CREATE FUNCTION private.consultation_feature_page_v2(p_kind text,p_id uuid,p_after uuid,p_limit integer,p_filters jsonb)
 RETURNS TABLE(piece_id uuid,categories text[],quantity numeric,state text,needs_review boolean,invalid_quantity boolean,is_replacement boolean)
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog SET enable_bitmapscan=off SET enable_sort=off AS $f$
BEGIN
 RETURN QUERY EXECUTE private.consultation_feature_query_v2(p_kind) USING p_kind,p_id,p_after,p_limit,p_filters;
END $f$;

CREATE FUNCTION private.consultation_authorized_features_v2(p_kind text,p_id uuid,p_after uuid DEFAULT NULL,p_limit integer DEFAULT NULL,p_filters jsonb DEFAULT NULL)
 RETURNS TABLE(piece_id uuid,categories text[],quantity numeric,state text,needs_review boolean,invalid_quantity boolean,is_replacement boolean)
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
BEGIN
 IF p_limit IS NULL THEN
  RETURN QUERY EXECUTE private.consultation_feature_query_v2(p_kind) USING p_kind,p_id,p_after,p_limit,p_filters;
 ELSE
  RETURN QUERY SELECT * FROM private.consultation_feature_page_v2(p_kind,p_id,p_after,p_limit,p_filters);
 END IF;
END $f$;

CREATE FUNCTION private.consultation_context_v2(p_kind text,p_id uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
DECLARE record jsonb; lots jsonb; orders jsonb; batches jsonb; selected uuid:=private.ws_requested_sector();
BEGIN
 IF NOT public.can_view_order_consultation() OR selected IS NULL OR NOT private.sector_can_read(selected) THEN RAISE EXCEPTION 'ORDER_CONSULTATION_ACCESS_DENIED' USING errcode='42501'; END IF;
 IF p_kind NOT IN('general_lot','lot','order') OR p_id IS NULL THEN RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 IF p_kind='general_lot' THEN SELECT to_jsonb(b) INTO record FROM public.promob_import_batches b WHERE b.id=p_id AND private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b));
 ELSIF p_kind='lot' THEN SELECT to_jsonb(l) INTO record FROM public.production_lots l WHERE l.id=p_id AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l));
 ELSE SELECT to_jsonb(o) INTO record FROM public.production_orders o WHERE o.id=p_id AND private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o)); END IF;
 IF record IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id,'lot_code',l.lot_code,'order_number',l.order_number,'production_order_id',l.production_order_id,'order_id',l.order_id,'pcp_import_batch_id',l.pcp_import_batch_id,'general_lot_code',l.general_lot_code,'customer_name',l.customer_name,'created_at',l.created_at,'detail_archived_at',l.detail_archived_at,'status',l.status,'current_status',l.current_status) ORDER BY l.id),'[]')
 INTO lots FROM public.production_lots l WHERE CASE p_kind WHEN 'general_lot' THEN l.pcp_import_batch_id=p_id WHEN 'lot' THEN l.id=p_id ELSE l.production_order_id=p_id OR l.order_id=p_id END
 AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'general_lot_code',b.general_lot_code,'file_name',b.file_name,'created_at',b.created_at,'production_archived',b.production_archived,'production_closed_at',b.production_closed_at,'documented_missing_parts',b.documented_missing_parts) ORDER BY b.id),'[]') INTO batches
 FROM public.promob_import_batches b WHERE (p_kind='general_lot' AND b.id=p_id OR b.id IN(SELECT (l->>'pcp_import_batch_id')::uuid FROM jsonb_array_elements(lots) l))
 AND private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'order_code',o.order_code,'order_number',o.order_number,'customer_order_number',o.customer_order_number,'system_order_number',o.system_order_number,'customer_name',o.customer_name,'created_at',o.created_at) ORDER BY o.id),'[]') INTO orders
 FROM public.production_orders o WHERE (p_kind='order' AND o.id=p_id OR o.id IN(SELECT coalesce((l->>'production_order_id')::uuid,(l->>'order_id')::uuid) FROM jsonb_array_elements(lots) l))
 AND private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o));
 -- Header DTOs expose the same fields as V1, never raw import metadata.
 IF p_kind='general_lot' THEN SELECT b INTO record FROM jsonb_array_elements(batches) b WHERE b->>'id'=p_id::text;
 ELSIF p_kind='lot' THEN SELECT l INTO record FROM jsonb_array_elements(lots) l WHERE l->>'id'=p_id::text;
 ELSE SELECT o INTO record FROM jsonb_array_elements(orders) o WHERE o->>'id'=p_id::text; END IF;
 IF record IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('kind',p_kind,'id',p_id,'record',record,'lots',lots,'orders',orders,'batches',batches);
END $f$;

CREATE FUNCTION private.consultation_target_exists_v2(p_kind text,p_id uuid) RETURNS boolean
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
DECLARE selected uuid:=private.ws_requested_sector(); found boolean;
BEGIN
 IF NOT public.can_view_order_consultation() OR selected IS NULL OR NOT private.sector_can_read(selected) THEN
  RAISE EXCEPTION 'ORDER_CONSULTATION_ACCESS_DENIED' USING errcode='42501'; END IF;
 IF p_kind NOT IN('general_lot','lot','order') OR p_id IS NULL THEN RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 IF p_kind='general_lot' THEN SELECT EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id=p_id AND private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b))) INTO found;
 ELSIF p_kind='lot' THEN SELECT EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p_id AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l))) INTO found;
 ELSE SELECT EXISTS(SELECT 1 FROM public.production_orders o WHERE o.id=p_id AND private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o))) INTO found; END IF;
 RETURN found;
END $f$;

CREATE FUNCTION public.get_order_consultation_revision_v2(p_kind text,p_target_id uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
DECLARE found boolean; revision text;
BEGIN
 found:=private.consultation_target_exists_v2(p_kind,p_target_id);
 IF NOT private.consultation_paging_enabled_v2() THEN RAISE EXCEPTION 'CONSULTATION_PAGING_DISABLED' USING errcode='55000'; END IF;
 IF NOT found THEN RETURN jsonb_build_object('version',2,'found',false,'sector_id',private.ws_requested_sector()); END IF;
 SELECT coalesce((SELECT r.revision::text FROM private.consultation_resource_revisions_v2 r WHERE r.kind=p_kind AND r.target_id=p_target_id),'0')||'.'||
 coalesce((SELECT r.revision::text FROM private.consultation_resource_revisions_v2 r WHERE r.kind='authority' AND r.target_id='00000000-0000-0000-0000-000000000000'),'0')||'.'||private.consultation_projection_generation_v2()::text||'.'||md5(auth.uid()::text||private.ws_requested_sector()::text) INTO revision;
 RETURN jsonb_build_object('version',2,'found',true,'sector_id',private.ws_requested_sector(),'revision',revision);
END $f$;

CREATE FUNCTION private.consultation_physical_rows_v2(p_kind text,p_id uuid,p_piece_ids uuid[] DEFAULT NULL)
 RETURNS TABLE(piece_id uuid,body jsonb) LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$

BEGIN
 RETURN QUERY EXECUTE $query$ SELECT p.id,jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot,'pcp_item',CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END) || jsonb_build_object(
 'machining_code',coalesce(nullif(btrim(p.machining_side_a),''),nullif(btrim(p.machining_side_b),'')),
 'environment',coalesce(nullif(p.environment_name,''),p.environment),
 'order_number',coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number),
 'lot_code',coalesce(nullif(p.lot_code,''),l.lot_code),
 'general_lot_code',coalesce(nullif(p.general_lot_code,''),l.general_lot_code,b.general_lot_code),
 'customer_name',coalesce(nullif(p.customer_name,''),o.customer_name,l.customer_name),
 'pcp_import_batch_id',coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id))
 FROM public.production_pieces p LEFT JOIN public.production_lots l ON l.id=p.lot_id
 LEFT JOIN public.production_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 LEFT JOIN public.promob_import_batches b ON b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id)
 LEFT JOIN public.production_lot_items item ON item.id=p.legacy_production_lot_item_id
 WHERE p.is_active IS TRUE AND ($3 IS NULL OR p.id=ANY($3)) AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND CASE $1 WHEN 'general_lot' THEN p.pcp_import_batch_id=$2 OR p.pcp_import_batch_id IS NULL AND l.pcp_import_batch_id=$2
 WHEN 'lot' THEN p.lot_id=$2 WHEN 'order' THEN p.production_order_id=$2 OR p.production_order_id IS NULL AND coalesce(l.production_order_id,l.order_id)=$2 ELSE false END
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))
$query$ USING p_kind,p_id,p_piece_ids;
END
$f$;
-- Missing products are source rows, never a page of physical UUIDs. This narrow
-- definer uses the existing complete-lot read authorizer and official ledger.
CREATE FUNCTION private.consultation_official_info_v2(p_batch_id uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE selected uuid; result jsonb;
BEGIN
 selected:=private.external_packaging_authorize(p_batch_id,false);
 SELECT jsonb_build_object('id',i.id,'import_id',i.id,'state',i.state,'file_name',i.file_name,
 'source_item_count',i.summary->'source_row_count','source_quantity_total',i.summary->'declared_missing_quantity',
 'source_row_count',i.summary->'source_row_count','declared_missing_quantity',i.summary->'declared_missing_quantity',
 'processing',EXISTS(SELECT 1 FROM private.external_packaging_imports pending WHERE pending.batch_id=p_batch_id AND pending.state='applying'))
 INTO result FROM private.external_packaging_imports i WHERE i.batch_id=p_batch_id AND i.sector_id=selected
 AND i.source_kind='official_csv' AND i.is_active AND i.state='completed' ORDER BY i.completed_at DESC,i.id DESC LIMIT 1;
 RETURN result;
END $f$;

CREATE FUNCTION private.consultation_source_rows_unchecked_v2(p_import_id uuid,p_after text DEFAULT NULL,p_limit integer DEFAULT NULL,p_source_rows integer[] DEFAULT NULL)
 RETURNS TABLE(row_key text,body jsonb) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE selected uuid; info jsonb; v_import_id uuid:=p_import_id; v_batch_id uuid; code text; result record;
BEGIN
 SELECT i.sector_id,i.batch_id,jsonb_build_object('id',i.id,'file_name',i.file_name,'created_at',i.created_at,
 'source_item_count',i.summary->'source_row_count','source_quantity_total',i.summary->'declared_missing_quantity')
 INTO selected,v_batch_id,info FROM private.external_packaging_imports i WHERE i.id=p_import_id AND i.source_kind='official_csv';
 IF v_import_id IS NULL THEN RETURN; END IF;
 IF jsonb_typeof(info->'source_item_count') IS DISTINCT FROM 'number' OR jsonb_typeof(info->'source_quantity_total') IS DISTINCT FROM 'number' THEN
  RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE' USING errcode='22023'; END IF;
 SELECT general_lot_code INTO code FROM public.promob_import_batches WHERE id=v_batch_id;
 FOR result IN
 WITH source_rows AS (
  SELECT d.*,coalesce(nullif(d.match_context->>'source_order',''),nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number) source_order
  FROM private.external_packaging_decisions d LEFT JOIN public.production_pieces p ON p.id=d.piece_id
  LEFT JOIN public.production_lots l ON l.id=p.lot_id LEFT JOIN public.production_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
  WHERE d.import_id=v_import_id AND d.source_row IS NOT NULL AND (p_source_rows IS NULL OR d.source_row=ANY(p_source_rows))
   AND (p_after IS NULL OR 'source:'||lpad(d.source_row::text,10,'0')>p_after)
 ), grouped AS (
  SELECT s.source_row,min(s.source_order) order_number,min(s.identifier) source_identifier,min(s.source_machining) source_machining,
   min(s.source_description) source_description,min(s.source_customer) source_customer,min(s.source_quantity) source_quantity,min(s.match_method) match_method,
   count(DISTINCT jsonb_build_array(s.source_order,s.identifier,s.source_machining,s.source_description,s.source_customer,s.source_quantity,s.match_method)) variants,
   array_agg(DISTINCT s.piece_id ORDER BY s.piece_id) FILTER(WHERE s.action='missing' AND s.piece_id IS NOT NULL) physical_ids,
   array_agg(DISTINCT s.root_piece_id ORDER BY s.root_piece_id) FILTER(WHERE s.action='missing' AND s.root_piece_id IS NOT NULL) root_ids
  FROM source_rows s GROUP BY s.source_row
 ), documented AS (
  SELECT 'source:'||lpad(g.source_row::text,10,'0') cursor,g.variants,g.source_quantity,
   coalesce(CASE WHEN g.source_quantity=1 AND g.match_method IN('barcode','order_item') AND cardinality(g.physical_ids)=1 AND cardinality(g.root_ids)=1 AND p.is_replacement IS NOT TRUE
    AND coalesce((SELECT own.sector_id FROM private.ws_ownership own WHERE own.relation_name='production_pieces' AND own.resource_id=p.id::text),private.ws_infer_sector('production_pieces',to_jsonb(p)))=selected THEN jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot) END,'{}')||
   jsonb_build_object('id','csv:'||v_import_id||':'||g.source_row,'source_row',g.source_row,'source_import_id',v_import_id,
    'is_documented_missing',true,'source_file_name',info->>'file_name','source_identifier',coalesce(g.source_identifier,''),
    'source_machining',coalesce(g.source_machining,''),'source_item_code',coalesce(g.source_machining,''),
    'source_description',coalesce(g.source_description,''),'source_customer',coalesce(g.source_customer,''),
    'source_quantity',g.source_quantity,'source_order_number',coalesce(g.order_number,''),'source_lot_code',code,
    'piece_name',coalesce(nullif(g.source_description,''),'Descrição não informada no CSV'),'description',coalesce(g.source_description,''),
    'customer_name',coalesce(g.source_customer,''),'order_number',coalesce(g.order_number,''),'general_lot_code',code,
    'quantity',g.source_quantity,'counted_quantity',g.source_quantity,'is_replacement',false,'is_active',true,'match_method',g.match_method,
    'source_only',coalesce(cardinality(g.physical_ids),0)=0,
    'physical_identity_available',g.source_quantity=1 AND g.match_method IN('barcode','order_item') AND cardinality(g.physical_ids)=1 AND cardinality(g.root_ids)=1 AND p.id IS NOT NULL AND p.is_replacement IS NOT TRUE AND coalesce((SELECT own.sector_id FROM private.ws_ownership own WHERE own.relation_name='production_pieces' AND own.resource_id=p.id::text),private.ws_infer_sector('production_pieces',to_jsonb(p)))=selected,
    'physical_reference_count',coalesce(cardinality(g.physical_ids),0),
    'physical_references_complete',coalesce(cardinality(g.physical_ids),0)<=200,
    'physical_piece_ids',CASE WHEN coalesce(cardinality(g.physical_ids),0)<=200 THEN to_jsonb(coalesce(g.physical_ids,'{}'::uuid[])) ELSE '[]'::jsonb END,
    'physical_root_piece_ids',CASE WHEN coalesce(cardinality(g.root_ids),0)<=200 THEN to_jsonb(coalesce(g.root_ids,'{}'::uuid[])) ELSE '[]'::jsonb END,
    'source_provenance',jsonb_build_object('import_id',v_import_id,'file_name',info->>'file_name','row_number',g.source_row,'match_method',g.match_method)
   ) data
  FROM grouped g LEFT JOIN public.production_pieces p ON p.id=CASE WHEN cardinality(g.root_ids)=1 THEN g.root_ids[1] END AND p.is_active IS TRUE AND p.is_replacement IS NOT TRUE
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND coalesce((SELECT own.sector_id FROM private.ws_ownership own WHERE own.relation_name='production_pieces' AND own.resource_id=p.id::text),private.ws_infer_sector('production_pieces',to_jsonb(p)))=selected
 )
 SELECT d.cursor,d.data,d.variants,d.source_quantity FROM documented d ORDER BY cursor LIMIT p_limit
 LOOP
  IF result.variants<>1 OR result.source_quantity IS NULL OR result.source_quantity NOT BETWEEN 1 AND 20000 THEN
   RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE' USING errcode='22023'; END IF;
  row_key:=result.cursor; body:=result.data; RETURN NEXT;
 END LOOP;
END $f$;
REVOKE ALL ON FUNCTION private.consultation_source_rows_unchecked_v2(uuid,text,integer,integer[]) FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE private.consultation_source_features_v2(
 import_id uuid NOT NULL REFERENCES private.external_packaging_imports(id) ON DELETE CASCADE,
 source_row integer NOT NULL CHECK(source_row>0),generation bigint NOT NULL,fingerprint text NOT NULL,
 row_key text NOT NULL,body jsonb NOT NULL,categories text[] NOT NULL,quantity numeric NOT NULL,state text NOT NULL,
 needs_review boolean NOT NULL,invalid_quantity boolean NOT NULL,reference_root_id uuid,
 PRIMARY KEY(import_id,source_row)
);
CREATE INDEX consultation_source_reference_v2_idx ON private.consultation_source_features_v2(reference_root_id) WHERE reference_root_id IS NOT NULL;
ALTER TABLE private.consultation_source_features_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.consultation_source_features_v2 FROM PUBLIC,anon,authenticated,service_role;


CREATE TABLE private.consultation_source_heads_v2(
 import_id uuid PRIMARY KEY REFERENCES private.external_packaging_imports(id) ON DELETE CASCADE,
 generation bigint NOT NULL,fingerprint text NOT NULL,prepared integer NOT NULL,expected integer NOT NULL,
 declared_quantity numeric NOT NULL,last_source_row integer NOT NULL DEFAULT 0
);
ALTER TABLE private.consultation_source_heads_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.consultation_source_heads_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX consultation_source_keyset_v2_idx ON private.consultation_source_features_v2(import_id,generation,fingerprint,row_key);

CREATE FUNCTION private.upsert_consultation_source_feature_v2(p_import uuid,p_fingerprint text,p_generation bigint,p_key text,p_body jsonb) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE f record; reference uuid; body jsonb:=p_body;
BEGIN
 SELECT * INTO f FROM private.consultation_features_v2(body);
 IF body->>'match_method' IN('barcode','order_item') AND (body->>'source_quantity')::integer=1 AND jsonb_array_length(body->'physical_root_piece_ids')=1 THEN
  reference:=(body->'physical_root_piece_ids'->>0)::uuid; END IF;
 body:=body||jsonb_build_object('_consultation_description_text',private.consultation_fold_v2(coalesce(body->>'piece_name','')||' '||coalesce(body->>'description','')||' '||coalesce(body->>'source_description','')),
 '_consultation_measures',to_jsonb(private.consultation_measures_v2(body)));
 INSERT INTO private.consultation_source_features_v2(import_id,source_row,generation,fingerprint,row_key,body,categories,quantity,state,needs_review,invalid_quantity,reference_root_id)
 VALUES(p_import,(body->>'source_row')::integer,p_generation,p_fingerprint,p_key,body,f.categories,f.quantity,f.state,f.needs_review,f.invalid_quantity,reference)
 ON CONFLICT(import_id,source_row) DO UPDATE SET generation=excluded.generation,fingerprint=excluded.fingerprint,row_key=excluded.row_key,
 body=excluded.body,categories=excluded.categories,quantity=excluded.quantity,state=excluded.state,needs_review=excluded.needs_review,
 invalid_quantity=excluded.invalid_quantity,reference_root_id=excluded.reference_root_id;
END $f$;
REVOKE ALL ON FUNCTION private.upsert_consultation_source_feature_v2(uuid,text,bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;


CREATE FUNCTION private.refresh_consultation_source_reference_v2(p_piece_id uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE linked record; source record;
BEGIN
 FOR linked IN SELECT c.import_id,c.source_row,c.fingerprint,c.generation
 FROM private.consultation_source_features_v2 c JOIN private.external_packaging_imports i ON i.id=c.import_id
 WHERE c.reference_root_id=p_piece_id AND i.is_active AND i.state='completed' AND i.fingerprint=c.fingerprint LOOP
  FOR source IN SELECT * FROM private.consultation_source_rows_unchecked_v2(linked.import_id,NULL,NULL,ARRAY[linked.source_row]) LOOP
   PERFORM private.upsert_consultation_source_feature_v2(linked.import_id,linked.fingerprint,linked.generation,source.row_key,source.body);
  END LOOP;
 END LOOP;
END $f$;
REVOKE ALL ON FUNCTION private.refresh_consultation_source_reference_v2(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.prepare_consultation_source_features_v2(p_import_id uuid,p_limit integer DEFAULT 250) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE cfg private.consultation_paging_config_v2; item record; row record; source_ids integer[]; head private.consultation_source_heads_v2;
 expected integer; declared numeric; actual integer; actual_quantity numeric; prepared integer:=0; last_row integer:=0; added integer:=0;
BEGIN
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id;
 IF NOT cfg.capture_enabled THEN RETURN jsonb_build_object('enabled',false,'ready',true,'prepared',0,'remaining',0); END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_CHUNK_INVALID'; END IF;
 SELECT i.id,i.fingerprint,i.source_kind,i.summary INTO item FROM private.external_packaging_imports i WHERE i.id=p_import_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_IMPORT_REQUIRED'; END IF;
 IF item.source_kind<>'official_csv' THEN RETURN jsonb_build_object('enabled',true,'ready',true,'prepared',0,'remaining',0); END IF;
 IF jsonb_typeof(item.summary->'source_row_count') IS DISTINCT FROM 'number' OR jsonb_typeof(item.summary->'declared_missing_quantity') IS DISTINCT FROM 'number'
 OR (item.summary->>'source_row_count')::numeric NOT BETWEEN 0 AND 20000 OR (item.summary->>'source_row_count')::numeric<>trunc((item.summary->>'source_row_count')::numeric)
 OR (item.summary->>'declared_missing_quantity')::numeric NOT BETWEEN 0 AND 20000 THEN RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE'; END IF;
 expected:=(item.summary->>'source_row_count')::integer;declared:=(item.summary->>'declared_missing_quantity')::numeric;
 SELECT * INTO head FROM private.consultation_source_heads_v2 h WHERE h.import_id=p_import_id AND h.generation=cfg.generation AND h.fingerprint=item.fingerprint;
 IF FOUND THEN
  IF head.expected<>expected OR head.declared_quantity<>declared THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_METADATA_DRIFT'; END IF;
  prepared:=head.prepared;last_row:=head.last_source_row;
 ELSE
  -- The retained decision set is immutable for this plan fingerprint. Validate
  -- its cardinality once, then checkpoint source-row keys instead of rescanning.
  SELECT count(*),coalesce(sum(quantity),0) INTO actual,actual_quantity FROM(
   SELECT d.source_row,max(d.source_quantity) quantity FROM private.external_packaging_decisions d
   WHERE d.import_id=p_import_id AND d.source_row IS NOT NULL GROUP BY d.source_row) s;
  IF actual<>expected OR actual_quantity<>declared THEN RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE'; END IF;
 END IF;
 IF prepared<expected THEN
  SELECT array_agg(source_row ORDER BY source_row) INTO source_ids FROM(
   SELECT DISTINCT d.source_row FROM private.external_packaging_decisions d
   WHERE d.import_id=p_import_id AND d.source_row>last_row ORDER BY d.source_row LIMIT p_limit) s;
  IF source_ids IS NOT NULL THEN
   FOR row IN SELECT * FROM private.consultation_source_rows_unchecked_v2(p_import_id,NULL,NULL,source_ids) LOOP
    PERFORM private.upsert_consultation_source_feature_v2(p_import_id,item.fingerprint,cfg.generation,row.row_key,row.body);added:=added+1;
   END LOOP;
   IF added<>cardinality(source_ids) THEN RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE'; END IF;
   last_row:=source_ids[cardinality(source_ids)];prepared:=prepared+added;
  END IF;
  IF added=0 OR prepared>expected THEN RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE'; END IF;
 END IF;
 INSERT INTO private.consultation_source_heads_v2(import_id,generation,fingerprint,prepared,expected,declared_quantity,last_source_row)
 VALUES(p_import_id,cfg.generation,item.fingerprint,prepared,expected,declared,last_row) ON CONFLICT(import_id) DO UPDATE
 SET generation=excluded.generation,fingerprint=excluded.fingerprint,prepared=excluded.prepared,expected=excluded.expected,
 declared_quantity=excluded.declared_quantity,last_source_row=excluded.last_source_row;
 RETURN jsonb_build_object('enabled',true,'ready',prepared=expected,'prepared',prepared,'remaining',expected-prepared,'generation',cfg.generation);
END $f$;
REVOKE ALL ON FUNCTION private.prepare_consultation_source_features_v2(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.backfill_consultation_sources_v2(p_limit integer DEFAULT 250) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE cfg private.consultation_paging_config_v2; item record;
BEGIN
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id;
 IF NOT cfg.capture_enabled OR cfg.enabled THEN RAISE EXCEPTION 'CONSULTATION_PROJECTION_PREPARATION_REQUIRED'; END IF;
 SELECT i.id INTO item FROM private.external_packaging_imports i WHERE i.is_active AND i.state='completed' AND i.source_kind='official_csv'
 AND (coalesce((i.summary->>'source_row_count')::integer,-1)<>(
 SELECT count(*) FROM private.consultation_source_features_v2 c WHERE c.import_id=i.id AND c.generation=cfg.generation AND c.fingerprint=i.fingerprint))
 ORDER BY i.id LIMIT 1;
 IF item.id IS NULL THEN RETURN jsonb_build_object('ready',true,'prepared',0,'remaining',0); END IF;
 RETURN private.prepare_consultation_source_features_v2(item.id,p_limit)||jsonb_build_object('import_id',item.id,'ready',false);
END $f$;
REVOKE ALL ON FUNCTION private.backfill_consultation_sources_v2(integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.consultation_missing_rows_v2(p_batch_id uuid,p_after text DEFAULT NULL,p_limit integer DEFAULT NULL,p_filters jsonb DEFAULT '{}')
 RETURNS TABLE(row_key text,body jsonb) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE selected uuid; info jsonb; v_import_id uuid; cfg private.consultation_paging_config_v2; fp text; prepared integer;
BEGIN
 selected:=private.external_packaging_authorize(p_batch_id,false);
 info:=private.consultation_official_info_v2(p_batch_id);v_import_id:=(info->>'id')::uuid;
 IF v_import_id IS NULL THEN RETURN; END IF;
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id;
 SELECT i.fingerprint INTO fp FROM private.external_packaging_imports i WHERE i.id=v_import_id;
 SELECT h.prepared INTO prepared FROM private.consultation_source_heads_v2 h WHERE h.import_id=v_import_id AND h.generation=cfg.generation AND h.fingerprint=fp AND h.prepared=h.expected;
 IF prepared IS DISTINCT FROM (info->>'source_item_count')::integer THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_PROJECTION_NOT_READY' USING errcode='55000'; END IF;
 IF coalesce(p_filters->>'population','original')='original' THEN
  RETURN QUERY SELECT c.row_key,c.body FROM private.consultation_source_features_v2 c WHERE c.import_id=v_import_id
   AND c.generation=cfg.generation AND c.fingerprint=fp AND (p_after IS NULL OR c.row_key>p_after)
   AND private.consultation_matches_v2(c.body,c.categories,c.state,c.needs_review,p_filters)
   ORDER BY c.row_key LIMIT p_limit;
 ELSE
  RETURN QUERY WITH wanted AS MATERIALIZED(
   SELECT p.piece_id FROM private.consultation_authorized_features_v2('general_lot',p_batch_id,NULL,NULL,p_filters) p
   WHERE (p_after IS NULL OR 'replacement:'||p.piece_id>p_after)
   AND EXISTS(SELECT 1 FROM private.external_packaging_decisions d WHERE d.import_id=v_import_id AND d.action='missing' AND (d.piece_id=p.piece_id OR d.root_piece_id=p.piece_id))
   ORDER BY p.piece_id LIMIT p_limit
  ) SELECT 'replacement:'||p.piece_id,p.body FROM private.consultation_physical_rows_v2('general_lot',p_batch_id,
    coalesce((SELECT array_agg(w.piece_id) FROM wanted w),'{}'::uuid[])) p ORDER BY p.piece_id;
 END IF;
END $f$;


CREATE FUNCTION private.consultation_missing_features_v2(p_batch_id uuid,p_filters jsonb DEFAULT NULL)
 RETURNS TABLE(replacement boolean,categories text[],quantity numeric,state text,needs_review boolean,invalid_quantity boolean)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE info jsonb; selected uuid; v_import_id uuid; cfg private.consultation_paging_config_v2; fp text; prepared integer;
BEGIN
 selected:=private.external_packaging_authorize(p_batch_id,false);
 info:=private.consultation_official_info_v2(p_batch_id);v_import_id:=(info->>'id')::uuid;
 IF v_import_id IS NULL THEN RETURN; END IF;
 SELECT * INTO cfg FROM private.consultation_paging_config_v2 WHERE id;
 SELECT i.fingerprint INTO fp FROM private.external_packaging_imports i WHERE i.id=v_import_id;
 SELECT h.prepared INTO prepared FROM private.consultation_source_heads_v2 h WHERE h.import_id=v_import_id AND h.generation=cfg.generation AND h.fingerprint=fp AND h.prepared=h.expected;
 IF prepared IS DISTINCT FROM (info->>'source_item_count')::integer THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_PROJECTION_NOT_READY' USING errcode='55000'; END IF;
 IF p_filters IS NULL OR coalesce(p_filters->>'population','original')='original' THEN
  RETURN QUERY SELECT false,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity FROM private.consultation_source_features_v2 c
  WHERE c.import_id=v_import_id AND c.generation=cfg.generation AND c.fingerprint=fp
   AND (p_filters IS NULL OR private.consultation_matches_v2(c.body,c.categories,c.state,c.needs_review,p_filters));
 END IF;
 IF p_filters IS NULL OR coalesce(p_filters->>'population','original')='replacement' THEN
 RETURN QUERY SELECT true,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity
 FROM private.consultation_authorized_features_v2('general_lot',p_batch_id,NULL,NULL,coalesce(p_filters,'{"population":"replacement"}')) c
 WHERE EXISTS(SELECT 1 FROM private.external_packaging_decisions d WHERE d.import_id=v_import_id AND d.action='missing'
 AND (d.piece_id=c.piece_id OR d.root_piece_id=c.piece_id));
 END IF;
END $f$;
CREATE FUNCTION private.consultation_summary_v2(p_kind text,p_id uuid,p_missing boolean DEFAULT false) RETURNS jsonb
 LANGUAGE sql STABLE SET search_path=pg_catalog AS $f$
 WITH features AS MATERIALIZED (
  SELECT c.is_replacement replacement,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity
  FROM private.consultation_authorized_features_v2(p_kind,p_id) c WHERE NOT p_missing
  UNION ALL SELECT * FROM private.consultation_missing_features_v2(p_id) WHERE p_missing
 ), populations AS (SELECT false replacement UNION ALL SELECT true)
 SELECT jsonb_object_agg(CASE WHEN pop.replacement THEN 'replacement' ELSE 'original' END,
 jsonb_build_object('quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement),0),
 'records',(SELECT count(*) FROM features f WHERE f.replacement=pop.replacement),
 'special_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement AND cardinality(f.categories)>0),0),
 'special_pending_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement AND cardinality(f.categories)>0 AND f.state<>'completed'),0),
 'review_records',(SELECT count(*) FROM features f WHERE f.replacement=pop.replacement AND f.needs_review),
 'invalid_quantity_records',(SELECT count(*) FROM features f WHERE f.replacement=pop.replacement AND f.invalid_quantity),
 'original_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE NOT f.replacement),0),
 'replacement_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement),0),
 'categories',(SELECT jsonb_object_agg(code,coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement
  AND (code=ANY(f.categories) OR code='large' AND f.categories&&ARRAY['painel_grande','dimensao_especial'])),0))
  FROM unnest(ARRAY['tamburato','sorrento','pivotante','gallardo','maranello','regua','paileo','painel_edi','mao_amiga','large','joinery']) code)))
 FROM populations pop
$f$;

CREATE FUNCTION public.get_order_consultation_summary_v2(p_kind text,p_target_id uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
DECLARE context jsonb; version jsonb; official jsonb; missing jsonb; denied boolean:=false; all_summary jsonb;
BEGIN
 context:=private.consultation_context_v2(p_kind,p_target_id);
 version:=public.get_order_consultation_revision_v2(p_kind,p_target_id);
 IF context IS NULL THEN RETURN version; END IF;
 all_summary:=private.consultation_summary_v2(p_kind,p_target_id,false);
 IF p_kind='general_lot' THEN
  BEGIN
   official:=private.consultation_official_info_v2(p_target_id);
   IF official IS NOT NULL THEN missing:=private.consultation_summary_v2(p_kind,p_target_id,true);
    IF (missing->'original'->>'records')::bigint IS DISTINCT FROM (official->>'source_item_count')::bigint
     OR (missing->'original'->>'quantity')::numeric IS DISTINCT FROM (official->>'source_quantity_total')::numeric
    THEN RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE' USING errcode='22023'; END IF;
   END IF;
  EXCEPTION WHEN insufficient_privilege THEN denied:=true;
  END;
 END IF;
 -- One SQL statement snapshot covers context, counts, official file and revision.
 RETURN version||jsonb_build_object('as_of',statement_timestamp(),'context',context,
 'summary_by_population',all_summary,'missing_summary_by_population',missing,
 'documented_missing_quantity',coalesce((context->'record'->>'documented_missing_parts')::bigint,0),
 'official_import',official,'missing_access_denied',denied);
END $f$;

CREATE FUNCTION public.list_order_consultation_pieces_v2(p_kind text,p_target_id uuid,p_revision text,p_after uuid DEFAULT NULL,p_limit integer DEFAULT 50,p_filters jsonb DEFAULT '{}',p_include_totals boolean DEFAULT true) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
DECLARE version jsonb; data jsonb; n bigint; q numeric; has_more boolean; next uuid;
BEGIN
 version:=public.get_order_consultation_revision_v2(p_kind,p_target_id);
 IF version->>'revision' IS DISTINCT FROM p_revision OR (version->>'found')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSULTATION_REVISION_CHANGED' USING errcode='40001'; END IF;
 IF p_limit NOT BETWEEN 1 AND 100 OR p_limit IS NULL THEN RAISE EXCEPTION 'CONSULTATION_PAGE_INVALID' USING errcode='22023'; END IF;
 WITH page_ids AS MATERIALIZED (
  SELECT p.piece_id FROM private.consultation_authorized_features_v2(p_kind,p_target_id,p_after,p_limit+1,p_filters) p
 ), page AS MATERIALIZED (
  SELECT p.piece_id,p.body FROM private.consultation_physical_rows_v2(p_kind,p_target_id,
   coalesce((SELECT array_agg(wanted.piece_id) FROM page_ids wanted),'{}'::uuid[])) p
 ), numbered AS (SELECT *,row_number() OVER(ORDER BY piece_id) pos FROM page)
 SELECT coalesce(jsonb_agg(body ORDER BY piece_id) FILTER(WHERE pos<=p_limit),'[]'),count(*)>p_limit,
 (array_agg(piece_id ORDER BY piece_id) FILTER(WHERE pos<=p_limit))[p_limit] INTO data,has_more,next FROM numbered;
 IF p_include_totals THEN
  SELECT count(*),coalesce(sum(c.quantity),0) INTO n,q FROM private.consultation_authorized_features_v2(p_kind,p_target_id,NULL,NULL,p_filters) c;
 END IF;
 RETURN version||jsonb_build_object('rows',data,'has_more',has_more,'next_after',CASE WHEN has_more THEN next END,'filtered_records',n,'filtered_quantity',q);
END $f$;

CREATE FUNCTION public.list_order_consultation_missing_v2(p_batch_id uuid,p_revision text,p_after text DEFAULT NULL,p_limit integer DEFAULT 50,p_filters jsonb DEFAULT '{}',p_include_totals boolean DEFAULT true) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $f$
DECLARE version jsonb; data jsonb; n bigint; q numeric; has_more boolean; next text;
BEGIN
 version:=public.get_order_consultation_revision_v2('general_lot',p_batch_id);
 IF version->>'revision' IS DISTINCT FROM p_revision OR (version->>'found')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'CONSULTATION_REVISION_CHANGED' USING errcode='40001'; END IF;
 IF p_limit NOT BETWEEN 1 AND 100 OR p_limit IS NULL OR (p_after IS NOT NULL AND p_after!~'^(source:[0-9]{10}|replacement:[0-9a-f-]{36})$') THEN RAISE EXCEPTION 'CONSULTATION_PAGE_INVALID' USING errcode='22023'; END IF;
 WITH page AS MATERIALIZED(SELECT * FROM private.consultation_missing_rows_v2(p_batch_id,p_after,p_limit+1,p_filters)),
 numbered AS(SELECT *,row_number() OVER(ORDER BY row_key) pos FROM page)
 SELECT coalesce(jsonb_agg(body ORDER BY row_key) FILTER(WHERE pos<=p_limit),'[]'),count(*)>p_limit,
 (array_agg(row_key ORDER BY row_key) FILTER(WHERE pos<=p_limit))[p_limit] INTO data,has_more,next FROM numbered;
 IF p_include_totals THEN
  SELECT count(*),coalesce(sum(m.quantity),0) INTO n,q FROM private.consultation_missing_features_v2(p_batch_id,p_filters) m;
 END IF;
 RETURN version||jsonb_build_object('rows',data,'has_more',has_more,'next_after',CASE WHEN has_more THEN next END,'filtered_records',n,'filtered_quantity',q);
END $f$;

-- The baseline's existing (batch,lot) and (lot) indexes sort every matching row
-- before UUID pagination. These partial indexes match the new bounded keyset.
CREATE INDEX consultation_batch_cursor_v2_idx ON public.production_pieces(pcp_import_batch_id,id) WHERE is_active IS TRUE;
CREATE INDEX consultation_null_batch_cursor_v2_idx ON public.production_pieces(id) WHERE is_active IS TRUE AND pcp_import_batch_id IS NULL;
CREATE INDEX consultation_null_order_cursor_v2_idx ON public.production_pieces(id) WHERE is_active IS TRUE AND production_order_id IS NULL;
CREATE INDEX consultation_lot_cursor_v2_idx ON public.production_pieces(lot_id,id) WHERE is_active IS TRUE;
CREATE INDEX consultation_order_cursor_v2_idx ON public.production_pieces(production_order_id,id) WHERE is_active IS TRUE;
CREATE INDEX consultation_source_cursor_v2_idx ON private.external_packaging_decisions(import_id,source_row,piece_id) WHERE source_row IS NOT NULL;

DO $acl$
DECLARE fn regprocedure;
BEGIN
 FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE p.proname IN('consultation_fold_v2','consultation_step_v2','consultation_features_v2','consultation_measures_v2','consultation_matches_v2','consultation_context_v2',
 'consultation_feature_query_v2','consultation_feature_page_v2','consultation_authorized_features_v2','consultation_target_exists_v2','consultation_missing_features_v2','consultation_physical_rows_v2','consultation_official_info_v2','consultation_missing_rows_v2','consultation_summary_v2',
 'get_order_consultation_revision_v2','get_order_consultation_summary_v2','list_order_consultation_pieces_v2','list_order_consultation_missing_v2')
 AND n.nspname IN('private','public') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',fn);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',fn);
 END LOOP;
END $acl$;
NOTIFY pgrst,'reload schema';

-- SOURCE 20261030033016_consultation_zero_source_projection_v2.sql
-- A valid official header-only file still needs a completed source projection
-- head. Preserve generation, features, industrial effects, owner and exact ACL.

SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $zero_source_head$
DECLARE item record; proc pg_catalog.pg_proc; prior jsonb; body text; definition text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
('private.activate_consultation_paging_v2()','83cdf5f57fbf9a4fbf3ae8b73cad96fc','672f8e4e462f5315e7312a081392ae4e',$needle_0$ UPDATE private.consultation_paging_config_v2 SET enabled=true WHERE id;$needle_0$,$patch_0$ -- Zero source rows still require a persisted, versioned completion head.
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports i
  WHERE i.is_active AND i.state='completed' AND i.source_kind='official_csv'
  AND NOT EXISTS(SELECT 1 FROM private.consultation_source_heads_v2 h
   WHERE h.import_id=i.id AND h.generation=cfg.generation AND h.fingerprint=i.fingerprint
   AND h.prepared=h.expected AND h.expected=(i.summary->>'source_row_count')::integer
   AND h.declared_quantity=(i.summary->>'declared_missing_quantity')::numeric)) THEN RAISE EXCEPTION 'CONSULTATION_SOURCE_PROJECTION_INCOMPLETE'; END IF;
 UPDATE private.consultation_paging_config_v2 SET enabled=true WHERE id;$patch_0$),
('private.backfill_consultation_sources_v2(integer)','34b71ee533e61f9e646c4b02ad7fb999','bbac59d9ecbc2de75bab0e406f9bc51a',$needle_1$ IF item.id IS NULL THEN RETURN jsonb_build_object('ready',true,'prepared',0,'remaining',0); END IF;$needle_1$,$patch_1$ IF item.id IS NULL THEN
  -- A zero-row source has no feature tuples; the head proves preparation.
  SELECT i.id INTO item FROM private.external_packaging_imports i
  WHERE i.is_active AND i.state='completed' AND i.source_kind='official_csv'
   AND NOT EXISTS(SELECT 1 FROM private.consultation_source_heads_v2 h
   WHERE h.import_id=i.id AND h.generation=cfg.generation AND h.fingerprint=i.fingerprint
   AND h.prepared=h.expected AND h.expected=(i.summary->>'source_row_count')::integer
   AND h.declared_quantity=(i.summary->>'declared_missing_quantity')::numeric)
  ORDER BY i.id LIMIT 1;
  IF item.id IS NULL THEN RETURN jsonb_build_object('ready',true,'prepared',0,'remaining',0); END IF;
 END IF;$patch_1$)
 ) changes(identity,before_md5,after_md5,needle,replacement) LOOP
  SELECT * INTO STRICT proc FROM pg_proc WHERE oid=to_regprocedure(item.identity);
  IF pg_get_userbyid(proc.proowner)<>'postgres' OR NOT proc.prosecdef
   OR proc.proacl::text IS DISTINCT FROM '{postgres=X/postgres}'
   OR proc.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
   OR proc.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql')
   OR proc.prorettype<>'jsonb'::regtype OR proc.proretset OR proc.prokind<>'f'
  THEN RAISE EXCEPTION 'CONSULTATION_ZERO_SOURCE_METADATA_DRIFT: %',item.identity; END IF;
  IF md5(proc.prosrc)=item.after_md5 THEN CONTINUE; END IF;
  IF md5(proc.prosrc)<>item.before_md5 THEN RAISE EXCEPTION 'CONSULTATION_ZERO_SOURCE_SOURCE_DRIFT: %',item.identity; END IF;
  IF length(proc.prosrc)-length(replace(proc.prosrc,item.needle,''))<>length(item.needle) THEN
   RAISE EXCEPTION 'CONSULTATION_ZERO_SOURCE_ANCHOR_DRIFT: %',item.identity; END IF;
  prior:=to_jsonb(proc)-'prosrc';body:=replace(proc.prosrc,item.needle,item.replacement);
  IF md5(body)<>item.after_md5 THEN RAISE EXCEPTION 'CONSULTATION_ZERO_SOURCE_TARGET_DRIFT: %',item.identity; END IF;
  definition:=pg_get_functiondef(proc.oid);
  IF strpos(definition,'$function$'||proc.prosrc||'$function$')=0 THEN RAISE EXCEPTION 'CONSULTATION_ZERO_SOURCE_DEFINITION_DRIFT'; END IF;
  EXECUTE replace(definition,'$function$'||proc.prosrc||'$function$','$function$'||body||'$function$');
  IF (SELECT md5(p.prosrc)<>item.after_md5 OR (to_jsonb(p)-'prosrc') IS DISTINCT FROM prior FROM pg_proc p WHERE p.oid=proc.oid)
  THEN RAISE EXCEPTION 'CONSULTATION_ZERO_SOURCE_VERIFICATION_FAILED: %',item.identity; END IF;
 END LOOP;
END $zero_source_head$;

-- SOURCE 20261030034415_durable_worker_principal_dependencies_v1.sql

-- Additive repair for real headless consumers. Browser Auth retains precedence;
-- no JWT setting, request role or user-supplied principal is manufactured.
DO $principal_dependencies$
DECLARE saved jsonb; functions jsonb:='[]'; after_functions jsonb:='[]'; item record; before_def text;
 before_metadata jsonb; current_metadata jsonb; replacement text; before_view text; after_view text;
 view_metadata jsonb; revised jsonb; entry jsonb; actual_hash text; slot integer;
BEGIN
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
  OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_BASELINE_DRIFT'; END IF;
 -- Block new canonical checkpoints while this atomic dependency graph changes.
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 saved:=(SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE);
 FOR item IN SELECT * FROM (VALUES
  ('private.ws_matches_in_sector(uuid,text,jsonb)','4fb2b9d34beab8ef8debd73e879a36fe'),
  ('private.sector_is_admin()','17ed9c5caee1bdc0ea8a19a82fba5a68'),
  ('private.sector_legacy_current_profile_has_global_cell_access()','6814d91f0bd38fa500c573d0dce737e7'),
  ('private.file_job_actor_v1()','e244278271863ece47c0c1f9784ea367'),
  ('private.file_job_sector_v1()','e6792e1b6484d94e9460ee2b7a8c485c')) targets(identity,expected_hash) LOOP
  SELECT pg_get_functiondef(p.oid),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,
   'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof)
  INTO before_def,before_metadata FROM pg_proc p WHERE p.oid=to_regprocedure(item.identity);
  IF md5(before_def) IS DISTINCT FROM item.expected_hash OR before_metadata->>'owner'<>'postgres' THEN
   RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_FUNCTION_DRIFT: %',item.identity; END IF;
  functions:=functions||jsonb_build_array(jsonb_build_object('identity',item.identity,'definition',before_def,'body_hash',md5(before_def),'metadata',before_metadata));
 END LOOP;
 SELECT pg_get_viewdef(c.oid,true),jsonb_build_object('owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'options',c.reloptions)
 INTO before_view,view_metadata FROM pg_class c WHERE c.oid='private.ws_authorized_ownership_v2'::regclass;
 IF md5(before_view) IS DISTINCT FROM '24afd3e8c462486e3238c284a36619f8' OR view_metadata->>'owner'<>'postgres' THEN
  RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_VIEW_DRIFT'; END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
 VALUES('worker_principal_dependencies_v1',jsonb_build_object('status_contract',saved,'functions',functions,
  'view',jsonb_build_object('identity','private.ws_authorized_ownership_v2','definition',before_view,'body_hash',md5(before_view),'metadata',view_metadata)));
 FOR entry IN SELECT value FROM jsonb_array_elements(functions) LOOP
  replacement:=entry->>'definition';
  IF entry->>'identity'='private.file_job_actor_v1()' THEN
   replacement:=replace(replacement,'SELECT coalesce((SELECT j.created_by','SELECT CASE WHEN auth.uid() IS NOT NULL THEN auth.uid() ELSE (SELECT j.created_by');
   replacement:=replace(replacement,'private.file_job_context_trusted_v1()),auth.uid())','private.file_job_context_trusted_v1()) END');
  ELSIF entry->>'identity'='private.file_job_sector_v1()' THEN
   replacement:=replace(replacement,'WHERE c.txid=txid_current()','WHERE auth.uid() IS NULL AND c.txid=txid_current()');
  ELSE replacement:=replace(replacement,'auth.uid()','private.file_job_actor_v1()'); END IF;
  IF replacement=entry->>'definition' THEN RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_REWRITE_MISSING: %',entry->>'identity'; END IF;
  EXECUTE replacement;
  SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,
   'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof)
  INTO current_metadata FROM pg_proc p WHERE p.oid=to_regprocedure(entry->>'identity');
  IF current_metadata IS DISTINCT FROM entry->'metadata' THEN RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_METADATA_CHANGED'; END IF;
  after_functions:=after_functions||jsonb_build_array(jsonb_build_object('identity',entry->>'identity','body_hash',md5(pg_get_functiondef(to_regprocedure(entry->>'identity'))),'metadata',current_metadata));
 END LOOP;
 after_view:=replace(before_view,'auth.uid()','private.file_job_actor_v1()');
 IF after_view=before_view THEN RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_VIEW_REWRITE_MISSING'; END IF;
 EXECUTE 'CREATE OR REPLACE VIEW private.ws_authorized_ownership_v2 WITH(security_barrier=true,security_invoker=false) AS '||after_view;
 SELECT jsonb_build_object('owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'options',c.reloptions)
 INTO current_metadata FROM pg_class c WHERE c.oid='private.ws_authorized_ownership_v2'::regclass;
 IF current_metadata IS DISTINCT FROM view_metadata THEN RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_VIEW_METADATA_CHANGED'; END IF;
 -- Refresh only these sealed dependency body hashes. Envelope, policy and table
 -- authority remain untouched and are revalidated by both real validators.
 SELECT jsonb_agg(CASE WHEN updated.value IS NOT NULL THEN jsonb_set(old.value,'{body_md5}',updated.value->'body_hash') ELSE old.value END ORDER BY old.ordinality)
 INTO revised FROM jsonb_array_elements(saved->'contract'->'functions') WITH ORDINALITY old(value,ordinality)
 LEFT JOIN LATERAL (SELECT value FROM jsonb_array_elements(after_functions) WHERE value->>'identity'=old.value->>'signature') updated ON true;
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',revised) WHERE singleton;
 SELECT jsonb_agg(CASE WHEN value->>'name'='private.ws_authorized_ownership_v2' THEN jsonb_set(value,'{body_md5}',to_jsonb(md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass,true)))) ELSE value END ORDER BY ordinality)
 INTO revised FROM jsonb_array_elements(saved->'contract'->'views') WITH ORDINALITY;
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{views}',revised) WHERE singleton;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
  OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'FILE_JOB_DEPENDENCY_POSTFLIGHT_FAILED'; END IF;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=jsonb_build_object(
  'status_contract',(SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton),'functions',after_functions,
  'view',jsonb_build_object('identity','private.ws_authorized_ownership_v2','body_hash',md5(pg_get_viewdef('private.ws_authorized_ownership_v2'::regclass,true)),'metadata',view_metadata))
 WHERE name='worker_principal_dependencies_v1';
END $principal_dependencies$;

-- SOURCE 20261030035611_durable_job_audit_history_v1.sql

-- Authoritative event history has no browser write path. The existing audit
-- projection is useful to admins, but its own-auth INSERT policy alone cannot
-- authenticate worker events or retain a deleted author's foreign key.
CREATE TABLE private.file_job_events_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 job_id uuid NOT NULL REFERENCES private.file_jobs_v1(id),
 event_type text NOT NULL CHECK(event_type IN('checkpoint_failed','explicit_stop','completed')),
 event_actor_id uuid NOT NULL,job_actor_id uuid NOT NULL,sector_id uuid NOT NULL,batch_id uuid NOT NULL,
 kind text NOT NULL,state text NOT NULL,phase text NOT NULL,execution_token bigint NOT NULL,
 processed integer NOT NULL,total integer NOT NULL,attempts integer NOT NULL,consecutive_failures integer NOT NULL,
 error_code text,previous_state text,previous_error_code text,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(error_code IS NULL OR error_code ~ '^[A-Z0-9_]{1,32}$'),
 CHECK(previous_error_code IS NULL OR previous_error_code ~ '^[A-Z0-9_]{1,32}$')
);
CREATE INDEX file_job_events_v1_job_history ON private.file_job_events_v1(job_id,event_sequence);
ALTER TABLE private.file_job_events_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.file_job_events_v1 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE private.file_job_events_v1_event_sequence_seq FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.file_job_append_event_v1(p_job uuid,p_event text,p_previous_state text DEFAULT NULL,p_previous_error text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE job private.file_jobs_v1; event private.file_job_events_v1; actor uuid; audit_user uuid; body jsonb;
BEGIN
 IF p_event NOT IN('checkpoint_failed','explicit_stop','completed') OR NOT private.file_job_context_trusted_v1()
  OR NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid='private.file_job_events_v1'::regclass AND pg_get_userbyid(c.relowner)='postgres'
   AND c.relrowsecurity AND NOT c.relforcerowsecurity AND NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid)
   AND NOT(has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    OR has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    OR has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))) THEN
  RAISE EXCEPTION 'FILE_JOB_EVENT_CONTRACT_DRIFT' USING errcode='55000'; END IF;
 SELECT * INTO job FROM private.file_jobs_v1 WHERE id=p_job FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FILE_JOB_EVENT_JOB_REQUIRED' USING errcode='55000'; END IF;
 IF p_event='completed' AND job.state<>'completed'
  OR p_event='checkpoint_failed' AND (job.state NOT IN('recoverable','failed','stopped','conflict') OR job.last_error_code IS NULL)
  OR p_event='explicit_stop' AND (job.state<>'stopped' OR job.last_error_code IS DISTINCT FROM 'USER_STOPPED') THEN
  RAISE EXCEPTION 'FILE_JOB_EVENT_STATE_MISMATCH' USING errcode='55000'; END IF;
 actor:=CASE WHEN p_event='explicit_stop' THEN auth.uid() ELSE job.created_by END;
 IF actor IS NULL THEN RAISE EXCEPTION 'FILE_JOB_EVENT_ACTOR_REQUIRED' USING errcode='42501'; END IF;
 INSERT INTO private.file_job_events_v1(job_id,event_type,event_actor_id,job_actor_id,sector_id,batch_id,kind,state,phase,
  execution_token,processed,total,attempts,consecutive_failures,error_code,previous_state,previous_error_code)
 VALUES(job.id,p_event,actor,job.created_by,job.sector_id,job.batch_id,job.kind,job.state,job.phase,
  job.execution_token,job.processed,job.total,job.attempts,job.consecutive_failures,job.last_error_code,p_previous_state,p_previous_error)
 RETURNING * INTO event;
 body:=jsonb_build_object('file_job_event_id',event.id,'job_id',event.job_id,'event',event.event_type,
  'event_actor_id',event.event_actor_id,'job_actor_id',event.job_actor_id,'sector_id',event.sector_id,'batch_id',event.batch_id,
  'kind',event.kind,'state',event.state,'phase',event.phase,'execution_token',event.execution_token::text,
  'processed',event.processed,'total',event.total,'attempts',event.attempts,'consecutive_failures',event.consecutive_failures,
  'error_code',event.error_code,'previous_state',event.previous_state,'previous_error_code',event.previous_error_code,'occurred_at',event.occurred_at);
 -- A deleted Auth author is retained in the private immutable event, while the
 -- established audit FK correctly receives NULL. Deleted sectors retain their
 -- event identity and do not force recreation of operational sector records.
 SELECT id INTO audit_user FROM auth.users WHERE id=actor;
 IF EXISTS(SELECT 1 FROM public.sectors WHERE id=job.sector_id) THEN
  INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
  VALUES('system_audit_logs',event.id::text,job.sector_id,'linked'); END IF;
 INSERT INTO public.system_audit_logs(id,user_id,action,entity,entity_id,metadata,success,created_at)
 VALUES(event.id,audit_user,'file_job.'||p_event,'promob_import_batches',job.batch_id::text,body,p_event<>'checkpoint_failed',event.occurred_at);
END $fn$;
REVOKE ALL ON FUNCTION private.file_job_append_event_v1(uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;

DO $audit_history$
DECLARE functions jsonb:='[]'; after_functions jsonb:='[]'; item record; definition text; metadata jsonb; rewritten text;
 old_fragment text; new_fragment text; table_metadata jsonb; slot integer;
BEGIN
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
  OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'FILE_JOB_AUDIT_BASELINE_DRIFT'; END IF;
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 FOR item IN SELECT * FROM (VALUES('private.process_file_job_v1()','12a8447b13b250443ceb991823977b03'),
  ('public.stop_file_job_v1(uuid)','8911f732990e2a900b5b18d7e120225c')) targets(identity,expected_hash) LOOP
  SELECT pg_get_functiondef(p.oid),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,
   'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof)
  INTO definition,metadata FROM pg_proc p WHERE p.oid=to_regprocedure(item.identity);
  IF md5(definition) IS DISTINCT FROM item.expected_hash OR metadata->>'owner'<>'postgres' THEN
   RAISE EXCEPTION 'FILE_JOB_AUDIT_FUNCTION_DRIFT: %',item.identity; END IF;
  functions:=functions||jsonb_build_array(jsonb_build_object('identity',item.identity,'definition',definition,'body_hash',md5(definition),'metadata',metadata));
  IF item.identity='private.process_file_job_v1()' THEN
   old_fragment:=E'   next_attempt_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=job.id AND execution_token=job.execution_token;\n EXCEPTION';
   new_fragment:=E'   next_attempt_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=job.id AND execution_token=job.execution_token;\n  IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE id=job.id AND state=\'completed\') THEN\n   PERFORM private.file_job_append_event_v1(job.id,\'completed\'); END IF;\n EXCEPTION';
   rewritten:=replace(definition,old_fragment,new_fragment);
   IF rewritten=definition THEN RAISE EXCEPTION 'FILE_JOB_AUDIT_COMPLETION_ANCHOR_MISSING'; END IF;
   old_fragment:=E'   updated_at=clock_timestamp() WHERE id=job.id AND execution_token=job.execution_token;\n END;';
   new_fragment:=E'   updated_at=clock_timestamp() WHERE id=job.id AND execution_token=job.execution_token;\n  PERFORM private.file_job_append_event_v1(job.id,\'checkpoint_failed\');\n END;';
   definition:=rewritten;rewritten:=replace(definition,old_fragment,new_fragment);
   IF rewritten=definition THEN RAISE EXCEPTION 'FILE_JOB_AUDIT_FAILURE_ANCHOR_MISSING'; END IF;
  ELSE
   old_fragment:=E' RETURN private.file_job_receipt_v1(job.id);\nEND';
   new_fragment:=E' PERFORM private.file_job_append_event_v1(job.id,\'explicit_stop\',job.state,job.last_error_code);\n RETURN private.file_job_receipt_v1(job.id);\nEND';
   rewritten:=replace(definition,old_fragment,new_fragment);
   IF rewritten=definition THEN RAISE EXCEPTION 'FILE_JOB_AUDIT_STOP_ANCHOR_MISSING'; END IF;
  END IF;
  EXECUTE rewritten;
  SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,
   'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof)
  INTO metadata FROM pg_proc p WHERE p.oid=to_regprocedure(item.identity);
  IF metadata IS DISTINCT FROM (SELECT value->'metadata' FROM jsonb_array_elements(functions) WHERE value->>'identity'=item.identity) THEN
   RAISE EXCEPTION 'FILE_JOB_AUDIT_METADATA_CHANGED'; END IF;
  after_functions:=after_functions||jsonb_build_array(jsonb_build_object('identity',item.identity,'body_hash',md5(pg_get_functiondef(to_regprocedure(item.identity))),'metadata',metadata));
 END LOOP;
 SELECT jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,
  'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof)
 INTO metadata FROM pg_proc p WHERE p.oid='private.file_job_append_event_v1(uuid,text,text,text)'::regprocedure;
 after_functions:=after_functions||jsonb_build_array(jsonb_build_object('identity','private.file_job_append_event_v1(uuid,text,text,text)',
  'body_hash',md5(pg_get_functiondef('private.file_job_append_event_v1(uuid,text,text,text)'::regprocedure)),'metadata',metadata));
 SELECT jsonb_build_object('owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'rls',c.relrowsecurity,'forced',c.relforcerowsecurity,
  'policies',(SELECT count(*) FROM pg_policy p WHERE p.polrelid=c.oid)) INTO table_metadata FROM pg_class c WHERE c.oid='private.file_job_events_v1'::regclass;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot,after_snapshot)
 VALUES('worker_job_audit_history_v1',jsonb_build_object('functions',functions),jsonb_build_object('functions',after_functions,'event_table',table_metadata));
END $audit_history$;

-- SOURCE 20261030132926_consultation_parent_reads_v2.sql
-- Read shared parent DTOs once for an explicitly bounded physical page.
-- Public RLS, explicit workspace checks, DTO keys and the unbounded path remain.

SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $parent_reads$
DECLARE proc pg_catalog.pg_proc; prior jsonb; body text:=$new_body$
BEGIN
 IF p_piece_ids IS NULL THEN
  RETURN QUERY EXECUTE $legacy$ SELECT p.id,jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot,'pcp_item',CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END) || jsonb_build_object(
 'machining_code',coalesce(nullif(btrim(p.machining_side_a),''),nullif(btrim(p.machining_side_b),'')),
 'environment',coalesce(nullif(p.environment_name,''),p.environment),
 'order_number',coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number),
 'lot_code',coalesce(nullif(p.lot_code,''),l.lot_code),
 'general_lot_code',coalesce(nullif(p.general_lot_code,''),l.general_lot_code,b.general_lot_code),
 'customer_name',coalesce(nullif(p.customer_name,''),o.customer_name,l.customer_name),
 'pcp_import_batch_id',coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id))
 FROM public.production_pieces p LEFT JOIN public.production_lots l ON l.id=p.lot_id
 LEFT JOIN public.production_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 LEFT JOIN public.promob_import_batches b ON b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id)
 LEFT JOIN public.production_lot_items item ON item.id=p.legacy_production_lot_item_id
 WHERE p.is_active IS TRUE AND ($3 IS NULL OR p.id=ANY($3)) AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND CASE $1 WHEN 'general_lot' THEN p.pcp_import_batch_id=$2 OR p.pcp_import_batch_id IS NULL AND l.pcp_import_batch_id=$2
 WHEN 'lot' THEN p.lot_id=$2 WHEN 'order' THEN p.production_order_id=$2 OR p.production_order_id IS NULL AND coalesce(l.production_order_id,l.order_id)=$2 ELSE false END
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))
$legacy$ USING p_kind,p_id,p_piece_ids;
  RETURN;
 END IF;
 RETURN QUERY EXECUTE $query$WITH selected_pieces AS MATERIALIZED (
 SELECT p.* FROM public.production_pieces p WHERE p.is_active IS TRUE
 AND ($3 IS NULL OR p.id=ANY($3))
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))
),
selected_lots AS MATERIALIZED (
 SELECT l.* FROM public.production_lots l WHERE l.id IN(SELECT p.lot_id FROM selected_pieces p)
),
selected_orders AS MATERIALIZED (
 SELECT o.* FROM public.production_orders o WHERE o.id IN(SELECT coalesce(p.production_order_id,l.production_order_id,l.order_id) FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id)
),
selected_batches AS MATERIALIZED (
 SELECT b.* FROM public.promob_import_batches b WHERE b.id IN(SELECT coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id) FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id)
),
selected_items AS MATERIALIZED (
 SELECT item.* FROM public.production_lot_items item WHERE item.id IN(SELECT p.legacy_production_lot_item_id FROM selected_pieces p)
)
 SELECT p.id,jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot,'pcp_item',CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END) || jsonb_build_object(
 'machining_code',coalesce(nullif(btrim(p.machining_side_a),''),nullif(btrim(p.machining_side_b),'')),
 'environment',coalesce(nullif(p.environment_name,''),p.environment),
 'order_number',coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number),
 'lot_code',coalesce(nullif(p.lot_code,''),l.lot_code),
 'general_lot_code',coalesce(nullif(p.general_lot_code,''),l.general_lot_code,b.general_lot_code),
 'customer_name',coalesce(nullif(p.customer_name,''),o.customer_name,l.customer_name),
 'pcp_import_batch_id',coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id))

 FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id
 LEFT JOIN selected_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 LEFT JOIN selected_batches b ON b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id)
 LEFT JOIN selected_items item ON item.id=p.legacy_production_lot_item_id
 WHERE p.is_active IS TRUE AND ($3 IS NULL OR p.id=ANY($3)) AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND CASE $1 WHEN 'general_lot' THEN p.pcp_import_batch_id=$2 OR p.pcp_import_batch_id IS NULL AND l.pcp_import_batch_id=$2
 WHEN 'lot' THEN p.lot_id=$2 WHEN 'order' THEN p.production_order_id=$2 OR p.production_order_id IS NULL AND coalesce(l.production_order_id,l.order_id)=$2 ELSE false END
 AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p))
$query$ USING p_kind,p_id,p_piece_ids;
END
$new_body$; definition text;
BEGIN
 SELECT * INTO STRICT proc FROM pg_proc WHERE oid=to_regprocedure('private.consultation_physical_rows_v2(text,uuid,uuid[])');
 IF pg_get_userbyid(proc.proowner)<>'postgres' OR proc.prosecdef OR proc.provolatile<>'s'
 OR proc.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
 OR proc.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
 OR proc.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql')
 OR NOT proc.proretset OR pg_get_function_result(proc.oid)<>'TABLE(piece_id uuid, body jsonb)'
 THEN RAISE EXCEPTION 'CONSULTATION_PARENT_READ_METADATA_DRIFT'; END IF;
 IF md5(proc.prosrc)='8df16fd0ea5c206469a7f7d3bca62eb7' THEN RETURN; END IF;
 IF md5(proc.prosrc)<>'2432dd664f411600a41072fce6cc1082' THEN RAISE EXCEPTION 'CONSULTATION_PARENT_READ_SOURCE_DRIFT'; END IF;
 IF md5(body)<>'8df16fd0ea5c206469a7f7d3bca62eb7' THEN RAISE EXCEPTION 'CONSULTATION_PARENT_READ_TARGET_DRIFT'; END IF;
 prior:=to_jsonb(proc)-'prosrc';definition:=pg_get_functiondef(proc.oid);
 IF strpos(definition,'$function$'||proc.prosrc||'$function$')=0 THEN RAISE EXCEPTION 'CONSULTATION_PARENT_READ_DEFINITION_DRIFT'; END IF;
 EXECUTE replace(definition,'$function$'||proc.prosrc||'$function$','$function$'||body||'$function$');
 IF (SELECT md5(p.prosrc)<>'8df16fd0ea5c206469a7f7d3bca62eb7' OR (to_jsonb(p)-'prosrc') IS DISTINCT FROM prior FROM pg_proc p WHERE p.oid=proc.oid)
 THEN RAISE EXCEPTION 'CONSULTATION_PARENT_READ_VERIFICATION_FAILED'; END IF;
END $parent_reads$;

-- SOURCE 20261030133315_consultation_workspace_predicate_v2.sql
-- Keep every public RLS policy. A point metadata proof only suppresses the
-- equivalent extra workspace predicate; any drift retains the original check.
-- This changes no actor claims, scope GUC, projection data, revision or flags.

SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $guard_existing_proof$
DECLARE p pg_catalog.pg_proc;
BEGIN
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure('private.consultation_piece_workspace_proven_v2()');
 IF FOUND AND (md5(p.prosrc)<>'e1ae6a1ee7a37ba9daacb41d5a9a1b1e' OR pg_get_userbyid(p.proowner)<>'postgres'
 OR p.prosecdef OR p.provolatile<>'s' OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
 OR p.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
 OR p.prorettype<>'boolean'::regtype OR p.proretset) THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_PROOF_DRIFT'; END IF;
END $guard_existing_proof$;
CREATE OR REPLACE FUNCTION private.consultation_piece_workspace_proven_v2() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $proof$
BEGIN
 -- A caller input or cached actor never establishes this proof. Keep the real
 -- public-table RLS in force; this only avoids repeating an equivalent check.
 IF current_user<>'authenticated'
 OR NOT row_security_active('public.production_pieces'::regclass)
 OR NOT has_table_privilege(current_user,'public.production_pieces','SELECT')
 OR NOT has_table_privilege(current_user,to_regclass('private.ws_authorized_ownership_v2'),'SELECT')
 OR NOT has_table_privilege(current_user,to_regclass('private.ws_authorized_unowned_v2'),'SELECT')
 THEN RETURN false; END IF;
 IF NOT coalesce((SELECT c.relrowsecurity AND pg_get_userbyid(c.relowner)='postgres'
 FROM pg_class c WHERE c.oid='public.production_pieces'::regclass),false)
 OR NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid='public.production_pieces'::regclass
 AND p.polname='workspace_selected_read' AND NOT p.polpermissive AND p.polcmd='r'
 AND p.polroles=ARRAY[(SELECT oid FROM pg_roles WHERE rolname='authenticated')]::oid[]
 AND p.polwithcheck IS NULL AND md5(pg_get_expr(p.polqual,p.polrelid))='f5b4b1199e7325c018d93965a87f993b')
 OR NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=to_regclass('private.ws_ownership')
 AND c.contype='p' AND NOT c.condeferrable AND c.convalidated
 AND pg_get_constraintdef(c.oid)='PRIMARY KEY (relation_name, resource_id)')
 OR EXISTS(SELECT 1 FROM (VALUES
('private.ws_authorized_ownership_v2','8efa08ac8e8859a4cfe16c69e08c3bd7','{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=r/postgres}'),
('private.ws_authorized_unowned_v2','6f3e3c496d3cd6bf1d89d2953c283bf7','{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=r/postgres}')
 ) expected(identity,source_md5,acl) LEFT JOIN pg_class c ON c.oid=to_regclass(expected.identity)
 WHERE c.oid IS NULL OR c.relkind<>'v' OR pg_get_userbyid(c.relowner)<>'postgres'
 OR c.reloptions IS DISTINCT FROM ARRAY['security_barrier=true','security_invoker=false']::text[]
 OR (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(c.relacl) x) IS DISTINCT FROM
 (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(expected.acl::aclitem[]) x)
 OR md5(pg_get_viewdef(c.oid))<>expected.source_md5)
 OR EXISTS(SELECT 1 FROM (VALUES
('private.sector_is_admin()','0ac32eb1efc30d0b4f6cac4714b6d011','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','sql'),
('private.sector_can_read(uuid)','c7d62a202e7d73cb408fe3380ceb2699','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','sql'),
('private.ws_requested_sector()','3cc1b6b86cdf27afea9b6b537fcaa0a9','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','plpgsql'),
('private.ws_matches_in_sector(uuid,text,jsonb)','37db56c663b5bbb8fc68a82b34de25db','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','plpgsql'),
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres}','sql'),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres}','sql'),
('auth.uid()','cdef18c69c4f4cbbced2eaf81e628b49','supabase_auth_admin',false,'s',NULL::text[],'{=X/supabase_auth_admin,supabase_auth_admin=X/supabase_auth_admin,dashboard_user=X/supabase_auth_admin}','sql'),
('auth.role()','f31486fed08a7402e89d4aa71b0ad273','supabase_auth_admin',false,'s',NULL::text[],'{=X/supabase_auth_admin,supabase_auth_admin=X/supabase_auth_admin,dashboard_user=X/supabase_auth_admin}','sql')
 ) expected(identity,source_md5,owner,definer,volatility,config,acl,language)
 LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected.identity)
 LEFT JOIN pg_language l ON l.oid=p.prolang
 WHERE p.oid IS NULL OR md5(p.prosrc)<>expected.source_md5
 OR pg_get_userbyid(p.proowner)<>expected.owner OR p.prosecdef<>expected.definer
 OR p.provolatile::text<>expected.volatility OR p.proconfig IS DISTINCT FROM expected.config
 OR (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(p.proacl) x) IS DISTINCT FROM
 (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(expected.acl::aclitem[]) x)
 OR l.lanname<>expected.language OR p.proisstrict OR p.proretset OR p.proleakproof
 OR p.proparallel<>'u' OR p.prosupport<>0)
 THEN RETURN false; END IF;
 BEGIN
  RETURN auth.uid() IS NOT NULL AND auth.role()='authenticated' AND private.ws_requested_sector() IS NOT NULL;
 EXCEPTION WHEN data_exception OR insufficient_privilege THEN RETURN false;
 END;
END $proof$;
REVOKE ALL ON FUNCTION private.consultation_piece_workspace_proven_v2() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.consultation_piece_workspace_proven_v2() TO authenticated;
DO $patch_read_bodies$
DECLARE item record; proc pg_catalog.pg_proc; prior jsonb; body text; definition text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
('private.consultation_feature_query_v2(text)','24bc73d53a67e98a4a67cd0da414a53e','aef5f0b9eb6a5f236dc63cdc4c2a856d','i',$body_0$
DECLARE base text:=$query$
 SELECT p.id,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity,c.is_replacement
 FROM public.production_pieces p JOIN private.consultation_piece_features_v2 c ON c.piece_id=p.id
 WHERE __SCOPE__ AND p.is_active IS TRUE
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND p.id>=coalesce($3,'00000000-0000-0000-0000-000000000000'::uuid) AND ($3 IS NULL OR p.id>$3)
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
 AND ($5 IS NULL OR private.consultation_matches_v2(c.filter_body,c.categories,c.state,c.needs_review,$5))
 ORDER BY p.id LIMIT $4
$query$; direct text; legacy text;
BEGIN
 IF p_kind='general_lot' THEN
  direct:='p.pcp_import_batch_id=$2';
  legacy:='p.pcp_import_batch_id IS NULL AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p.lot_id AND l.pcp_import_batch_id=$2)';
 ELSIF p_kind='lot' THEN direct:='p.lot_id=$2';
 ELSIF p_kind='order' THEN
  direct:='p.production_order_id=$2';
  legacy:='p.production_order_id IS NULL AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p.lot_id AND coalesce(l.production_order_id,l.order_id)=$2)';
 ELSE RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 IF legacy IS NULL THEN RETURN replace(base,'__SCOPE__',direct); END IF;
 -- Bound each disjoint branch after its filters, before merging candidates.
 -- A normal cursor click cannot sort/serialize the entire direct batch.
 RETURN 'SELECT * FROM ('||replace(base,'__SCOPE__',direct)||') direct_rows UNION ALL SELECT * FROM ('||
 replace(base,'__SCOPE__',legacy)||') legacy_rows ORDER BY 1 LIMIT $4';
END $body_0$),
('private.consultation_physical_rows_v2(text,uuid,uuid[])','8df16fd0ea5c206469a7f7d3bca62eb7','0974fd32285b397abf34976604705aba','s',$body_1$
BEGIN
 IF p_piece_ids IS NULL THEN
  RETURN QUERY EXECUTE $legacy$ SELECT p.id,jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot,'pcp_item',CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END) || jsonb_build_object(
 'machining_code',coalesce(nullif(btrim(p.machining_side_a),''),nullif(btrim(p.machining_side_b),'')),
 'environment',coalesce(nullif(p.environment_name,''),p.environment),
 'order_number',coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number),
 'lot_code',coalesce(nullif(p.lot_code,''),l.lot_code),
 'general_lot_code',coalesce(nullif(p.general_lot_code,''),l.general_lot_code,b.general_lot_code),
 'customer_name',coalesce(nullif(p.customer_name,''),o.customer_name,l.customer_name),
 'pcp_import_batch_id',coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id))
 FROM public.production_pieces p LEFT JOIN public.production_lots l ON l.id=p.lot_id
 LEFT JOIN public.production_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 LEFT JOIN public.promob_import_batches b ON b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id)
 LEFT JOIN public.production_lot_items item ON item.id=p.legacy_production_lot_item_id
 WHERE p.is_active IS TRUE AND ($3 IS NULL OR p.id=ANY($3)) AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND CASE $1 WHEN 'general_lot' THEN p.pcp_import_batch_id=$2 OR p.pcp_import_batch_id IS NULL AND l.pcp_import_batch_id=$2
 WHEN 'lot' THEN p.lot_id=$2 WHEN 'order' THEN p.production_order_id=$2 OR p.production_order_id IS NULL AND coalesce(l.production_order_id,l.order_id)=$2 ELSE false END
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
$legacy$ USING p_kind,p_id,p_piece_ids;
  RETURN;
 END IF;
 RETURN QUERY EXECUTE $query$WITH selected_pieces AS MATERIALIZED (
 SELECT p.* FROM public.production_pieces p WHERE p.is_active IS TRUE
 AND ($3 IS NULL OR p.id=ANY($3))
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
),
selected_lots AS MATERIALIZED (
 SELECT l.* FROM public.production_lots l WHERE l.id IN(SELECT p.lot_id FROM selected_pieces p)
),
selected_orders AS MATERIALIZED (
 SELECT o.* FROM public.production_orders o WHERE o.id IN(SELECT coalesce(p.production_order_id,l.production_order_id,l.order_id) FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id)
),
selected_batches AS MATERIALIZED (
 SELECT b.* FROM public.promob_import_batches b WHERE b.id IN(SELECT coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id) FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id)
),
selected_items AS MATERIALIZED (
 SELECT item.* FROM public.production_lot_items item WHERE item.id IN(SELECT p.legacy_production_lot_item_id FROM selected_pieces p)
)
 SELECT p.id,jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot,'pcp_item',CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END) || jsonb_build_object(
 'machining_code',coalesce(nullif(btrim(p.machining_side_a),''),nullif(btrim(p.machining_side_b),'')),
 'environment',coalesce(nullif(p.environment_name,''),p.environment),
 'order_number',coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number),
 'lot_code',coalesce(nullif(p.lot_code,''),l.lot_code),
 'general_lot_code',coalesce(nullif(p.general_lot_code,''),l.general_lot_code,b.general_lot_code),
 'customer_name',coalesce(nullif(p.customer_name,''),o.customer_name,l.customer_name),
 'pcp_import_batch_id',coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id))

 FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id
 LEFT JOIN selected_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 LEFT JOIN selected_batches b ON b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id)
 LEFT JOIN selected_items item ON item.id=p.legacy_production_lot_item_id
 WHERE p.is_active IS TRUE AND ($3 IS NULL OR p.id=ANY($3)) AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND CASE $1 WHEN 'general_lot' THEN p.pcp_import_batch_id=$2 OR p.pcp_import_batch_id IS NULL AND l.pcp_import_batch_id=$2
 WHEN 'lot' THEN p.lot_id=$2 WHEN 'order' THEN p.production_order_id=$2 OR p.production_order_id IS NULL AND coalesce(l.production_order_id,l.order_id)=$2 ELSE false END
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
$query$ USING p_kind,p_id,p_piece_ids;
END
$body_1$)
 ) changes(identity,before_md5,after_md5,volatility,body) LOOP
  SELECT * INTO STRICT proc FROM pg_proc WHERE oid=to_regprocedure(item.identity);
  IF pg_get_userbyid(proc.proowner)<>'postgres' OR proc.prosecdef OR proc.provolatile::text<>item.volatility
  OR proc.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
  OR proc.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
  OR proc.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql') THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_METADATA_DRIFT: %',item.identity; END IF;
  IF md5(proc.prosrc)=item.after_md5 THEN CONTINUE; END IF;
  IF md5(proc.prosrc)<>item.before_md5 OR md5(item.body)<>item.after_md5 THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_SOURCE_DRIFT: %',item.identity; END IF;
  prior:=to_jsonb(proc)-'prosrc';definition:=pg_get_functiondef(proc.oid);
  IF strpos(definition,'$function$'||proc.prosrc||'$function$')=0 THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_DEFINITION_DRIFT'; END IF;
  EXECUTE replace(definition,'$function$'||proc.prosrc||'$function$','$function$'||item.body||'$function$');
  IF (SELECT md5(p.prosrc)<>item.after_md5 OR (to_jsonb(p)-'prosrc') IS DISTINCT FROM prior FROM pg_proc p WHERE p.oid=proc.oid)
  THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_VERIFICATION_FAILED: %',item.identity; END IF;
 END LOOP;
END $patch_read_bodies$;
DO $patch_private_policy$
DECLARE prior jsonb; actual text;
BEGIN
 SELECT to_jsonb(p)-'polqual',md5(pg_get_expr(p.polqual,p.polrelid)) INTO STRICT prior,actual
 FROM pg_policy p WHERE p.polrelid='private.consultation_piece_features_v2'::regclass AND p.polname='consultation_feature_read_v2';
 IF actual NOT IN('387f9ea2abb13ca07ea126e9539ada00','a878991b4d737d45afd4562e41734dae')
 OR NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid='private.consultation_piece_features_v2'::regclass
 AND p.polname='consultation_feature_read_v2' AND p.polpermissive AND p.polcmd='r'
 AND p.polroles=ARRAY[(SELECT oid FROM pg_roles WHERE rolname='authenticated')]::oid[] AND p.polwithcheck IS NULL)
 THEN RAISE EXCEPTION 'CONSULTATION_FEATURE_POLICY_DRIFT'; END IF;
 IF actual='a878991b4d737d45afd4562e41734dae' THEN RETURN; END IF;
 ALTER POLICY consultation_feature_read_v2 ON private.consultation_piece_features_v2
 USING((SELECT public.can_view_order_consultation()) AND EXISTS(
 SELECT 1 FROM public.production_pieces p WHERE p.id=piece_id
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))));
 IF (SELECT md5(pg_get_expr(p.polqual,p.polrelid))<>'a878991b4d737d45afd4562e41734dae'
 OR (to_jsonb(p)-'polqual') IS DISTINCT FROM prior FROM pg_policy p
 WHERE p.polrelid='private.consultation_piece_features_v2'::regclass AND p.polname='consultation_feature_read_v2')
 THEN RAISE EXCEPTION 'CONSULTATION_FEATURE_POLICY_VERIFICATION_FAILED'; END IF;
END $patch_private_policy$;

-- SOURCE 20261030134335_consultation_parent_id_arrays_v2.sql
-- Materialize parent ID arrays so indexed point candidates precede public RLS.
-- Every public-table policy, DTO value, fallback and scope check is retained.

SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $parent_id_arrays$
DECLARE proc pg_catalog.pg_proc; prior jsonb; definition text; body text:=$new_body$
BEGIN
 IF p_piece_ids IS NULL THEN
  RETURN QUERY EXECUTE $legacy$ SELECT p.id,jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot,'pcp_item',CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END) || jsonb_build_object(
 'machining_code',coalesce(nullif(btrim(p.machining_side_a),''),nullif(btrim(p.machining_side_b),'')),
 'environment',coalesce(nullif(p.environment_name,''),p.environment),
 'order_number',coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number),
 'lot_code',coalesce(nullif(p.lot_code,''),l.lot_code),
 'general_lot_code',coalesce(nullif(p.general_lot_code,''),l.general_lot_code,b.general_lot_code),
 'customer_name',coalesce(nullif(p.customer_name,''),o.customer_name,l.customer_name),
 'pcp_import_batch_id',coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id))
 FROM public.production_pieces p LEFT JOIN public.production_lots l ON l.id=p.lot_id
 LEFT JOIN public.production_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 LEFT JOIN public.promob_import_batches b ON b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id)
 LEFT JOIN public.production_lot_items item ON item.id=p.legacy_production_lot_item_id
 WHERE p.is_active IS TRUE AND ($3 IS NULL OR p.id=ANY($3)) AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND CASE $1 WHEN 'general_lot' THEN p.pcp_import_batch_id=$2 OR p.pcp_import_batch_id IS NULL AND l.pcp_import_batch_id=$2
 WHEN 'lot' THEN p.lot_id=$2 WHEN 'order' THEN p.production_order_id=$2 OR p.production_order_id IS NULL AND coalesce(l.production_order_id,l.order_id)=$2 ELSE false END
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
$legacy$ USING p_kind,p_id,p_piece_ids;
  RETURN;
 END IF;
 RETURN QUERY EXECUTE $query$WITH selected_pieces AS MATERIALIZED (
 SELECT p.* FROM public.production_pieces p WHERE p.is_active IS TRUE
 AND ($3 IS NULL OR p.id=ANY($3))
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
),
selected_lots AS MATERIALIZED (
 SELECT l.* FROM public.production_lots l WHERE l.id=ANY(ARRAY(SELECT DISTINCT p.lot_id FROM selected_pieces p))
),
selected_orders AS MATERIALIZED (
 SELECT o.* FROM public.production_orders o WHERE o.id=ANY(ARRAY(SELECT DISTINCT coalesce(p.production_order_id,l.production_order_id,l.order_id) FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id))
),
selected_batches AS MATERIALIZED (
 SELECT b.* FROM public.promob_import_batches b WHERE b.id=ANY(ARRAY(SELECT DISTINCT coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id) FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id))
),
selected_items AS MATERIALIZED (
 SELECT item.* FROM public.production_lot_items item WHERE item.id=ANY(ARRAY(SELECT DISTINCT p.legacy_production_lot_item_id FROM selected_pieces p))
)
 SELECT p.id,jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot,'pcp_item',CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END) || jsonb_build_object(
 'machining_code',coalesce(nullif(btrim(p.machining_side_a),''),nullif(btrim(p.machining_side_b),'')),
 'environment',coalesce(nullif(p.environment_name,''),p.environment),
 'order_number',coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number),
 'lot_code',coalesce(nullif(p.lot_code,''),l.lot_code),
 'general_lot_code',coalesce(nullif(p.general_lot_code,''),l.general_lot_code,b.general_lot_code),
 'customer_name',coalesce(nullif(p.customer_name,''),o.customer_name,l.customer_name),
 'pcp_import_batch_id',coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id))

 FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id
 LEFT JOIN selected_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 LEFT JOIN selected_batches b ON b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id)
 LEFT JOIN selected_items item ON item.id=p.legacy_production_lot_item_id
 WHERE p.is_active IS TRUE AND ($3 IS NULL OR p.id=ANY($3)) AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND CASE $1 WHEN 'general_lot' THEN p.pcp_import_batch_id=$2 OR p.pcp_import_batch_id IS NULL AND l.pcp_import_batch_id=$2
 WHEN 'lot' THEN p.lot_id=$2 WHEN 'order' THEN p.production_order_id=$2 OR p.production_order_id IS NULL AND coalesce(l.production_order_id,l.order_id)=$2 ELSE false END
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
$query$ USING p_kind,p_id,p_piece_ids;
END
$new_body$;
BEGIN
 SELECT * INTO STRICT proc FROM pg_proc WHERE oid=to_regprocedure('private.consultation_physical_rows_v2(text,uuid,uuid[])');
 IF pg_get_userbyid(proc.proowner)<>'postgres' OR proc.prosecdef OR proc.provolatile<>'s'
 OR proc.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
 OR proc.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
 OR proc.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql')
 OR NOT proc.proretset OR pg_get_function_result(proc.oid)<>'TABLE(piece_id uuid, body jsonb)'
 THEN RAISE EXCEPTION 'CONSULTATION_PARENT_ARRAY_METADATA_DRIFT'; END IF;
 IF md5(proc.prosrc)='70d9e0598276463576c92c01182771d5' THEN RETURN; END IF;
 IF md5(proc.prosrc)<>'0974fd32285b397abf34976604705aba' OR md5(body)<>'70d9e0598276463576c92c01182771d5' THEN RAISE EXCEPTION 'CONSULTATION_PARENT_ARRAY_SOURCE_DRIFT'; END IF;
 prior:=to_jsonb(proc)-'prosrc';definition:=pg_get_functiondef(proc.oid);
 IF strpos(definition,'$function$'||proc.prosrc||'$function$')=0 THEN RAISE EXCEPTION 'CONSULTATION_PARENT_ARRAY_DEFINITION_DRIFT'; END IF;
 EXECUTE replace(definition,'$function$'||proc.prosrc||'$function$','$function$'||body||'$function$');
 IF (SELECT md5(p.prosrc)<>'70d9e0598276463576c92c01182771d5' OR (to_jsonb(p)-'prosrc') IS DISTINCT FROM prior FROM pg_proc p WHERE p.oid=proc.oid)
 THEN RAISE EXCEPTION 'CONSULTATION_PARENT_ARRAY_VERIFICATION_FAILED'; END IF;
END $parent_id_arrays$;

-- SOURCE 20261030134618_consultation_readable_lots_plan_v2.sql
-- Reuse a generic SQL plan while binding the current cell/stage authorization
-- on every call. No actor/data cache and no public RLS or industrial changes.

SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $read_scope_pre$
DECLARE b jsonb;a jsonb;s jsonb;j private.file_job_function_journal_v1;m jsonb;d text;src text;catalog jsonb;
BEGIN
 IF NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'READ_SCOPE_BASELINE_DRIFT';END IF;
 SELECT * INTO STRICT j FROM private.file_job_function_journal_v1 WHERE identity='public.current_profile_readable_lot_ids()' FOR UPDATE;
 SELECT pg_get_functiondef(p.oid),md5(p.prosrc),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof),to_jsonb(p)-'prosrc'-'proconfig' INTO STRICT d,src,m,catalog FROM pg_proc p WHERE p.oid='public.current_profile_readable_lot_ids()'::regprocedure;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 SELECT before_snapshot,after_snapshot INTO b,a FROM private.file_job_contract_journal_v1 WHERE name='readable_lots_static_scope_v1' FOR UPDATE;
 IF FOUND THEN
  IF a IS NULL OR b->>'definition_md5' IS DISTINCT FROM 'acd425c5066cc7e8f8f802e0af10f9bd'
  OR b->>'source_md5' IS DISTINCT FROM '7cb2468327dafe3069bcd07b4d4a50fd'
  OR a->>'definition_md5' IS DISTINCT FROM '3f9fb788cba948304eb7bb7babb500b6'
  OR a->>'source_md5' IS DISTINCT FROM '3c19c05c4214818324065c6a5645a445'
  THEN RAISE EXCEPTION 'READ_SCOPE_REAPPLY_DRIFT';END IF;
  IF md5(d)=a->>'definition_md5' AND src=a->>'source_md5' AND m=a->'metadata' AND catalog=a->'catalog'
  AND to_jsonb(j)=a->'parent_journal' AND s=a->'status_contract' THEN RETURN;END IF;
  IF md5(d)=b->>'definition_md5' AND src=b->>'source_md5' AND m=b->'metadata' AND catalog=b->'catalog'
  AND to_jsonb(j)=b->'parent_journal' AND s=b->'status_contract' THEN RETURN;END IF;
  RAISE EXCEPTION 'READ_SCOPE_REAPPLY_CURRENT_DRIFT';
 END IF;
 IF md5(d) IS DISTINCT FROM 'acd425c5066cc7e8f8f802e0af10f9bd'
 OR src IS DISTINCT FROM '7cb2468327dafe3069bcd07b4d4a50fd'
 OR j.after_hash IS DISTINCT FROM md5(d) OR j.metadata IS DISTINCT FROM m
 OR md5(j.definition) IS DISTINCT FROM j.before_hash OR m->>'owner' IS DISTINCT FROM 'postgres'
 OR m->'config' IS DISTINCT FROM to_jsonb(ARRAY['search_path=pg_catalog, public']::text[])
 THEN RAISE EXCEPTION 'READ_SCOPE_PARENT_DRIFT';END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
 VALUES('readable_lots_static_scope_v1',jsonb_build_object('definition',d,'definition_md5',md5(d),'source_md5',src,'metadata',m,'catalog',catalog,'parent_journal',to_jsonb(j),'status_contract',s));
END $read_scope_pre$;
CREATE OR REPLACE FUNCTION public.current_profile_readable_lot_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
DECLARE allowed_cells text[]; allowed_stages text[];
BEGIN
  IF (SELECT private.file_job_actor_v1()) IS NULL THEN RETURN; END IF;
  IF public.current_profile_has_global_cell_access() THEN
    RETURN QUERY SELECT id FROM sector_workspace.production_lots;
    RETURN;
  END IF;
  allowed_cells := ARRAY(SELECT private.current_profile_authorized_cells());
  allowed_stages := CASE WHEN public.can_view_order_consultation() THEN
    ARRAY(SELECT DISTINCT public.canonical_production_stage_name(name)
      FROM unnest(allowed_cells) AS cells(name)
      WHERE public.canonical_production_stage_name(name) IS NOT NULL)
    ELSE ARRAY[]::text[] END;
  -- Bind the real scope so the planner can choose indexed lookups for one
  -- physical cell instead of a generic plan that scans every station.
  RETURN QUERY 
    WITH allowed AS MATERIALIZED (SELECT unnest(allowed_cells) AS name),
    accessible AS (
      SELECT lot.id FROM sector_workspace.production_lots lot JOIN allowed ON allowed.name=lot.current_cell WHERE lot.current_cell=ANY(allowed_cells)
      UNION
      SELECT item.lot_id FROM sector_workspace.production_lot_items item JOIN allowed ON allowed.name=item.current_cell
      WHERE item.current_cell=ANY(allowed_cells)
      UNION
      SELECT planned.id FROM sector_workspace.production_lots planned
      JOIN private.ws_ownership parent_scope
        ON parent_scope.relation_name='production_lots' AND parent_scope.resource_id=planned.id::text
      WHERE nullif(btrim(planned.current_cell),'') IS NULL
        AND EXISTS (
          SELECT 1 FROM public.production_pieces piece
          JOIN private.ws_ownership piece_scope
            ON piece_scope.relation_name='production_pieces' AND piece_scope.resource_id=piece.id::text
            AND piece_scope.sector_id=parent_scope.sector_id
          WHERE piece.lot_id=planned.id AND piece.is_active IS TRUE
            AND (piece.status IS NULL OR lower(btrim(piece.status)) NOT IN ('cancelled','canceled','replaced'))
            AND piece.current_stage=ANY(allowed_stages)
            AND piece.current_stage=ANY(coalesce(piece.route_steps,ARRAY[]::text[]))
        )
      UNION
      -- Retain consultation access after an officially reconciled piece reaches
      -- Concluída. The ledger replaces the prior current-stage evidence only;
      -- page, sector, original route and completed-prefix checks remain required.
      SELECT planned.id FROM sector_workspace.production_lots planned
      JOIN private.ws_ownership parent_scope
        ON parent_scope.relation_name='production_lots' AND parent_scope.resource_id=planned.id::text
      WHERE nullif(btrim(planned.current_cell),'') IS NULL
        AND EXISTS (
          SELECT 1 FROM public.production_pieces piece
          JOIN private.ws_ownership piece_scope
            ON piece_scope.relation_name='production_pieces' AND piece_scope.resource_id=piece.id::text
            AND piece_scope.sector_id=parent_scope.sector_id
          JOIN private.external_packaging_decisions decision
            ON decision.piece_id=piece.id AND decision.processed AND decision.action='complete' AND decision.result='externally_completed'
          JOIN private.external_packaging_imports imported
            ON imported.id=decision.import_id AND imported.state='completed'
            AND imported.batch_id=piece.pcp_import_batch_id AND imported.batch_id=planned.pcp_import_batch_id
            AND imported.sector_id=parent_scope.sector_id
          JOIN public.production_pieces original ON original.id=decision.root_piece_id
            AND original.pcp_import_batch_id=imported.batch_id AND original.lot_id=planned.id
          JOIN private.ws_ownership original_scope
            ON original_scope.relation_name='production_pieces' AND original_scope.resource_id=original.id::text
            AND original_scope.sector_id=parent_scope.sector_id
          WHERE piece.lot_id=planned.id AND piece.is_active IS TRUE
            AND piece.status='completed' AND piece.packaging_status='packed'
            AND cardinality(decision.route_prefix)>0
            AND piece.route_steps[1:cardinality(decision.route_prefix)]=decision.route_prefix
            AND public.normalize_route_step_code(decision.route_prefix[cardinality(decision.route_prefix)])='packaging'
            AND NOT EXISTS (
              SELECT 1 FROM unnest(decision.route_prefix) prefix(step)
              WHERE public.normalize_route_step_code(prefix.step)='shipping'
                OR NOT (prefix.step=ANY(coalesce(piece.completed_steps,ARRAY[]::text[])))
                OR NOT EXISTS (
                  SELECT 1 FROM private.external_packaging_evidence evidence
                  WHERE evidence.import_id=imported.id AND evidence.piece_id=piece.id
                    AND evidence.step_code=public.normalize_route_step_code(prefix.step)
                )
            )
            AND EXISTS (
              SELECT 1 FROM unnest(coalesce(original.route_steps,ARRAY[]::text[])) route(step)
              WHERE public.canonical_production_stage_name(route.step)=ANY(allowed_stages)
                AND EXISTS (
                  SELECT 1 FROM unnest(decision.route_prefix) audited(step)
                  WHERE public.canonical_production_stage_name(audited.step)=public.canonical_production_stage_name(route.step)
                )
            )
        )
      UNION
      SELECT route.lot_id FROM sector_workspace.production_routes route JOIN allowed ON allowed.name=route.cell_name WHERE route.cell_name=ANY(allowed_cells)
      UNION
      SELECT reading.lot_id FROM sector_workspace.production_stage_readings reading JOIN allowed ON allowed.name=reading.cell_name WHERE reading.cell_name=ANY(allowed_cells)
      UNION
      SELECT event.lot_id FROM sector_workspace.production_collection_events event JOIN allowed ON allowed.name=event.cell_name WHERE event.cell_name=ANY(allowed_cells)
      UNION
      SELECT lot.id FROM sector_workspace.production_entries entry JOIN allowed ON allowed.name=entry.cell
      JOIN sector_workspace.production_lots lot ON coalesce(lot.production_order_id,lot.order_id)=entry.production_order_id WHERE entry.cell=ANY(allowed_cells)
    )
    SELECT lot.id FROM sector_workspace.production_lots lot JOIN accessible ON accessible.id=lot.id
  ;
END;
$function$;
DO $read_scope_post$
DECLARE b jsonb;a jsonb;m jsonb;expected jsonb;d text;src text;s jsonb;entries jsonb;j jsonb;catalog jsonb;
cfg jsonb:=to_jsonb(ARRAY['search_path=pg_catalog, public','plan_cache_mode=force_generic_plan']::text[]);
BEGIN
 SELECT before_snapshot,after_snapshot INTO STRICT b,a FROM private.file_job_contract_journal_v1 WHERE name='readable_lots_static_scope_v1' FOR UPDATE;
 SELECT pg_get_functiondef(p.oid),md5(p.prosrc),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof),to_jsonb(p)-'prosrc'-'proconfig' INTO STRICT d,src,m,catalog FROM pg_proc p WHERE p.oid='public.current_profile_readable_lot_ids()'::regprocedure;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 SELECT to_jsonb(f) INTO STRICT j FROM private.file_job_function_journal_v1 f WHERE identity='public.current_profile_readable_lot_ids()' FOR UPDATE;
 IF a IS NOT NULL AND md5(d)=a->>'definition_md5' AND src=a->>'source_md5'
 AND m=a->'metadata' AND catalog=a->'catalog' AND j=a->'parent_journal' AND s=a->'status_contract' THEN RETURN;END IF;
 expected:=jsonb_set(b->'metadata','{config}',cfg);
 IF src IS DISTINCT FROM '3c19c05c4214818324065c6a5645a445'
 OR md5(d) IS DISTINCT FROM '3f9fb788cba948304eb7bb7babb500b6'
 OR m IS DISTINCT FROM expected OR catalog IS DISTINCT FROM b->'catalog'
 OR j IS DISTINCT FROM b->'parent_journal' OR s IS DISTINCT FROM b->'status_contract'
 THEN RAISE EXCEPTION 'READ_SCOPE_AFTER_DRIFT';END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') e
 WHERE e->>'signature'='public.current_profile_readable_lot_ids()') IS DISTINCT FROM 1::bigint
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') e
 WHERE e->>'signature'='public.current_profile_readable_lot_ids()'
 AND e->>'body_md5'=b->>'definition_md5' AND e->'config'=b->'metadata'->'config')
 THEN RAISE EXCEPTION 'READ_SCOPE_SEAL_REQUIRED';END IF;
 SELECT jsonb_agg(CASE WHEN e->>'signature'='public.current_profile_readable_lot_ids()'
 THEN jsonb_set(jsonb_set(e,'{body_md5}',to_jsonb(md5(d))),'{config}',cfg) ELSE e END ORDER BY n)
 INTO entries FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') WITH ORDINALITY a(e,n);
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',entries) WHERE singleton;
 UPDATE private.file_job_function_journal_v1 SET after_hash=md5(d),metadata=m WHERE identity='public.current_profile_readable_lot_ids()';
 IF NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'READ_SCOPE_POSTFLIGHT';END IF;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton;
 SELECT to_jsonb(f) INTO STRICT j FROM private.file_job_function_journal_v1 f WHERE identity='public.current_profile_readable_lot_ids()';
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=jsonb_build_object('definition',d,'definition_md5',md5(d),'source_md5',src,'metadata',m,'catalog',catalog,'parent_journal',j,'status_contract',s) WHERE name='readable_lots_static_scope_v1';
END $read_scope_post$;

-- SOURCE 20261030140009_consultation_initial_page_v2.sql
-- One initial authorized composition scan supplies both summary and first IDs.
-- The canonical summary, missing reader, DTO, revision and RLS contracts remain.

SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $initial_guard$
DECLARE item record;p pg_catalog.pg_proc;
BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('private.consultation_initial_all_v2(text,uuid,integer)','47800c054ffbea879d43a47f8ca63f64'),
 ('public.get_order_consultation_initial_v2(text,uuid,integer,integer)','fca7ce0003e1229c3890a490a1bc6440')
 ) expected(identity,source_md5) LOOP
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure(item.identity);
 IF FOUND AND (md5(p.prosrc) IS DISTINCT FROM item.source_md5 OR pg_get_userbyid(p.proowner)<>'postgres'
 OR p.prosecdef OR p.provolatile<>'s' OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
 OR (p.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}' AND p.proacl::text IS DISTINCT FROM '{postgres=X/postgres}')
 OR p.prorettype<>'jsonb'::regtype OR p.proretset OR p.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql'))
 THEN RAISE EXCEPTION 'CONSULTATION_INITIAL_CONTRACT_DRIFT: %',item.identity; END IF;
 END LOOP;
END $initial_guard$;

CREATE OR REPLACE FUNCTION private.consultation_initial_all_v2(p_kind text,p_target_id uuid,p_limit integer) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $initial_all$
DECLARE result jsonb;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'CONSULTATION_PAGE_INVALID' USING errcode='22023'; END IF;
 WITH features AS MATERIALIZED (
  SELECT c.piece_id,c.is_replacement replacement,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity
  FROM private.consultation_authorized_features_v2(p_kind,p_target_id) c
 ), populations AS (SELECT false replacement UNION ALL SELECT true),
 all_summary(data) AS (SELECT jsonb_object_agg(CASE WHEN pop.replacement THEN 'replacement' ELSE 'original' END,
 jsonb_build_object('quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement),0),
 'records',(SELECT count(*) FROM features f WHERE f.replacement=pop.replacement),
 'special_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement AND cardinality(f.categories)>0),0),
 'special_pending_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement AND cardinality(f.categories)>0 AND f.state<>'completed'),0),
 'review_records',(SELECT count(*) FROM features f WHERE f.replacement=pop.replacement AND f.needs_review),
 'invalid_quantity_records',(SELECT count(*) FROM features f WHERE f.replacement=pop.replacement AND f.invalid_quantity),
 'original_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE NOT f.replacement),0),
 'replacement_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement),0),
 'categories',(SELECT jsonb_object_agg(code,coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement
  AND (code=ANY(f.categories) OR code='large' AND f.categories&&ARRAY['painel_grande','dimensao_especial'])),0))
  FROM unnest(ARRAY['tamburato','sorrento','pivotante','gallardo','maranello','regua','paileo','painel_edi','mao_amiga','large','joinery']) code)))
 FROM populations pop),
 page_ids AS MATERIALIZED (
  SELECT f.piece_id FROM features f WHERE NOT f.replacement ORDER BY f.piece_id LIMIT p_limit+1
 ), page AS MATERIALIZED (
  SELECT p.piece_id,p.body FROM private.consultation_physical_rows_v2(p_kind,p_target_id,
   coalesce((SELECT array_agg(wanted.piece_id) FROM page_ids wanted),'{}'::uuid[])) p
 ), numbered AS (SELECT *,row_number() OVER(ORDER BY piece_id) pos FROM page)
 SELECT jsonb_build_object('summary_by_population',(SELECT data FROM all_summary),
 'page',jsonb_build_object('rows',coalesce(jsonb_agg(body ORDER BY piece_id) FILTER(WHERE pos<=p_limit),'[]'),
 'has_more',count(*)>p_limit,'next_after',CASE WHEN count(*)>p_limit THEN (array_agg(piece_id ORDER BY piece_id) FILTER(WHERE pos<=p_limit))[p_limit] END,
 'filtered_records',(SELECT count(*) FROM features f WHERE NOT f.replacement),
 'filtered_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE NOT f.replacement),0)))
 INTO result FROM numbered;
 RETURN result;
END
$initial_all$;
CREATE OR REPLACE FUNCTION public.get_order_consultation_initial_v2(p_kind text,p_target_id uuid,p_limit integer DEFAULT 50,p_missing_limit integer DEFAULT 3) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $initial$
DECLARE context jsonb;version jsonb;official jsonb;missing jsonb;denied boolean:=false;
 all_summary jsonb;combined jsonb;initial_page jsonb;use_missing boolean:=false;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_missing_limit IS NULL OR p_missing_limit NOT BETWEEN 1 AND 100
 THEN RAISE EXCEPTION 'CONSULTATION_PAGE_INVALID' USING errcode='22023'; END IF;
 context:=private.consultation_context_v2(p_kind,p_target_id);
 version:=public.get_order_consultation_revision_v2(p_kind,p_target_id);
 IF context IS NULL THEN RETURN version||jsonb_build_object('initial_missing',false,'initial_page',NULL);END IF;
 IF p_kind='general_lot' THEN
  BEGIN
   official:=private.consultation_official_info_v2(p_target_id);
   IF official IS NOT NULL THEN
    missing:=private.consultation_summary_v2(p_kind,p_target_id,true);
    IF (missing->'original'->>'records')::bigint IS DISTINCT FROM (official->>'source_item_count')::bigint
     OR (missing->'original'->>'quantity')::numeric IS DISTINCT FROM (official->>'source_quantity_total')::numeric
    THEN RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE' USING errcode='22023'; END IF;
    use_missing:=true;
   END IF;
  EXCEPTION WHEN insufficient_privilege THEN denied:=true;
  END;
 END IF;
 IF use_missing THEN
  all_summary:=private.consultation_summary_v2(p_kind,p_target_id,false);
  initial_page:=public.list_order_consultation_missing_v2(p_target_id,version->>'revision',NULL,p_missing_limit,'{}',false);
  initial_page:=initial_page||jsonb_build_object('filtered_records',missing->'original'->'records','filtered_quantity',missing->'original'->'quantity');
 ELSE
  combined:=private.consultation_initial_all_v2(p_kind,p_target_id,p_limit);
  all_summary:=combined->'summary_by_population';
  initial_page:=version||(combined->'page');
 END IF;
 IF initial_page->>'revision' IS DISTINCT FROM version->>'revision'
 OR initial_page->>'sector_id' IS DISTINCT FROM version->>'sector_id'
 THEN RAISE EXCEPTION 'CONSULTATION_REVISION_CHANGED' USING errcode='40001'; END IF;
 RETURN version||jsonb_build_object('as_of',statement_timestamp(),'context',context,
 'summary_by_population',all_summary,'missing_summary_by_population',missing,
 'documented_missing_quantity',coalesce((context->'record'->>'documented_missing_parts')::bigint,0),
 'official_import',official,'missing_access_denied',denied,
 'initial_missing',use_missing,'initial_page',initial_page);
END
$initial$;
REVOKE ALL ON FUNCTION private.consultation_initial_all_v2(text,uuid,integer),public.get_order_consultation_initial_v2(text,uuid,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.consultation_initial_all_v2(text,uuid,integer),public.get_order_consultation_initial_v2(text,uuid,integer,integer) TO authenticated;

-- SOURCE 20261030140421_durable_job_monitor_priority_v1.sql

-- Read-only monitoring must keep old accepted work visible when newer uploads
-- are only receiving, or a long history contains more than one display page.
DO $monitor_priority$
DECLARE definition text;catalog jsonb;rewritten text;after_catalog jsonb;
BEGIN
 IF NOT private.file_job_context_trusted_v1() THEN RAISE EXCEPTION 'FILE_JOB_MONITOR_BASELINE_DRIFT'; END IF;
 SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO definition,catalog FROM pg_proc p
 WHERE p.oid='public.list_pcp_file_jobs_v1(uuid,integer)'::regprocedure;
 IF md5(definition) IS DISTINCT FROM '98e1651897a4be9ab233594ed0cf8b77'
  OR catalog->>'proowner' IS DISTINCT FROM (SELECT oid::text FROM pg_roles WHERE rolname='postgres') THEN
  RAISE EXCEPTION 'FILE_JOB_MONITOR_FUNCTION_DRIFT'; END IF;
 rewritten:=replace(definition,'ORDER BY accepted_sequence DESC LIMIT p_limit LOOP',
 $order$ORDER BY CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') THEN 0
   WHEN state='receiving' THEN 1 ELSE 2 END,
  CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') THEN accepted_at
   WHEN state='receiving' THEN created_at END ASC NULLS LAST,
  CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') OR state='receiving' THEN accepted_sequence END ASC NULLS LAST,
  updated_at DESC,accepted_sequence DESC LIMIT p_limit LOOP$order$);
 IF rewritten=definition THEN RAISE EXCEPTION 'FILE_JOB_MONITOR_ORDER_ANCHOR_MISSING'; END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
 VALUES('pcp_job_monitor_priority_v1',jsonb_build_object('definition',definition,'body_hash',md5(definition),'catalog',catalog));
 EXECUTE rewritten;
 SELECT to_jsonb(p)-'prosrc' INTO after_catalog FROM pg_proc p WHERE p.oid='public.list_pcp_file_jobs_v1(uuid,integer)'::regprocedure;
 IF after_catalog IS DISTINCT FROM catalog THEN RAISE EXCEPTION 'FILE_JOB_MONITOR_METADATA_CHANGED'; END IF;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=jsonb_build_object(
  'body_hash',md5(pg_get_functiondef('public.list_pcp_file_jobs_v1(uuid,integer)'::regprocedure)),'catalog',after_catalog)
 WHERE name='pcp_job_monitor_priority_v1';
END $monitor_priority$;

-- SOURCE 20261030141128_consultation_context_id_arrays_v2.sql
-- Bound header parent IDs before applying the unchanged public-table RLS.
-- Preserve every context field, target, selection check and complete lot list.

SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $context_id_arrays$
DECLARE p pg_catalog.pg_proc;prior jsonb;definition text;body text:=$body$
DECLARE record jsonb; lots jsonb; orders jsonb; batches jsonb; selected uuid:=private.ws_requested_sector();
BEGIN
 IF NOT public.can_view_order_consultation() OR selected IS NULL OR NOT private.sector_can_read(selected) THEN RAISE EXCEPTION 'ORDER_CONSULTATION_ACCESS_DENIED' USING errcode='42501'; END IF;
 IF p_kind NOT IN('general_lot','lot','order') OR p_id IS NULL THEN RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 IF p_kind='general_lot' THEN SELECT to_jsonb(b) INTO record FROM public.promob_import_batches b WHERE b.id=p_id AND private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b));
 ELSIF p_kind='lot' THEN SELECT to_jsonb(l) INTO record FROM public.production_lots l WHERE l.id=p_id AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l));
 ELSE SELECT to_jsonb(o) INTO record FROM public.production_orders o WHERE o.id=p_id AND private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o)); END IF;
 IF record IS NULL THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id,'lot_code',l.lot_code,'order_number',l.order_number,'production_order_id',l.production_order_id,'order_id',l.order_id,'pcp_import_batch_id',l.pcp_import_batch_id,'general_lot_code',l.general_lot_code,'customer_name',l.customer_name,'created_at',l.created_at,'detail_archived_at',l.detail_archived_at,'status',l.status,'current_status',l.current_status) ORDER BY l.id),'[]')
 INTO lots FROM public.production_lots l WHERE CASE p_kind WHEN 'general_lot' THEN l.pcp_import_batch_id=p_id WHEN 'lot' THEN l.id=p_id ELSE l.production_order_id=p_id OR l.order_id=p_id END
 AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'general_lot_code',b.general_lot_code,'file_name',b.file_name,'created_at',b.created_at,'production_archived',b.production_archived,'production_closed_at',b.production_closed_at,'documented_missing_parts',b.documented_missing_parts) ORDER BY b.id),'[]') INTO batches
 FROM public.promob_import_batches b WHERE b.id=ANY(ARRAY(SELECT (l->>'pcp_import_batch_id')::uuid FROM jsonb_array_elements(lots) l UNION ALL SELECT p_id WHERE p_kind='general_lot'))
 AND private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'order_code',o.order_code,'order_number',o.order_number,'customer_order_number',o.customer_order_number,'system_order_number',o.system_order_number,'customer_name',o.customer_name,'created_at',o.created_at) ORDER BY o.id),'[]') INTO orders
 FROM public.production_orders o WHERE o.id=ANY(ARRAY(SELECT coalesce((l->>'production_order_id')::uuid,(l->>'order_id')::uuid) FROM jsonb_array_elements(lots) l UNION ALL SELECT p_id WHERE p_kind='order'))
 AND private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o));
 -- Header DTOs expose the same fields as V1, never raw import metadata.
 IF p_kind='general_lot' THEN SELECT b INTO record FROM jsonb_array_elements(batches) b WHERE b->>'id'=p_id::text;
 ELSIF p_kind='lot' THEN SELECT l INTO record FROM jsonb_array_elements(lots) l WHERE l->>'id'=p_id::text;
 ELSE SELECT o INTO record FROM jsonb_array_elements(orders) o WHERE o->>'id'=p_id::text; END IF;
 IF record IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('kind',p_kind,'id',p_id,'record',record,'lots',lots,'orders',orders,'batches',batches);
END $body$;
BEGIN
 SELECT * INTO STRICT p FROM pg_proc WHERE oid=to_regprocedure('private.consultation_context_v2(text,uuid)');
 IF pg_get_userbyid(p.proowner)<>'postgres' OR p.prosecdef OR p.provolatile<>'s'
 OR p.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
 OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
 OR p.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql')
 OR p.prorettype<>'jsonb'::regtype OR p.proretset
 THEN RAISE EXCEPTION 'CONSULTATION_CONTEXT_ARRAY_METADATA_DRIFT';END IF;
 IF md5(p.prosrc)='74218a3df6400bfc69353a3bc30a110f' THEN RETURN;END IF;
 IF md5(p.prosrc) IS DISTINCT FROM 'b10b42af8c2caea120ece17d30f952f6' OR md5(body) IS DISTINCT FROM '74218a3df6400bfc69353a3bc30a110f' THEN RAISE EXCEPTION 'CONSULTATION_CONTEXT_ARRAY_SOURCE_DRIFT';END IF;
 prior:=to_jsonb(p)-'prosrc';definition:=pg_get_functiondef(p.oid);
 IF strpos(definition,'$function$'||p.prosrc||'$function$')=0 THEN RAISE EXCEPTION 'CONSULTATION_CONTEXT_ARRAY_DEFINITION_DRIFT';END IF;
 EXECUTE replace(definition,'$function$'||p.prosrc||'$function$','$function$'||body||'$function$');
 IF (SELECT md5(f.prosrc) IS DISTINCT FROM '74218a3df6400bfc69353a3bc30a110f' OR (to_jsonb(f)-'prosrc') IS DISTINCT FROM prior FROM pg_proc f WHERE f.oid=p.oid)
 THEN RAISE EXCEPTION 'CONSULTATION_CONTEXT_ARRAY_VERIFY_FAILED';END IF;
END $context_id_arrays$;

-- SOURCE 20261030141636_consultation_readable_orders_plan_v2.sql
-- Reuse only the SQL plan; current Auth UID, cells and lot IDs bind on every call.
-- Preserve NULL-auth denial, all public RLS, all20 durable journal entries and data.

SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $orders_pre$
DECLARE b jsonb;a jsonb;d text;src text;m jsonb;catalog jsonb;j jsonb;s jsonb;
BEGIN
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false) OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'ORDER_SCOPE_CONTRACT_DRIFT';END IF;
 SELECT pg_get_functiondef(p.oid),md5(p.prosrc),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof),to_jsonb(p)-'prosrc'-'proconfig' INTO STRICT d,src,m,catalog FROM pg_proc p WHERE p.oid='public.current_profile_readable_order_ids()'::regprocedure;
 SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 f;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 SELECT before_snapshot,after_snapshot INTO b,a FROM private.file_job_contract_journal_v1 WHERE name='readable_orders_static_scope_v1' FOR UPDATE;
 IF FOUND THEN
  IF b->>'definition_md5' IS DISTINCT FROM '6f6f3236ed771a5c1b605e7d04c658a2' OR md5(b->>'definition') IS DISTINCT FROM '6f6f3236ed771a5c1b605e7d04c658a2'
   OR b->>'source_md5' IS DISTINCT FROM '6dbd4da490f2dee42cb2fd3b160440e6' OR a->>'definition_md5' IS DISTINCT FROM '47223a926cb11f49f61f433b82fbe3eb'
   OR a->>'source_md5' IS DISTINCT FROM '836bc024187e84f60406bbcbe28973ab' THEN RAISE EXCEPTION 'ORDER_SCOPE_SNAPSHOT_DRIFT';END IF;
  IF md5(d)=a->>'definition_md5' AND src=a->>'source_md5' AND m=a->'metadata' AND catalog=a->'catalog'
  AND j=a->'function_journal' AND s=a->'status_contract' THEN RETURN;END IF;
  IF md5(d)=b->>'definition_md5' AND src=b->>'source_md5' AND m=b->'metadata' AND catalog=b->'catalog'
  AND j=b->'function_journal' AND s=b->'status_contract' THEN RETURN;END IF;
  RAISE EXCEPTION 'ORDER_SCOPE_REAPPLY_DRIFT';
 END IF;
 IF md5(d) IS DISTINCT FROM '6f6f3236ed771a5c1b605e7d04c658a2' OR src IS DISTINCT FROM '6dbd4da490f2dee42cb2fd3b160440e6'
 OR m->>'owner' IS DISTINCT FROM 'postgres'
 OR m->'config' IS DISTINCT FROM to_jsonb(ARRAY['search_path=pg_catalog, public']::text[])
 OR EXISTS(SELECT 1 FROM private.file_job_function_journal_v1 WHERE identity='public.current_profile_readable_order_ids()')
 THEN RAISE EXCEPTION 'ORDER_SCOPE_BASELINE_DRIFT';END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
 VALUES('readable_orders_static_scope_v1',jsonb_build_object('definition',d,'definition_md5',md5(d),'source_md5',src,'metadata',m,'catalog',catalog,'function_journal',j,'status_contract',s));
END $orders_pre$;
CREATE OR REPLACE FUNCTION public.current_profile_readable_order_ids()
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
DECLARE allowed_cells text[]; allowed_lots uuid[];
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RETURN; END IF;
  IF public.current_profile_has_global_cell_access() THEN
    RETURN QUERY SELECT id FROM sector_workspace.production_orders;
    RETURN;
  END IF;
  allowed_cells := ARRAY(SELECT private.current_profile_authorized_cells());
  allowed_lots := ARRAY(SELECT public.current_profile_readable_lot_ids());
  RETURN QUERY 
    WITH allowed AS MATERIALIZED (SELECT unnest(allowed_cells) AS name),
    authorized_lots AS MATERIALIZED (SELECT unnest(allowed_lots) AS id),
    accessible AS (
      SELECT entry.production_order_id AS id FROM sector_workspace.production_entries entry
      JOIN allowed ON allowed.name=entry.cell WHERE entry.cell=ANY(allowed_cells)
      UNION
      SELECT coalesce(lot.production_order_id,lot.order_id) FROM sector_workspace.production_lots lot
      JOIN authorized_lots ON authorized_lots.id=lot.id WHERE lot.id=ANY(allowed_lots)
    )
    SELECT orders.id FROM sector_workspace.production_orders orders WHERE orders.id=ANY(ARRAY(SELECT accessible.id FROM accessible))
  ;
END;
$function$;
DO $orders_post$
DECLARE b jsonb;a jsonb;d text;src text;m jsonb;catalog jsonb;j jsonb;s jsonb;entries jsonb;cfg jsonb:=to_jsonb(ARRAY['search_path=pg_catalog, public','plan_cache_mode=force_generic_plan']::text[]);
BEGIN
 SELECT before_snapshot,after_snapshot INTO STRICT b,a FROM private.file_job_contract_journal_v1 WHERE name='readable_orders_static_scope_v1' FOR UPDATE;
 SELECT pg_get_functiondef(p.oid),md5(p.prosrc),jsonb_build_object('owner',pg_get_userbyid(p.proowner),'acl',p.proacl::text,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile,'strict',p.proisstrict,'parallel',p.proparallel,'leakproof',p.proleakproof),to_jsonb(p)-'prosrc'-'proconfig' INTO STRICT d,src,m,catalog FROM pg_proc p WHERE p.oid='public.current_profile_readable_order_ids()'::regprocedure;
 SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 f;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 IF a IS NOT NULL AND md5(d)=a->>'definition_md5' AND src=a->>'source_md5' AND m=a->'metadata'
 AND catalog=a->'catalog' AND j=a->'function_journal' AND s=a->'status_contract' THEN RETURN;END IF;
 IF md5(d) IS DISTINCT FROM '47223a926cb11f49f61f433b82fbe3eb' OR src IS DISTINCT FROM '836bc024187e84f60406bbcbe28973ab'
 OR m IS DISTINCT FROM jsonb_set(b->'metadata','{config}',cfg) OR catalog IS DISTINCT FROM b->'catalog'
 OR j IS DISTINCT FROM b->'function_journal' OR s IS DISTINCT FROM b->'status_contract'
 THEN RAISE EXCEPTION 'ORDER_SCOPE_AFTER_DRIFT';END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') e WHERE e->>'signature'='public.current_profile_readable_order_ids()') IS DISTINCT FROM 1::bigint
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') e
 WHERE e->>'signature'='public.current_profile_readable_order_ids()' AND e->>'body_md5'='6f6f3236ed771a5c1b605e7d04c658a2'
 AND e->'config'=b->'metadata'->'config') THEN RAISE EXCEPTION 'ORDER_SCOPE_SEAL_REQUIRED';END IF;
 SELECT jsonb_agg(CASE WHEN e->>'signature'='public.current_profile_readable_order_ids()'
 THEN jsonb_set(jsonb_set(e,'{body_md5}',to_jsonb(md5(d))),'{config}',cfg) ELSE e END ORDER BY n)
 INTO entries FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') WITH ORDINALITY a(e,n);
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',entries) WHERE singleton;
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false) OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'ORDER_SCOPE_CONTRACT_DRIFT';END IF;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=jsonb_build_object('definition',d,'definition_md5',md5(d),'source_md5',src,'metadata',m,'catalog',catalog,'function_journal',j,'status_contract',s) WHERE name='readable_orders_static_scope_v1';
END $orders_post$;

-- SOURCE 20261030142355_durable_monitor_completion_window_v1.sql

-- A just-published completion must remain visible through the monitor polling
-- window even when many future uploads are still only receiving metadata.
DO $recent_completion$
DECLARE definition text;catalog jsonb;rewritten text;after_catalog jsonb;
BEGIN
 IF NOT private.file_job_context_trusted_v1() THEN RAISE EXCEPTION 'FILE_JOB_COMPLETION_MONITOR_BASELINE_DRIFT'; END IF;
 SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO definition,catalog FROM pg_proc p
 WHERE p.oid='public.list_pcp_file_jobs_v1(uuid,integer)'::regprocedure;
 IF md5(definition) IS DISTINCT FROM 'e8fecc5b74caf7e8ede1851759fbffdb'
  OR catalog->>'proowner' IS DISTINCT FROM (SELECT oid::text FROM pg_roles WHERE rolname='postgres') THEN
  RAISE EXCEPTION 'FILE_JOB_COMPLETION_MONITOR_FUNCTION_DRIFT'; END IF;
 rewritten:=replace(definition,
 $old_order$ORDER BY CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') THEN 0
   WHEN state='receiving' THEN 1 ELSE 2 END,
  CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') THEN accepted_at
   WHEN state='receiving' THEN created_at END ASC NULLS LAST,
  CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') OR state='receiving' THEN accepted_sequence END ASC NULLS LAST,
  updated_at DESC,accepted_sequence DESC LIMIT p_limit LOOP$old_order$,
 $new_order$ORDER BY CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') THEN 0
   WHEN state IN('completed','stopped','failed','conflict') AND greatest(updated_at,completed_at)>=statement_timestamp()-interval '5 minutes' THEN 1
   WHEN state='receiving' THEN 2 ELSE 3 END,
  CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') THEN accepted_at
   WHEN state='receiving' THEN created_at END ASC NULLS LAST,
  CASE WHEN accepted_at IS NOT NULL AND state IN('queued','validating','processing','waiting_pcp','recoverable') OR state='receiving' THEN accepted_sequence END ASC NULLS LAST,
  greatest(updated_at,completed_at) DESC,accepted_sequence DESC LIMIT p_limit LOOP$new_order$);
 IF rewritten=definition THEN RAISE EXCEPTION 'FILE_JOB_COMPLETION_MONITOR_ANCHOR_MISSING'; END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
 VALUES('pcp_job_monitor_completion_window_v1',jsonb_build_object('definition',definition,'body_hash',md5(definition),'catalog',catalog));
 EXECUTE rewritten;
 SELECT to_jsonb(p)-'prosrc' INTO after_catalog FROM pg_proc p WHERE p.oid='public.list_pcp_file_jobs_v1(uuid,integer)'::regprocedure;
 IF after_catalog IS DISTINCT FROM catalog THEN RAISE EXCEPTION 'FILE_JOB_COMPLETION_MONITOR_METADATA_CHANGED'; END IF;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=jsonb_build_object(
  'body_hash',md5(pg_get_functiondef('public.list_pcp_file_jobs_v1(uuid,integer)'::regprocedure)),'catalog',after_catalog)
 WHERE name='pcp_job_monitor_completion_window_v1';
END $recent_completion$;

-- SOURCE 20261030151120_promob_batch_read_initplans_v1.sql
-- Evaluate the existing row-independent header grants once per statement.
-- The formula, restrictive workspace boundary, roles and write policies stay.

SET LOCAL search_path=pg_catalog,public;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $batch_read_initplans$
DECLARE p pg_policy; before_state jsonb; after_state jsonb; saved_before jsonb; saved_after jsonb;
 table_state jsonb; other_policies jsonb; helper_state jsonb; before_qual text; have_journal boolean;
BEGIN
 IF current_user<>'postgres' OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_AUTHORITY_DRIFT'; END IF;
 LOCK TABLE public.promob_import_batches IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO STRICT p FROM pg_policy WHERE polrelid='public.promob_import_batches'::regclass AND polname='promob_batches_select';
 IF p.polcmd<>'r' OR NOT p.polpermissive OR p.polwithcheck IS NOT NULL
 OR p.polroles IS DISTINCT FROM ARRAY[(SELECT oid FROM pg_roles WHERE rolname='authenticated')]::oid[] THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_POLICY_METADATA_DRIFT'; END IF;
 SELECT jsonb_build_object('owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'rls',c.relrowsecurity,
  'forced',c.relforcerowsecurity,'options',c.reloptions,'kind',c.relkind)
 INTO STRICT table_state FROM pg_class c WHERE c.oid=p.polrelid;
 IF table_state->>'owner'<>'postgres' OR table_state->>'kind'<>'r'
 OR table_state->'rls'<>'true'::jsonb OR table_state->'forced'<>'false'::jsonb THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_TABLE_METADATA_DRIFT'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.polname),'[]') INTO other_policies
 FROM pg_policy x WHERE x.polrelid=p.polrelid AND x.polname<>p.polname;
 SELECT jsonb_agg(jsonb_build_object('identity',v.identity,'definition',pg_get_functiondef(f.oid),
  'catalog',to_jsonb(f)) ORDER BY v.identity) INTO helper_state
 FROM (VALUES('public.has_permission(text)'),('public.get_my_role()')) v(identity)
 LEFT JOIN pg_proc f ON f.oid=to_regprocedure(v.identity);
 IF EXISTS(SELECT 1 FROM (VALUES('public.has_permission(text)'),('public.get_my_role()')) v(identity)
  LEFT JOIN pg_proc f ON f.oid=to_regprocedure(v.identity)
  WHERE f.oid IS NULL OR pg_get_userbyid(f.proowner)<>'postgres' OR f.provolatile<>'s' OR NOT f.prosecdef) THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_HELPER_METADATA_DRIFT'; END IF;
 before_qual:=pg_get_expr(p.polqual,p.polrelid);
 before_state:=jsonb_build_object('qual',before_qual,'qual_md5',md5(before_qual),'policy_metadata',to_jsonb(p)-'polqual',
  'table',table_state,'other_policies',other_policies,'helpers',helper_state);
 SELECT before_snapshot,after_snapshot INTO saved_before,saved_after
 FROM private.file_job_contract_journal_v1 WHERE name='promob_batch_read_initplans_v1' FOR UPDATE;
 have_journal:=FOUND;
 IF have_journal THEN
  IF saved_before->>'qual_md5' IS DISTINCT FROM '88325deb16bc7841136b2e5c98b704e4'
  OR saved_after->>'qual_md5' IS DISTINCT FROM 'ce8997ab91af82d6b68459b75676b928' THEN
   RAISE EXCEPTION 'PROMOB_READ_INITPLAN_JOURNAL_DRIFT'; END IF;
  IF before_state=saved_after THEN RETURN; END IF;
  IF before_state IS DISTINCT FROM saved_before THEN RAISE EXCEPTION 'PROMOB_READ_INITPLAN_REAPPLY_DRIFT'; END IF;
 END IF;
 IF md5(before_qual) IS DISTINCT FROM '88325deb16bc7841136b2e5c98b704e4' THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_QUAL_DRIFT'; END IF;
 IF NOT have_journal THEN
  INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
  VALUES('promob_batch_read_initplans_v1',before_state);
 END IF;
 ALTER POLICY promob_batches_select ON public.promob_import_batches USING (
  (SELECT public.has_permission('view_traceability')) OR (SELECT public.has_permission('view_pcp'))
  OR (SELECT public.get_my_role()) IN ('admin','manager')
 );
 SELECT * INTO STRICT p FROM pg_policy WHERE polrelid='public.promob_import_batches'::regclass AND polname='promob_batches_select';
 after_state:=jsonb_build_object('qual',pg_get_expr(p.polqual,p.polrelid),'qual_md5',md5(pg_get_expr(p.polqual,p.polrelid)),
  'policy_metadata',to_jsonb(p)-'polqual',
  'table',(SELECT jsonb_build_object('owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'rls',c.relrowsecurity,
   'forced',c.relforcerowsecurity,'options',c.reloptions,'kind',c.relkind) FROM pg_class c WHERE c.oid=p.polrelid),
  'other_policies',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.polname),'[]') FROM pg_policy x WHERE x.polrelid=p.polrelid AND x.polname<>p.polname),
  'helpers',(SELECT jsonb_agg(jsonb_build_object('identity',v.identity,'definition',pg_get_functiondef(f.oid),'catalog',to_jsonb(f)) ORDER BY v.identity)
    FROM (VALUES('public.has_permission(text)'),('public.get_my_role()')) v(identity) LEFT JOIN pg_proc f ON f.oid=to_regprocedure(v.identity)));
 IF after_state->>'qual_md5' IS DISTINCT FROM 'ce8997ab91af82d6b68459b75676b928'
 OR after_state->'policy_metadata' IS DISTINCT FROM before_state->'policy_metadata'
 OR after_state->'table' IS DISTINCT FROM before_state->'table'
 OR after_state->'helpers' IS DISTINCT FROM before_state->'helpers'
 OR (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.polname),'[]') FROM pg_policy x WHERE x.polrelid=p.polrelid AND x.polname<>p.polname) IS DISTINCT FROM other_policies
 OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN
  RAISE EXCEPTION 'PROMOB_READ_INITPLAN_POSTFLIGHT_DRIFT'; END IF;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=after_state WHERE name='promob_batch_read_initplans_v1';
END $batch_read_initplans$;

-- SOURCE 20261030151930_durable_preview_wait_before_parent_lock_v1.sql
-- A preview waiting for PCP must not contend with that PCP's parent row lock.
-- Keep current authorization and revalidate eligibility again under the lock.

SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $preview_wait_before_lock$
DECLARE definition text; rewritten text; metadata jsonb; current_metadata jsonb;
 saved_before jsonb; saved_after jsonb; before_state jsonb; after_state jsonb; slot integer;
 old_fragment text; new_fragment text;
BEGIN
 IF current_user<>'postgres' OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN
  RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_AUTHORITY_DRIFT'; END IF;
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT definition,metadata
 FROM pg_proc p WHERE p.oid='private.process_file_job_v1()'::regprocedure;
 before_state:=jsonb_build_object('definition',definition,'definition_md5',md5(definition),'metadata',metadata);
 SELECT before_snapshot,after_snapshot INTO saved_before,saved_after
 FROM private.file_job_contract_journal_v1 WHERE name='preview_wait_before_parent_lock_v1' FOR UPDATE;
 IF FOUND THEN
  IF saved_before->>'definition_md5' IS DISTINCT FROM '6ed7a23d71777bcc80947f8c097982f6'
  OR saved_after->>'definition_md5' IS DISTINCT FROM '0c7ad09061233c2d466a5a577578e53c' THEN RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_JOURNAL_DRIFT'; END IF;
  IF before_state=saved_after THEN RETURN; END IF;
  IF before_state IS DISTINCT FROM saved_before THEN RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_REAPPLY_DRIFT'; END IF;
 ELSE
  IF md5(definition) IS DISTINCT FROM '6ed7a23d71777bcc80947f8c097982f6'
  OR (SELECT pg_get_userbyid(proowner)<>'postgres' OR NOT prosecdef OR provolatile<>'v'
   OR proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog','lock_timeout=500ms','statement_timeout=25s']::text[]
   OR proacl::text IS DISTINCT FROM '{postgres=X/postgres}' FROM pg_proc WHERE oid='private.process_file_job_v1()'::regprocedure)
  THEN RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_WORKER_DRIFT'; END IF;
  INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
  VALUES('preview_wait_before_parent_lock_v1',before_state);
 END IF;
 old_fragment:=E'  PERFORM private.file_job_authorize_v1(job.batch_id,job.kind);\n  PERFORM 1 FROM public.promob_import_batches WHERE id=job.batch_id FOR SHARE;';
 new_fragment:=$replacement$  PERFORM private.file_job_authorize_v1(job.batch_id,job.kind);
  -- A committed MVCC status is sufficient to defer work. Do not ask for a
  -- conflicting parent SHARE lock while PCP is still constructing that lot.
  IF job.kind='external_preview' AND (
   NOT EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=job.batch_id AND lower(btrim(status)) IN('completed','processed','imported'))
   OR EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE batch_id=job.batch_id AND state='applying')) THEN
   DELETE FROM private.file_job_context_v1 WHERE txid=txid_current();
   UPDATE private.file_jobs_v1 SET
    state=CASE WHEN EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=job.batch_id AND lower(btrim(status)) IN('completed','processed','imported')) THEN 'queued' ELSE 'waiting_pcp' END,
    consecutive_failures=0,last_error_code=NULL,last_error=NULL,
    lease_until=NULL,next_attempt_at=clock_timestamp()+interval '3 seconds',updated_at=clock_timestamp()
    WHERE id=job.id AND execution_token=job.execution_token;
   RETURN private.file_job_receipt_v1(job.id);
  END IF;
  PERFORM 1 FROM public.promob_import_batches WHERE id=job.batch_id FOR SHARE;$replacement$;
 rewritten:=replace(definition,old_fragment,new_fragment);
 IF rewritten=definition THEN RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_LOCK_ANCHOR_MISSING'; END IF;
 -- The original eligibility check remains after the parent lock, covering
 -- lifecycle/apply changes racing with the optimistic deferral above.
 old_fragment:=E'     lease_until=NULL,next_attempt_at=clock_timestamp()+interval ''3 seconds'',updated_at=clock_timestamp() WHERE id=job.id;';
 new_fragment:=E'     consecutive_failures=0,last_error_code=NULL,last_error=NULL,\n     lease_until=NULL,next_attempt_at=clock_timestamp()+interval ''3 seconds'',updated_at=clock_timestamp() WHERE id=job.id AND execution_token=job.execution_token;';
 definition:=rewritten;rewritten:=replace(definition,old_fragment,new_fragment);
 IF rewritten=definition THEN RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_RESET_ANCHOR_MISSING'; END IF;
 EXECUTE rewritten;
 SELECT to_jsonb(p)-'prosrc' INTO current_metadata FROM pg_proc p WHERE p.oid='private.process_file_job_v1()'::regprocedure;
 IF md5(pg_get_functiondef('private.process_file_job_v1()'::regprocedure)) IS DISTINCT FROM '0c7ad09061233c2d466a5a577578e53c'
 OR current_metadata IS DISTINCT FROM metadata OR NOT coalesce(private.file_job_context_trusted_v1(),false)
 OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)
 OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN
  RAISE EXCEPTION 'FILE_JOB_PREVIEW_WAIT_POSTFLIGHT_DRIFT'; END IF;
 after_state:=jsonb_build_object('definition',pg_get_functiondef('private.process_file_job_v1()'::regprocedure),
  'definition_md5',md5(pg_get_functiondef('private.process_file_job_v1()'::regprocedure)),'metadata',current_metadata);
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=after_state WHERE name='preview_wait_before_parent_lock_v1';
END $preview_wait_before_lock$;

-- SOURCE 20261030151951_actor_early_if_capacity_v3.sql
-- Return a real Auth UID before planning the protected headless job lookup.
-- No authority cache, claims, grants, RLS policy, resource data or generation changes.

SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $actor_pre$
DECLARE b jsonb;a jsonb;f jsonb;j jsonb;s jsonb;snap jsonb;e record;entries jsonb;
BEGIN
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false) OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'ACTOR_BRANCH_CONTRACT_DRIFT'; END IF;
 SELECT (SELECT jsonb_object_agg(expected_fn.identity,jsonb_build_object('definition',pg_get_functiondef(p.oid),'definition_md5',md5(pg_get_functiondef(p.oid)),'source_md5',md5(p.prosrc),'language',l.lanname,'catalog',to_jsonb(p)-'prosrc'-'prolang') ORDER BY expected_fn.identity) FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected_fn(identity,before_md5,after_md5,language,acl,definer) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected_fn.identity) LEFT JOIN pg_language l ON l.oid=p.prolang) INTO f;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 x;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 snap:=jsonb_build_object('functions',f,'function_journal',j,'status_contract',s);
 SELECT before_snapshot,after_snapshot INTO b,a FROM private.file_job_contract_journal_v1 WHERE name='actor_early_if_capacity_v3' FOR UPDATE;
 IF FOUND THEN
 FOR e IN SELECT * FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected(identity,before_md5,after_md5,language,acl,definer) LOOP
 IF b->'functions'->e.identity->>'source_md5' IS DISTINCT FROM e.before_md5
 OR b->'functions'->e.identity->>'definition_md5' IS DISTINCT FROM md5(b->'functions'->e.identity->>'definition')
 OR b->'functions'->e.identity->>'language' IS DISTINCT FROM e.language
 OR (a IS NOT NULL AND (a->'functions'->e.identity->>'source_md5' IS DISTINCT FROM e.after_md5
 OR a->'functions'->e.identity->>'definition_md5' IS DISTINCT FROM md5(a->'functions'->e.identity->>'definition')
 OR a->'functions'->e.identity->>'language' IS DISTINCT FROM 'plpgsql'
 OR a->'functions'->e.identity->'catalog' IS DISTINCT FROM b->'functions'->e.identity->'catalog'))
 THEN RAISE EXCEPTION 'ACTOR_BRANCH_SNAPSHOT_DRIFT: %',e.identity; END IF;
 END LOOP;
 IF snap IS NOT DISTINCT FROM b OR snap IS NOT DISTINCT FROM a THEN RETURN;END IF;
 RAISE EXCEPTION 'ACTOR_BRANCH_REAPPLY_DRIFT';END IF;
 FOR e IN SELECT * FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected(identity,before_md5,after_md5,language,acl,definer) LOOP
 IF f->e.identity->>'source_md5' IS DISTINCT FROM e.before_md5 OR f->e.identity->>'language' IS DISTINCT FROM e.language
 OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(e.identity)
 AND pg_get_userbyid(p.proowner)='postgres' AND p.prosecdef=e.definer AND p.provolatile='s'
 AND p.proacl::text IS NOT DISTINCT FROM e.acl AND p.proconfig IS NOT DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
 AND NOT p.proisstrict AND NOT p.proretset AND NOT p.proleakproof AND p.proparallel='u' AND p.prosupport=0)
 OR EXISTS(SELECT 1 FROM private.file_job_function_journal_v1 WHERE identity=e.identity)
 THEN RAISE EXCEPTION 'ACTOR_BRANCH_BASELINE_DRIFT: %',e.identity;END IF;
 END LOOP;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot) VALUES('actor_early_if_capacity_v3',snap);
END $actor_pre$;
CREATE OR REPLACE FUNCTION private.file_job_actor_v1() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF actor IS NOT NULL THEN RETURN actor;END IF;
 RETURN (SELECT j.created_by FROM private.file_job_context_v1 c
 JOIN private.file_jobs_v1 j ON j.id=c.job_id AND j.execution_token=c.execution_token
 WHERE c.txid=txid_current() AND j.lease_until>clock_timestamp()
 AND j.state IN('validating','processing') AND private.file_job_context_trusted_v1());
END
$function$;
CREATE OR REPLACE FUNCTION private.file_job_sector_v1() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE result uuid;
BEGIN
 IF auth.uid() IS NOT NULL THEN RETURN NULL;END IF;
 SELECT j.sector_id INTO result FROM private.file_job_context_v1 c
 JOIN private.file_jobs_v1 j ON j.id=c.job_id AND j.execution_token=c.execution_token
 WHERE c.txid=txid_current() AND j.lease_until>clock_timestamp()
 AND j.state IN('validating','processing') AND private.file_job_context_trusted_v1();
 RETURN result;
END
$function$;
CREATE OR REPLACE FUNCTION private.consultation_piece_workspace_proven_v2() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $proof$
BEGIN
 -- A caller input or cached actor never establishes this proof. Keep the real
 -- public-table RLS in force; this only avoids repeating an equivalent check.
 IF current_user<>'authenticated'
 OR NOT row_security_active('public.production_pieces'::regclass)
 OR NOT has_table_privilege(current_user,'public.production_pieces','SELECT')
 OR NOT has_table_privilege(current_user,to_regclass('private.ws_authorized_ownership_v2'),'SELECT')
 OR NOT has_table_privilege(current_user,to_regclass('private.ws_authorized_unowned_v2'),'SELECT')
 THEN RETURN false; END IF;
 IF NOT coalesce((SELECT c.relrowsecurity AND pg_get_userbyid(c.relowner)='postgres'
 FROM pg_class c WHERE c.oid='public.production_pieces'::regclass),false)
 OR NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid='public.production_pieces'::regclass
 AND p.polname='workspace_selected_read' AND NOT p.polpermissive AND p.polcmd='r'
 AND p.polroles=ARRAY[(SELECT oid FROM pg_roles WHERE rolname='authenticated')]::oid[]
 AND p.polwithcheck IS NULL AND md5(pg_get_expr(p.polqual,p.polrelid))='f5b4b1199e7325c018d93965a87f993b')
 OR NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=to_regclass('private.ws_ownership')
 AND c.contype='p' AND NOT c.condeferrable AND c.convalidated
 AND pg_get_constraintdef(c.oid)='PRIMARY KEY (relation_name, resource_id)')
 OR EXISTS(SELECT 1 FROM (VALUES
('private.ws_authorized_ownership_v2','8efa08ac8e8859a4cfe16c69e08c3bd7','{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=r/postgres}'),
('private.ws_authorized_unowned_v2','6f3e3c496d3cd6bf1d89d2953c283bf7','{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=r/postgres}')
 ) expected(identity,source_md5,acl) LEFT JOIN pg_class c ON c.oid=to_regclass(expected.identity)
 WHERE c.oid IS NULL OR c.relkind<>'v' OR pg_get_userbyid(c.relowner)<>'postgres'
 OR c.reloptions IS DISTINCT FROM ARRAY['security_barrier=true','security_invoker=false']::text[]
 OR (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(c.relacl) x) IS DISTINCT FROM
 (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(expected.acl::aclitem[]) x)
 OR md5(pg_get_viewdef(c.oid))<>expected.source_md5)
 OR EXISTS(SELECT 1 FROM (VALUES
('private.sector_is_admin()','0ac32eb1efc30d0b4f6cac4714b6d011','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','sql'),
('private.sector_can_read(uuid)','c7d62a202e7d73cb408fe3380ceb2699','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','sql'),
('private.ws_requested_sector()','3cc1b6b86cdf27afea9b6b537fcaa0a9','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','plpgsql'),
('private.ws_matches_in_sector(uuid,text,jsonb)','37db56c663b5bbb8fc68a82b34de25db','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','plpgsql'),
('private.file_job_actor_v1()','bb4248067dcbb8b214271be717658214','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres}','plpgsql'),
('private.file_job_sector_v1()','f978308e2acc96da9f1f206f2ab620ae','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres}','plpgsql'),
('auth.uid()','cdef18c69c4f4cbbced2eaf81e628b49','supabase_auth_admin',false,'s',NULL::text[],'{=X/supabase_auth_admin,supabase_auth_admin=X/supabase_auth_admin,dashboard_user=X/supabase_auth_admin}','sql'),
('auth.role()','f31486fed08a7402e89d4aa71b0ad273','supabase_auth_admin',false,'s',NULL::text[],'{=X/supabase_auth_admin,supabase_auth_admin=X/supabase_auth_admin,dashboard_user=X/supabase_auth_admin}','sql')
 ) expected(identity,source_md5,owner,definer,volatility,config,acl,language)
 LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected.identity)
 LEFT JOIN pg_language l ON l.oid=p.prolang
 WHERE p.oid IS NULL OR md5(p.prosrc)<>expected.source_md5
 OR pg_get_userbyid(p.proowner)<>expected.owner OR p.prosecdef<>expected.definer
 OR p.provolatile::text<>expected.volatility OR p.proconfig IS DISTINCT FROM expected.config
 OR (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(p.proacl) x) IS DISTINCT FROM
 (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(expected.acl::aclitem[]) x)
 OR l.lanname<>expected.language OR p.proisstrict OR p.proretset OR p.proleakproof
 OR p.proparallel<>'u' OR p.prosupport<>0)
 THEN RETURN false; END IF;
 BEGIN
  RETURN auth.uid() IS NOT NULL AND auth.role()='authenticated' AND private.ws_requested_sector() IS NOT NULL;
 EXCEPTION WHEN data_exception OR insufficient_privilege THEN RETURN false;
 END;
END $proof$;

DO $actor_post$
DECLARE b jsonb;a jsonb;f jsonb;j jsonb;s jsonb;snap jsonb;e record;entries jsonb;
BEGIN
 SELECT before_snapshot,after_snapshot INTO STRICT b,a FROM private.file_job_contract_journal_v1 WHERE name='actor_early_if_capacity_v3' FOR UPDATE;
 FOR e IN SELECT * FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected(identity,before_md5,after_md5,language,acl,definer) LOOP
 IF b->'functions'->e.identity->>'source_md5' IS DISTINCT FROM e.before_md5
 OR b->'functions'->e.identity->>'definition_md5' IS DISTINCT FROM md5(b->'functions'->e.identity->>'definition')
 OR b->'functions'->e.identity->>'language' IS DISTINCT FROM e.language
 OR (a IS NOT NULL AND (a->'functions'->e.identity->>'source_md5' IS DISTINCT FROM e.after_md5
 OR a->'functions'->e.identity->>'definition_md5' IS DISTINCT FROM md5(a->'functions'->e.identity->>'definition')
 OR a->'functions'->e.identity->>'language' IS DISTINCT FROM 'plpgsql'
 OR a->'functions'->e.identity->'catalog' IS DISTINCT FROM b->'functions'->e.identity->'catalog'))
 THEN RAISE EXCEPTION 'ACTOR_BRANCH_SNAPSHOT_DRIFT: %',e.identity; END IF;
 END LOOP;
 SELECT (SELECT jsonb_object_agg(expected_fn.identity,jsonb_build_object('definition',pg_get_functiondef(p.oid),'definition_md5',md5(pg_get_functiondef(p.oid)),'source_md5',md5(p.prosrc),'language',l.lanname,'catalog',to_jsonb(p)-'prosrc'-'prolang') ORDER BY expected_fn.identity) FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected_fn(identity,before_md5,after_md5,language,acl,definer) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected_fn.identity) LEFT JOIN pg_language l ON l.oid=p.prolang) INTO f;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 x;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 snap:=jsonb_build_object('functions',f,'function_journal',j,'status_contract',s);
 IF a IS NOT NULL AND snap IS NOT DISTINCT FROM a THEN RETURN;END IF;
 FOR e IN SELECT * FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected(identity,before_md5,after_md5,language,acl,definer) LOOP
 IF f->e.identity->>'source_md5' IS DISTINCT FROM e.after_md5 OR f->e.identity->>'language' IS DISTINCT FROM 'plpgsql'
 OR f->e.identity->'catalog' IS DISTINCT FROM b->'functions'->e.identity->'catalog'
 THEN RAISE EXCEPTION 'ACTOR_BRANCH_AFTER_DRIFT: %',e.identity;END IF;
 IF e.definer AND ((SELECT count(*) FROM jsonb_array_elements(b->'status_contract'->'contract'->'functions') x
 WHERE x->>'signature'=e.identity AND x->>'body_md5'=b->'functions'->e.identity->>'definition_md5') IS DISTINCT FROM 1::bigint)
 THEN RAISE EXCEPTION 'ACTOR_BRANCH_SEAL_REQUIRED: %',e.identity;END IF;
 END LOOP;
 IF j IS DISTINCT FROM b->'function_journal' OR s IS DISTINCT FROM b->'status_contract' THEN RAISE EXCEPTION 'ACTOR_BRANCH_ENVELOPE_DRIFT';END IF;
 SELECT jsonb_agg(CASE WHEN x->>'signature' IN('private.file_job_actor_v1()','private.file_job_sector_v1()')
 THEN jsonb_set(x,'{body_md5}',f->(x->>'signature')->'definition_md5') ELSE x END ORDER BY n)
 INTO entries FROM jsonb_array_elements(s->'contract'->'functions') WITH ORDINALITY v(x,n);
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',entries) WHERE singleton;
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) OR NOT coalesce(private.collection_piece_status_contract_valid_v1(),false) OR NOT coalesce(private.collection_piece_details_contract_valid_v1(),false) THEN RAISE EXCEPTION 'ACTOR_BRANCH_CONTRACT_DRIFT'; END IF;
 SELECT (SELECT jsonb_object_agg(expected_fn.identity,jsonb_build_object('definition',pg_get_functiondef(p.oid),'definition_md5',md5(pg_get_functiondef(p.oid)),'source_md5',md5(p.prosrc),'language',l.lanname,'catalog',to_jsonb(p)-'prosrc'-'prolang') ORDER BY expected_fn.identity) FROM (VALUES
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','bb4248067dcbb8b214271be717658214','sql','{postgres=X/postgres,authenticated=X/postgres}',true),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','f978308e2acc96da9f1f206f2ab620ae','sql','{postgres=X/postgres}',true),
('private.consultation_piece_workspace_proven_v2()','e1ae6a1ee7a37ba9daacb41d5a9a1b1e','ef2b89629ddf76fe4d01589ba89c70f9','plpgsql','{postgres=X/postgres,authenticated=X/postgres}',false)
) expected_fn(identity,before_md5,after_md5,language,acl,definer) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected_fn.identity) LEFT JOIN pg_language l ON l.oid=p.prolang) INTO f;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY identity),'[]') INTO j FROM private.file_job_function_journal_v1 x;
 SELECT to_jsonb(c) INTO STRICT s FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 snap:=jsonb_build_object('functions',f,'function_journal',j,'status_contract',s);
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=snap WHERE name='actor_early_if_capacity_v3';
END $actor_post$;

-- SOURCE 20261101210000_durable_context_plan_reuse_v1.sql
-- Reuse the catalog query's SPI plan, never its authorization result.
-- The six current owners, RLS flags, policies and three roles' ACLs are read
-- on every call. Actor, lease, token and profile checks remain unchanged.

SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $context_plan$
DECLARE original text; source text; metadata jsonb; after_metadata jsonb;
 saved jsonb; before_state jsonb; after_state jsonb; journal record; revised jsonb; slot integer;
BEGIN
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE state NOT IN('completed','failed','conflict','stopped'))
 OR EXISTS(SELECT 1 FROM private.file_job_context_v1) THEN RAISE EXCEPTION 'CONTEXT_PLAN_DRAIN_REQUIRED'; END IF;
 SELECT pg_get_functiondef(p.oid),p.prosrc,to_jsonb(p)-'prosrc'-'prolang' INTO STRICT original,source,metadata
 FROM pg_proc p WHERE oid='private.file_job_context_trusted_v1()'::regprocedure;
 SELECT to_jsonb(c) INTO STRICT saved FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton FOR UPDATE;
 before_state:=jsonb_build_object('definition',original,'metadata',metadata,'status_contract',saved);
 SELECT * INTO journal FROM private.file_job_contract_journal_v1 WHERE name='context_plan_reuse_v1' FOR UPDATE;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'CONTEXT_PLAN_BASELINE_DRIFT'; END IF;
 IF FOUND THEN
  IF journal.before_snapshot IS NULL OR journal.after_snapshot IS NULL THEN RAISE EXCEPTION 'CONTEXT_PLAN_INCOMPLETE_JOURNAL'; END IF;
  IF before_state=journal.after_snapshot THEN RETURN; END IF;
  IF before_state IS DISTINCT FROM journal.before_snapshot THEN RAISE EXCEPTION 'CONTEXT_PLAN_REAPPLY_DRIFT'; END IF;
 END IF;
 IF md5(original)<>'86a385e81e1ef764b24620f028c77b55' OR md5(source)<>'a4f1e5aadaf09d91747a46714f645266'
 OR metadata->>'proowner' IS DISTINCT FROM (SELECT oid::text FROM pg_roles WHERE rolname='postgres')
 OR metadata->>'prosecdef'<>'true' OR metadata->>'provolatile'<>'s'
 OR metadata->'proconfig' IS DISTINCT FROM '["search_path=pg_catalog"]'::jsonb
 OR metadata->'proacl' IS DISTINCT FROM '["postgres=X/postgres"]'::jsonb
 OR NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'CONTEXT_PLAN_BASELINE_DRIFT'; END IF;
 IF journal.name IS NULL THEN INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot) VALUES('context_plan_reuse_v1',before_state); END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION private.file_job_context_trusted_v1() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS %L',E'\nBEGIN\n RETURN ('||btrim(source)||E');\nEND\n');
 SELECT to_jsonb(p)-'prosrc'-'prolang' INTO STRICT after_metadata FROM pg_proc p WHERE oid='private.file_job_context_trusted_v1()'::regprocedure;
 IF after_metadata IS DISTINCT FROM metadata THEN RAISE EXCEPTION 'CONTEXT_PLAN_METADATA_DRIFT'; END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(saved->'contract'->'functions') e WHERE e->>'signature'='private.file_job_context_trusted_v1()')<>1 THEN RAISE EXCEPTION 'CONTEXT_PLAN_SEAL_ENTRY_DRIFT'; END IF;
 SELECT jsonb_agg(CASE WHEN e->>'signature'='private.file_job_context_trusted_v1()' THEN jsonb_set(e,'{body_md5}',to_jsonb(md5(pg_get_functiondef('private.file_job_context_trusted_v1()'::regprocedure)))) ELSE e END ORDER BY ordinality)
 INTO revised FROM jsonb_array_elements(saved->'contract'->'functions') WITH ORDINALITY entries(e,ordinality);
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=jsonb_set(contract,'{functions}',revised) WHERE singleton;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'CONTEXT_PLAN_POSTFLIGHT_FAILED'; END IF;
 SELECT jsonb_build_object('definition',pg_get_functiondef(p.oid),'metadata',to_jsonb(p)-'prosrc'-'prolang',
 'status_contract',(SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton))
 INTO STRICT after_state FROM pg_proc p WHERE oid='private.file_job_context_trusted_v1()'::regprocedure;
 IF journal.after_snapshot IS NOT NULL AND after_state IS DISTINCT FROM journal.after_snapshot THEN RAISE EXCEPTION 'CONTEXT_PLAN_REAPPLY_POSTFLIGHT_DRIFT'; END IF;
 UPDATE private.file_job_contract_journal_v1 SET after_snapshot=after_state WHERE name='context_plan_reuse_v1';
END $context_plan$;

-- SOURCE 20261102001500_pcp_csv_admission_parent_locks_v1.sql
-- Preserve the PCP writer mutex while allowing the CSV receipt's stable-key
-- reference. Processing/lifecycle authorization and the 500ms budget remain.

SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $admission_locks$
DECLARE item record; definition text; source text; metadata jsonb; before_state jsonb; after_state jsonb;
 saved record; old_fragment text; new_fragment text; rewritten text; changed integer; slot integer; cache_ok boolean;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'ADMISSION_LOCK_OWNER_REQUIRED'; END IF;
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE state NOT IN('completed','failed','conflict','stopped') OR lease_until IS NOT NULL)
 OR EXISTS(SELECT 1 FROM private.file_job_context_v1) THEN RAISE EXCEPTION 'ADMISSION_LOCK_DRAIN_REQUIRED'; END IF;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'ADMISSION_LOCK_BASELINE_DRIFT'; END IF;
 IF to_regprocedure('private.consultation_cache_proven_v3()') IS NOT NULL THEN
  EXECUTE 'SELECT private.consultation_cache_proven_v3()' INTO cache_ok;
  IF cache_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'ADMISSION_LOCK_CACHE_DRIFT'; END IF;
 END IF;
 SELECT jsonb_build_object('functions',jsonb_agg(jsonb_build_object('identity',v.identity,'definition',pg_get_functiondef(p.oid),'metadata',to_jsonb(p)-'prosrc') ORDER BY v.identity),
  'function_journal',(SELECT to_jsonb(j) FROM private.file_job_function_journal_v1 j WHERE identity='public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'))
 INTO before_state FROM(VALUES('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'),('public.queue_external_packaging_preview_v1(uuid,text,text,jsonb)'))v(identity)
 JOIN pg_proc p ON p.oid=to_regprocedure(v.identity);
 SELECT * INTO saved FROM private.file_job_contract_journal_v1 WHERE name='pcp_csv_admission_parent_locks_v1' FOR UPDATE;
 IF FOUND THEN
  IF saved.before_snapshot IS NULL OR saved.after_snapshot IS NULL THEN RAISE EXCEPTION 'ADMISSION_LOCK_INCOMPLETE_JOURNAL'; END IF;
  IF before_state=saved.after_snapshot THEN RETURN; END IF;
  IF before_state IS DISTINCT FROM saved.before_snapshot THEN RAISE EXCEPTION 'ADMISSION_LOCK_REAPPLY_DRIFT'; END IF;
 END IF;
 IF (before_state->'function_journal'->>'after_hash') IS DISTINCT FROM 'fd9ba08dd9fc377eec98e432f672ec95'
 THEN RAISE EXCEPTION 'ADMISSION_LOCK_PCP_JOURNAL_DRIFT'; END IF;
 FOR item IN SELECT * FROM(VALUES
  ('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)','27be9fae96048e96c84230ec64cd6e0d','fd9ba08dd9fc377eec98e432f672ec95',
   '["postgres=X/postgres","service_role=X/postgres","authenticated=X/postgres"]'::jsonb,
   E'  FROM sector_workspace.promob_import_batches\n  WHERE id = p_batch_id\n  FOR UPDATE;',
   E'  FROM sector_workspace.promob_import_batches\n  WHERE id = p_batch_id\n  FOR NO KEY UPDATE;'),
  ('public.queue_external_packaging_preview_v1(uuid,text,text,jsonb)','c4389e7d631d52f2a54f87c03b876037','7f432190d9e3768e66796830fce6a302',
   '["postgres=X/postgres","authenticated=X/postgres"]'::jsonb,
   E' PERFORM 1 FROM public.promob_import_batches WHERE id=p_batch_id FOR SHARE;',
   E' PERFORM 1 FROM public.promob_import_batches WHERE id=p_batch_id FOR KEY SHARE;\n -- Recheck live authority after acquiring the stable parent reference.\n selected:=private.file_job_authorize_v1(p_batch_id,''external_preview'');')
 )v(identity,source_md5,definition_md5,acl,before_fragment,after_fragment) LOOP
  SELECT pg_get_functiondef(p.oid),p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT definition,source,metadata
  FROM pg_proc p WHERE p.oid=to_regprocedure(item.identity);
  IF md5(source) IS DISTINCT FROM item.source_md5 OR md5(definition) IS DISTINCT FROM item.definition_md5
  OR metadata->'proacl' IS DISTINCT FROM item.acl OR metadata->>'proowner' IS DISTINCT FROM (SELECT oid::text FROM pg_roles WHERE rolname='postgres')
  OR metadata->>'prosecdef'<>'true' OR metadata->>'provolatile'<>'v'
  OR cardinality(string_to_array(source,item.before_fragment))<>2 THEN
   RAISE EXCEPTION 'ADMISSION_LOCK_SOURCE_DRIFT: %',item.identity USING DETAIL=jsonb_build_object(
    'source_md5',md5(source),'definition_md5',md5(definition),'acl',metadata->'proacl',
    'owner_oid',metadata->>'proowner','owner',pg_get_userbyid((metadata->>'proowner')::oid),
    'definer',metadata->>'prosecdef','volatility',metadata->>'provolatile',
    'fragment_parts',cardinality(string_to_array(source,item.before_fragment)))::text;
  END IF;
  rewritten:=replace(definition,item.before_fragment,item.after_fragment);EXECUTE rewritten;
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=to_regprocedure(item.identity)) IS DISTINCT FROM metadata
  OR (SELECT prosrc FROM pg_proc WHERE oid=to_regprocedure(item.identity)) IS DISTINCT FROM replace(source,item.before_fragment,item.after_fragment)
  THEN RAISE EXCEPTION 'ADMISSION_LOCK_UNEXPECTED_FUNCTION_CHANGE'; END IF;
 END LOOP;
 UPDATE private.file_job_function_journal_v1 SET after_hash=md5(pg_get_functiondef('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure))
 WHERE identity='public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)' AND after_hash='fd9ba08dd9fc377eec98e432f672ec95';
 GET DIAGNOSTICS changed=ROW_COUNT;IF changed<>1 THEN RAISE EXCEPTION 'ADMISSION_LOCK_FUNCTION_JOURNAL_COUNT'; END IF;
 SELECT jsonb_build_object('functions',jsonb_agg(jsonb_build_object('identity',v.identity,'definition',pg_get_functiondef(p.oid),'metadata',to_jsonb(p)-'prosrc') ORDER BY v.identity),
  'function_journal',(SELECT to_jsonb(j) FROM private.file_job_function_journal_v1 j WHERE identity='public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'))
 INTO after_state FROM(VALUES('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'),('public.queue_external_packaging_preview_v1(uuid,text,text,jsonb)'))v(identity)
 JOIN pg_proc p ON p.oid=to_regprocedure(v.identity);
 IF saved.after_snapshot IS NOT NULL AND after_state IS DISTINCT FROM saved.after_snapshot THEN RAISE EXCEPTION 'ADMISSION_LOCK_REAPPLY_POSTFLIGHT_DRIFT'; END IF;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1()
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'ADMISSION_LOCK_POSTFLIGHT_DRIFT'; END IF;
 IF to_regprocedure('private.consultation_cache_proven_v3()') IS NOT NULL THEN
  EXECUTE 'SELECT private.consultation_cache_proven_v3()' INTO cache_ok;
  IF cache_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'ADMISSION_LOCK_CACHE_POSTFLIGHT_DRIFT'; END IF;
 END IF;
 IF saved.name IS NULL THEN INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot,after_snapshot)
 VALUES('pcp_csv_admission_parent_locks_v1',before_state,after_state); ELSE UPDATE private.file_job_contract_journal_v1 SET after_snapshot=after_state WHERE name='pcp_csv_admission_parent_locks_v1'; END IF;
END $admission_locks$;
NOTIFY pgrst,'reload schema';

DO $post$ BEGIN IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1() OR NOT private.collection_piece_details_contract_valid_v1() OR EXISTS(SELECT 1 FROM private.file_job_settings_v1 WHERE external_enabled OR pcp_enabled OR consumer_enabled) OR EXISTS(SELECT 1 FROM private.consultation_paging_config_v2 WHERE enabled OR capture_enabled) THEN RAISE EXCEPTION 'PRODUCTION_FUNCTIONAL_RELEASE_POSTFLIGHT_FAILED'; END IF; END $post$;
COMMIT;
