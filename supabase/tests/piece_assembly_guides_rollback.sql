-- Run only in capacity-test or an isolated database. Everything is rolled back.
BEGIN;
DO $test$
DECLARE actor uuid:=gen_random_uuid(); sector uuid:=gen_random_uuid(); other_sector uuid:=gen_random_uuid();
 ord uuid:=gen_random_uuid(); lot uuid:=gen_random_uuid(); piece uuid:=gen_random_uuid(); batch uuid:=gen_random_uuid();
 payload jsonb; draft jsonb; shared jsonb; guide jsonb; denied boolean; started timestamptz;
BEGIN
 INSERT INTO auth.users(id,email) VALUES(actor,actor::text||'@example.invalid');
 INSERT INTO public.profiles(id,name,email,role,active) VALUES(actor,'Assembly QA',actor::text||'@example.invalid','admin',true)
 ON CONFLICT(id) DO UPDATE SET role='admin',active=true;
 INSERT INTO public.sectors(id,name,active) VALUES(sector,'Assembly QA '||sector,true),(other_sector,'Assembly QA '||other_sector,true);
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 PERFORM set_config('request.jwt.claim.role','authenticated',true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 PERFORM set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||sector)::text,true);
 INSERT INTO public.production_orders(id,order_code,created_by) VALUES(ord,'ASSEMBLY-QA-'||ord,actor);
 INSERT INTO public.production_lots(id,order_id,lot_code,production_order_id,created_by) VALUES(lot,ord,'ASSEMBLY-QA-'||lot,ord,actor);
 INSERT INTO public.promob_import_batches(id,file_name,imported_by) VALUES(batch,'assembly-qa.csv',actor);
 INSERT INTO public.production_pieces(id,piece_uid,traceability_code,production_order_id,lot_id,piece_name,length,width,height,thickness,quantity,is_active,created_by,pcp_import_batch_id)
 VALUES(piece,'ASSEMBLY-QA-'||piece,'99001122',ord,lot,'Peça sintética',900,890,900,25,1,true,actor,batch);
 INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) VALUES('production_pieces',piece::text,sector,'request') ON CONFLICT DO NOTHING;
 payload:=jsonb_build_object('name','Módulo sintético','source','Medição QA','environment','Ambiente sintético','parts',jsonb_build_array(jsonb_build_object('piece_id',piece,'position',jsonb_build_array(0,0,0),'rotation',jsonb_build_array(0,0,0),'location','Direita, vista frontal')));
 draft:=public.assembly_workspace_v1('save',payload);
 IF (draft->>'validated')::boolean OR jsonb_array_length(draft->'parts')<>1 THEN RAISE EXCEPTION 'Draft identity failed'; END IF;
 payload:=jsonb_build_object('id',draft->'id','version',draft->'version');
 denied:=false; BEGIN PERFORM public.assembly_workspace_v1('share',payload); EXCEPTION WHEN OTHERS THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Unvalidated sharing allowed'; END IF;
 draft:=public.assembly_workspace_v1('validate',payload);
 IF NOT (draft->>'validated')::boolean THEN RAISE EXCEPTION 'Validation failed'; END IF;
 shared:=public.assembly_workspace_v1('share',payload);
 guide:=public.assembly_guide_v1(shared->>'token','99001122');
 IF (guide->'parts'->0->'piece'->>'length')::numeric<>890 OR (guide->'parts'->0->'piece'->>'width')::numeric<>900 OR (guide->'parts'->0->'piece') ? 'batch_id' THEN RAISE EXCEPTION 'External PCP source axes failed'; END IF;
 IF guide->>'selected_piece_id'<>piece::text OR guide ? 'validated_by' OR (guide->'parts'->0->'piece') ? 'environment' OR guide::text LIKE '%customer_name%' OR guide::text LIKE '%production_order_id%' THEN RAISE EXCEPTION 'External scope or redaction failed'; END IF;
 denied:=false; BEGIN PERFORM public.assembly_guide_v1(shared->>'token','88001122'); EXCEPTION WHEN OTHERS THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Foreign label allowed'; END IF;
 PERFORM set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||other_sector)::text,true);
 IF public.assembly_workspace_v1('piece',jsonb_build_object('piece_id',piece)) IS NOT NULL THEN RAISE EXCEPTION 'Cross-sector leak'; END IF;
 PERFORM set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||sector)::text,true);
 PERFORM public.assembly_workspace_v1('revoke',payload);
 denied:=false; BEGIN PERFORM public.assembly_guide_v1(shared->>'token',NULL); EXCEPTION WHEN OTHERS THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Revocation failed'; END IF;
 shared:=public.assembly_workspace_v1('share',payload);
 draft:=public.assembly_workspace_v1('save',payload||jsonb_build_object('name','Versão nova','source','Revisão QA','parts',jsonb_build_array(jsonb_build_object('piece_id',piece,'position',jsonb_build_array(10,0,0),'rotation',jsonb_build_array(0,90,0),'location','Direita, vista frontal'))));
 IF (draft->>'version')::int<>2 OR (draft->>'validated')::boolean THEN RAISE EXCEPTION 'Version invalidation failed'; END IF;
 denied:=false; BEGIN PERFORM public.assembly_guide_v1(shared->>'token',NULL); EXCEPTION WHEN OTHERS THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Stale external guide allowed'; END IF;
 denied:=false; BEGIN PERFORM public.assembly_workspace_v1('validate',payload); EXCEPTION WHEN serialization_failure THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Concurrent stale save accepted'; END IF;
 payload:=jsonb_build_object('id',draft->'id','version',draft->'version');
 PERFORM public.assembly_workspace_v1('validate',payload);
 shared:=public.assembly_workspace_v1('share',payload);
 UPDATE public.production_pieces SET length=891 WHERE id=piece;
 denied:=false; BEGIN PERFORM public.assembly_guide_v1(shared->>'token',NULL); EXCEPTION WHEN OTHERS THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Geometry change did not invalidate guide'; END IF;
IF has_table_privilege('anon','private.piece_assembly_parts','SELECT') OR has_table_privilege('authenticated','private.piece_assembly_parts','UPDATE') OR has_function_privilege('anon','public.assembly_workspace_v1(text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Unexpected direct privileges'; END IF;
END $test$;
ROLLBACK;
SELECT jsonb_build_object('assembly_assertions_passed',true,'remote_fixture_writes_committed',0) result;
