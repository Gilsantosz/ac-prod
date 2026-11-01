import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const {PGlite}=await import(process.env.PGLITE_MODULE);
const db=new PGlite();
const read=p=>fs.readFile(new URL(p,import.meta.url),'utf8');
const repo=new URL('../../',import.meta.url);
const readRepo=p=>fs.readFile(new URL(p,repo),'utf8');
const processorBefore=await read('./fixtures/collection-final-decision-baseline.sql');
const processorAfter=await read('./fixtures/collection-final-decision-optimized.sql');
const projectionBefore=await read('./fixtures/collection-final-projection-baseline.sql');
const projectionAfter=await read('./fixtures/collection-final-projection-optimized.sql');
const relayBlock=await read('./fixtures/collection-final-relay-block.sql');
const actor='00000000-0000-0000-0000-000000000002',device='aaaaaaaa-1111-1111-1111-111111111111';
const committed='2026-10-14T14:00:00.123456-03:00';
let failed=false;let checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
const processorSignature='private.process_collection_batch_v3(text,jsonb)';
const projectionSignature='private.process_collection_projection_batch_v3(text,jsonb)';
async function maintenance(){await db.query("SELECT set_config('request.jwt.claim.sub','',false),set_config('request.jwt.claim.role','service_role',false)");}
try{
 let core=processorAfter.replace('  v_defer_final_broadcast boolean := false;\n','').replace("\n\n  -- Eligibility is captured with the canonical decision; it is not a grant.\n  v_defer_final_broadcast := coalesce(v_broadcast_enabled, false)\n    AND private.collection_immediate_context_active_v3()\n    AND to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL;",'').replace(")) || CASE WHEN v_defer_final_broadcast\n          THEN jsonb_build_object('deferred_final_broadcast', true)\n          ELSE '{}'::jsonb END","))").replace('         AND NOT v_defer_final_broadcast\n','');
 eq(core,processorBefore);
 eq(projectionAfter.replace('  v_final_broadcast_payload jsonb;\n  v_final_receipt record;\n','').replace(relayBlock+'\n',''),projectionBefore);
 assert.ok(relayBlock.includes('FOR UPDATE'));checks++;
 assert.ok(!relayBlock.includes('current_stage')&&!relayBlock.includes('production_pieces'));checks++;
 const fixture=await readRepo('tests/sectors/workspace-fixture.sql');await db.exec(fixture);
 await db.exec(`CREATE SCHEMA realtime;CREATE SCHEMA pgmq;
 CREATE TABLE public.coletas_producao(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),client_event_id text UNIQUE,pipeline_version integer,worker_id text,device_id text,decision_committed_at timestamptz,broadcasted_at timestamptz,projected_at timestamptz,updated_at timestamptz,resultado jsonb);
 CREATE TABLE public.production_collection_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid());
 CREATE TABLE private.collection_immediate_context_v3(backend_pid integer NOT NULL,transaction_id xid8 NOT NULL,auth_user_id uuid NOT NULL,receipt_id uuid NOT NULL REFERENCES coletas_producao(id),PRIMARY KEY(backend_pid,transaction_id,receipt_id));
 ALTER TABLE private.collection_immediate_context_v3 ENABLE ROW LEVEL SECURITY;REVOKE ALL ON private.collection_immediate_context_v3 FROM PUBLIC,anon,authenticated,service_role;
 CREATE TABLE public.collection_projection_outbox(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),client_event_id text,projection_revision integer,projection_kind text,previous_decision text,reading_id uuid,piece_id uuid,lot_id uuid,cell_id uuid,machine_id uuid,operator_id uuid,shift_snapshot text,step_code text,decision text,quantity integer,payload jsonb,queue_message_id bigint,projected_at timestamptz,created_at timestamptz DEFAULT now(),UNIQUE(client_event_id,projection_revision));
 CREATE TABLE public.fixture_queue(msg_id bigserial PRIMARY KEY,queue_name text,message jsonb,archived boolean DEFAULT false);
 CREATE TABLE public.fixture_relays(id bigserial PRIMARY KEY,event text,topic text,payload jsonb,is_private boolean);
 CREATE TABLE public.fixture_projection_effects(client_event_id text PRIMARY KEY,effect_count integer);
 CREATE FUNCTION pgmq.send(p_queue text,p_message jsonb) RETURNS bigint LANGUAGE plpgsql AS $$DECLARE result bigint;BEGIN INSERT INTO fixture_queue(queue_name,message) VALUES(p_queue,p_message) RETURNING msg_id INTO result;RETURN result;END;$$;
 CREATE FUNCTION realtime.send(p_payload jsonb,p_event text,p_topic text,p_private boolean) RETURNS void LANGUAGE plpgsql AS $$BEGIN IF current_setting('fixture.fail_event_send',true)='on' AND p_topic LIKE 'collection:event:%' THEN RAISE EXCEPTION 'FIXTURE_REALTIME_SECOND_SEND_FAILED' USING ERRCODE='08006';END IF;INSERT INTO fixture_relays(event,topic,payload,is_private) VALUES(p_event,p_topic,p_payload,p_private);END;$$;
 `);
 await db.exec(await read('./fixtures/collection-final-context-baseline.sql'));
 await db.exec('REVOKE ALL ON FUNCTION private.collection_immediate_context_active_v3() FROM PUBLIC,anon,authenticated,service_role');
 await db.exec(await read('./fixtures/collection-final-enqueue-baseline.sql'));
 await db.exec(processorBefore);await db.exec(projectionBefore);
 for(const signature of [processorSignature,projectionSignature])await db.exec(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC,anon,authenticated,service_role`);
 const definitions=async()=>(await db.query(`SELECT p.oid::regprocedure::text signature,pg_get_functiondef(p.oid) definition,p.proowner,p.proacl,p.proconfig,p.prosecdef,p.provolatile FROM pg_proc p WHERE p.oid=ANY(SELECT x::regprocedure FROM unnest($1::text[])x) ORDER BY p.oid::regprocedure::text`,[[processorSignature,projectionSignature]])).rows;
 // Execute the canonical decision/projector blocks and the actual deferred
 // rollback (including its pending-delivery guard). Release-audit code belongs
 // to the separate live release contract and is not replaced by this fixture.
 const canonical=await readRepo('supabase/migrations/20261014171804_collection_immediate_progress_isolation.sql');
 const start=canonical.indexOf('-- Additive journal for exact deferred-final function rollback.');
 const end=canonical.indexOf('DO $audit$',start);
 if(start<0||end<=start)throw Error('Canonical final-deferred patch boundaries changed');
 const migration=canonical.slice(start,end);
 const canonicalRollback=await readRepo('supabase/rollbacks/20261014171804_collection_immediate_progress_isolation.sql');
 const firstRollback=canonicalRollback.indexOf('DO $rollback$');
 const progressRollback=canonicalRollback.indexOf('DO $rollback$',firstRollback+'DO $rollback$'.length);
 if(firstRollback<0||progressRollback<0)throw Error('Canonical deferred rollback boundaries changed');
 const rollback=canonicalRollback.slice(0,progressRollback);
 const original=await definitions();await db.exec(migration);const optimized=await definitions();
 eq(original.map(({definition,...m})=>m),optimized.map(({definition,...m})=>m));
 eq(optimized.find(x=>x.signature===processorSignature).definition.trim(),processorAfter.trim());
 eq(optimized.find(x=>x.signature===projectionSignature).definition.trim(),projectionAfter.trim());
 await db.exec(migration);eq(await definitions(),optimized);
 await db.exec(optimized.find(x=>x.signature===processorSignature).definition.replace('  v_defer_final_broadcast boolean := false;','  -- Intentional fixture drift\n  v_defer_final_broadcast boolean := false;'));
 let drift;try{await db.exec(migration);}catch(e){drift=e.message;}eq(drift,'COLLECTION_FINAL_DEFERRED_BASELINE_CHANGED: decision');
 let rollbackDrift;try{await db.exec(rollback);}catch(e){rollbackDrift=e.message;}eq(rollbackDrift,'COLLECTION_FINAL_DEFERRED_ROLLBACK_DRIFT');
 await db.exec(optimized.find(x=>x.signature===processorSignature).definition);await db.exec(rollback);eq(await definitions(),original);
 const captureStart=processorAfter.indexOf('  v_defer_final_broadcast :=');
 const captureEnd=processorAfter.indexOf(';',captureStart)+1;
 const enqueueStart=processorAfter.indexOf('      v_outbox_id := private.enqueue_collection_projection_v3(');
 const enqueueEnd=processorAfter.indexOf('\n      );',enqueueStart)+'\n      );'.length;
 const directStart=processorAfter.indexOf('      IF v_broadcast_enabled\n         AND NOT v_defer_final_broadcast');
 const directEnd=processorAfter.indexOf('      END IF;',directStart)+'      END IF;'.length;
 assert.ok(captureStart>0&&enqueueStart>0&&directStart>0);checks++;
 // Execute the exact production capture, enqueue and direct-send blocks. The
 // surrounding fixture models already-authorized, committed canonical facts;
 // route/authorization core equivalence is proved above, not reimplemented.
 await db.exec(`CREATE FUNCTION public.fixture_decide(p_client text,p_reading uuid,p_decision text,p_bus boolean,p_immediate boolean) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,public,private,pgmq,realtime,pg_temp SET TimeZone='America/Sao_Paulo' AS $q$
 DECLARE v_item record;v_broadcast_enabled boolean:=p_bus;v_defer_final_broadcast boolean:=false;v_outbox_id uuid;v_reading_id uuid:=p_reading;v_piece public.production_pieces%ROWTYPE;v_step_code text:='cut';v_decision text:=p_decision;v_reason_code text:=CASE WHEN p_decision='approved' THEN 'APPROVED' ELSE 'PIECE_NOT_FOUND' END;v_finished_at timestamptz:='${committed}';receipt_id uuid;
 BEGIN
 INSERT INTO public.coletas_producao(client_event_id,pipeline_version,worker_id,device_id,decision_committed_at,resultado) VALUES(p_client,3,NULL,'${device}',v_finished_at,jsonb_build_object('decision',p_decision,'committed_at',v_finished_at)) ON CONFLICT(client_event_id) DO NOTHING;
 SELECT id INTO receipt_id FROM public.coletas_producao WHERE client_event_id=p_client;
 IF p_immediate THEN INSERT INTO private.collection_immediate_context_v3 VALUES(pg_backend_pid(),pg_current_xact_id(),'${actor}',receipt_id);END IF;
 SELECT p_client client_event_id,NULL::uuid cell_id,NULL::uuid machine_id,NULL::uuid operator_id,'Shift 1'::text shift_snapshot,'cut'::text step_code,1::integer quantity,'${device}'::text device_id,'live'::text source_mode,receipt_id receipt_id INTO v_item;
 ${processorAfter.slice(captureStart,captureEnd)}
 ${processorAfter.slice(enqueueStart,enqueueEnd)}
 ${processorAfter.slice(directStart,directEnd)}
 DELETE FROM private.collection_immediate_context_v3 WHERE backend_pid=pg_backend_pid() AND transaction_id=pg_current_xact_id();
 RETURN jsonb_build_object('decision',v_decision,'outbox_id',v_outbox_id,'committed_at',v_finished_at);
 END;$q$;`);
 await db.exec(`CREATE FUNCTION public.fixture_project(p_clients text[],p_job_enabled boolean DEFAULT true,p_snapshot_failure boolean DEFAULT false) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public,private,pgmq,realtime,pg_temp AS $q$
 DECLARE v_item record;v_final_broadcast_payload jsonb;v_final_receipt record;
 BEGIN
 IF NOT p_job_enabled THEN RETURN;END IF;
 CREATE TEMP TABLE IF NOT EXISTS collection_v3_projection_input AS SELECT id outbox_id,client_event_id,projection_revision,projection_kind,reading_id,decision,payload FROM public.collection_projection_outbox WHERE false;
 DELETE FROM pg_temp.collection_v3_projection_input;
 INSERT INTO pg_temp.collection_v3_projection_input SELECT outbox.id,outbox.client_event_id,outbox.projection_revision,outbox.projection_kind,outbox.reading_id,outbox.decision,outbox.payload FROM unnest(p_clients) requested(client) JOIN public.collection_projection_outbox outbox ON outbox.client_event_id=requested.client;
 INSERT INTO public.fixture_projection_effects SELECT outbox.client_event_id,1 FROM public.collection_projection_outbox outbox WHERE outbox.client_event_id=ANY(p_clients) AND outbox.projected_at IS NULL ON CONFLICT(client_event_id) DO UPDATE SET effect_count=fixture_projection_effects.effect_count+1;
 UPDATE public.collection_projection_outbox SET projected_at=clock_timestamp() WHERE client_event_id=ANY(p_clients);
 UPDATE public.fixture_queue SET archived=true WHERE message->>'client_event_id'=ANY(p_clients);
 IF p_snapshot_failure THEN RAISE EXCEPTION 'FIXTURE_SNAPSHOT_FAILURE' USING ERRCODE='22023';END IF;
 ${relayBlock}
 END;$q$;`);
 const relays=async(client)=>(await db.query("SELECT event,topic,payload,is_private FROM fixture_relays WHERE payload->>'client_event_id'=$1 ORDER BY id",[client])).rows;
 const receipt=async(client)=>(await db.query('SELECT worker_id,decision_committed_at,broadcasted_at FROM coletas_producao WHERE client_event_id=$1',[client])).rows[0];
 const outbox=async(client)=>(await db.query('SELECT * FROM collection_projection_outbox WHERE client_event_id=$1',[client])).rows[0];
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false)",[actor]);
 const decision=(await db.query("SELECT fixture_decide('IMMEDIATE',NULL,'approved',true,true) decision")).rows[0].decision;
 eq(decision.decision,'approved');eq(await relays('IMMEDIATE'),[]);
 eq((await receipt('IMMEDIATE')).worker_id,null);
 eq((await receipt('IMMEDIATE')).broadcasted_at,null);
 const intent=await outbox('IMMEDIATE');eq(intent.payload.deferred_final_broadcast,true);
 eq(Object.keys(intent.payload).sort(),['committed_at','deferred_final_broadcast','device_id','reason_code','source_mode']);
 await db.query("SELECT fixture_project(ARRAY['IMMEDIATE'],false)");eq(await relays('IMMEDIATE'),[]);eq((await outbox('IMMEDIATE')).projected_at,null);
 await db.query("SELECT set_config('fixture.fail_event_send','on',false)");
 let sendFailure;try{await db.query("SELECT fixture_project(ARRAY['IMMEDIATE'])");}catch(e){sendFailure=e.code;}
 eq(sendFailure,'08006');eq(await relays('IMMEDIATE'),[]);eq((await receipt('IMMEDIATE')).broadcasted_at,null);eq((await outbox('IMMEDIATE')).projected_at,null);
 eq((await db.query("SELECT count(*)::int n FROM fixture_projection_effects WHERE client_event_id='IMMEDIATE'")).rows,[{n:0}]);
 eq((await db.query("SELECT archived FROM fixture_queue WHERE message->>'client_event_id'='IMMEDIATE'")).rows,[{archived:false}]);
 eq((await receipt('IMMEDIATE')).decision_committed_at.toISOString(),'2026-10-14T17:00:00.123Z');
 await db.query("SELECT set_config('fixture.fail_event_send','',false)");
 let snapshotFailure;try{await db.query("SELECT fixture_project(ARRAY['IMMEDIATE'],true,true)");}catch(e){snapshotFailure=e.message;}
 eq(snapshotFailure,'FIXTURE_SNAPSHOT_FAILURE');eq((await outbox('IMMEDIATE')).projected_at,null);eq((await receipt('IMMEDIATE')).broadcasted_at,null);eq(await relays('IMMEDIATE'),[]);
 // A later canonical change must not rewrite the decision notification.
 await db.query("UPDATE coletas_producao SET resultado='{"+'"decision":"rejected","committed_at":"later"'+"}'::jsonb WHERE client_event_id='IMMEDIATE'");
 await db.query("SELECT fixture_project(ARRAY['IMMEDIATE','IMMEDIATE'])");
 const sent=await relays('IMMEDIATE');eq(sent.length,2);
 const expectedPayload={client_event_id:'IMMEDIATE',state:'APPROVED',decision:'approved',reason_code:'APPROVED',reading_id:null,committed_at:intent.payload.committed_at};
 eq(sent,[{event:'collection.finalized',topic:'collection:device:'+device,payload:expectedPayload,is_private:true},{event:'collection.finalized',topic:'collection:event:IMMEDIATE',payload:expectedPayload,is_private:true}]);
 eq((await db.query("SELECT effect_count FROM fixture_projection_effects WHERE client_event_id='IMMEDIATE'")).rows,[{effect_count:1}]);
 assert.ok((await receipt('IMMEDIATE')).broadcasted_at);checks++;
 await db.query("SELECT fixture_project(ARRAY['IMMEDIATE'])");eq(await relays('IMMEDIATE'),sent);
 await db.query("SELECT fixture_decide('IMMEDIATE',NULL,'approved',true,true)");eq(await relays('IMMEDIATE'),sent);eq((await outbox('IMMEDIATE')).payload,intent.payload);
 await maintenance();
 await db.query("SELECT fixture_decide('ASYNC',NULL,'rejected',true,false)");eq((await relays('ASYNC')).length,2);eq((await outbox('ASYNC')).payload.deferred_final_broadcast,undefined);
 await db.query("SELECT fixture_project(ARRAY['ASYNC'])");eq((await relays('ASYNC')).length,2);
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false)",[actor]);
 await db.query("SELECT fixture_decide('OFF',NULL,'approved',false,true)");eq(await relays('OFF'),[]);eq((await outbox('OFF')).payload.deferred_final_broadcast,undefined);
 await db.query("SELECT fixture_project(ARRAY['OFF'])");eq(await relays('OFF'),[]);
 await db.query("SELECT fixture_decide('PENDING',NULL,'rejected',true,true)");
 await db.query("UPDATE collection_projection_outbox SET projected_at=clock_timestamp() WHERE client_event_id='PENDING'");
 await db.query("SELECT fixture_project(ARRAY['PENDING'])");eq((await relays('PENDING')).length,2);
 await db.query("SELECT fixture_project(ARRAY['PENDING'])");eq((await relays('PENDING')).length,2);
 console.log(JSON.stringify({passed:true,checks,decisionCoreUnchanged:true,projectionCoreUnchanged:true,canonicalMetadataAndRollback:true,onlyProtectedImmediateDeferred:true,immutableFinalPayloadExact:true,nullableReadingPreserved:true,atomicSecondSendFailure:true,committedDecisionSurvivesRelayFailure:true,jobOffThenRecovery:true,snapshotFailurePending:true,projectedReplayRepair:true,noDuplicateRelaysOrEffects:true,asyncAndBusOffPreserved:true}));
}catch(error){console.error(JSON.stringify({passed:false,checks,message:error.message,code:error.code,detail:error.detail,where:error.where,query:error.query?.slice(-700),stack:error.code?undefined:error.stack}));failed=true;}
finally{await db.close();if(failed)process.exitCode=1;}
