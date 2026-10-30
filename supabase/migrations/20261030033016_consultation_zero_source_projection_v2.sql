-- A valid official header-only file still needs a completed source projection
-- head. Preserve generation, features, industrial effects, owner and exact ACL.
BEGIN;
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
COMMIT;
