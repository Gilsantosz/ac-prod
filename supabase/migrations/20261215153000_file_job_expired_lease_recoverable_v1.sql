-- Importação que demora mais que a posse (60 s) parava de vez como "sem autorização".
-- Passa a ser tentativa recuperável, com o mesmo limite de falhas das demais demoras.
-- Autorização revogada de fato continua parando: é conferida no início de cada tentativa.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $expired_lease$
DECLARE definition text; rewritten text; metadata jsonb; slot integer;
 old_fragment constant text:=E'  GET STACKED DIAGNOSTICS err_code=RETURNED_SQLSTATE,err_message=MESSAGE_TEXT;\n';
 new_fragment constant text:=old_fragment||$fragment$  -- A identidade do autor só vale enquanto a posse de 60 s vale. Se o checkpoint passou disso,
  -- 42501 e 55000 são efeito da demora, não de perda de acesso: a próxima tentativa, com posse
  -- nova, confere a autorização do zero e só então para de verdade.
  IF err_code IN('42501','55000') AND job.lease_until<=clock_timestamp() THEN err_code:='57014'; END IF;
$fragment$;
BEGIN
 IF current_user<>'postgres' OR NOT coalesce(private.file_job_context_trusted_v1(),false) THEN RAISE EXCEPTION 'FILE_JOB_EXPIRED_LEASE_AUTHORITY_DRIFT'; END IF;
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT definition,metadata
 FROM pg_proc p WHERE p.oid='private.process_file_job_v1()'::regprocedure;
 IF md5(definition)='f158dd9d69f2851306762d530eaa727c' THEN RETURN; END IF;
 IF md5(definition) IS DISTINCT FROM '0c7ad09061233c2d466a5a577578e53c' THEN RAISE EXCEPTION 'FILE_JOB_EXPIRED_LEASE_WORKER_DRIFT'; END IF;
 rewritten:=replace(definition,old_fragment,new_fragment);
 EXECUTE rewritten;
 IF md5(pg_get_functiondef('private.process_file_job_v1()'::regprocedure)) IS DISTINCT FROM 'f158dd9d69f2851306762d530eaa727c'
 OR (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid='private.process_file_job_v1()'::regprocedure) IS DISTINCT FROM metadata
 OR NOT coalesce(private.file_job_context_trusted_v1(),false) THEN RAISE EXCEPTION 'FILE_JOB_EXPIRED_LEASE_POSTFLIGHT_DRIFT'; END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot,after_snapshot)
 VALUES('expired_lease_recoverable_v1',
  jsonb_build_object('definition',definition,'definition_md5',md5(definition),'metadata',metadata),
  jsonb_build_object('definition',rewritten,'definition_md5',md5(rewritten),'metadata',metadata))
 ON CONFLICT (name) DO NOTHING;
END $expired_lease$;
COMMIT;
