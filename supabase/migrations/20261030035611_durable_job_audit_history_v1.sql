BEGIN;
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
COMMIT;
