import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const {PGlite}=await import(process.env.PGLITE_MODULE);
const db=new PGlite();
const read=p=>fs.readFile(new URL(p,import.meta.url),'utf8');
const repo=new URL('../../',import.meta.url);
const readRepo=p=>fs.readFile(new URL(p,repo),'utf8');
const ingressBefore=await read('./fixtures/collection-ingress-progress-baseline.sql');
const immediateBefore=await read('./fixtures/collection-immediate-progress-baseline.sql');
// Generate the two expected function definitions from the actual canonical
// migration replacements. Fixtures only supply the immutable starting bodies.
const canonical=await readRepo('supabase/migrations/20261014171804_collection_immediate_progress_isolation.sql');
const extract=(text,pattern,label)=>{const match=text.match(pattern);if(!match)throw Error('Canonical progress patch shape changed: '+label);return match[1];};
const needle=extract(canonical,/needle text:=\$needle\$([\s\S]*?)\$needle\$;/,'ingress needle');
const replacement=extract(canonical,/body:=replace\(body,needle,\$new\$([\s\S]*?)\$new\$\);/,'ingress replacement');
const ingressAfter=ingressBefore.replace(needle,replacement);
const immediateBlock=extract(canonical,/DO \$immediate\$([\s\S]*?)END;\$immediate\$;/,'immediate block');
const declaration=extract(immediateBlock,/declaration text:=\$n\$([\s\S]*?)\$n\$;/,'wake declaration');
const setup=extract(immediateBlock,/setup text:=\$n\$([\s\S]*?)\$n\$;/,'wake setup');
const restore=extract(immediateBlock,/restore text:=\$n\$([\s\S]*?)\$n\$;/,'wake restoration');
const progressDeclaration=extract(immediateBlock,/body:=replace\(body,declaration,\$n\$([\s\S]*?)\$n\$\|\|chr\(10\)/,'progress declaration');
const progressSetup=extract(immediateBlock,/body:=replace\(body,setup,\$n\$([\s\S]*?)\$n\$\|\|chr\(10\)/,'progress setup');
const progressRestore=extract(immediateBlock,/body:=replace\(body,restore,\$n\$([\s\S]*?)\$n\$\|\|chr\(10\)/,'progress restoration');
const immediateAfter=immediateBefore.replace(declaration,progressDeclaration+'\n'+declaration).replace(setup,progressSetup+'\n'+setup).replaceAll(restore,progressRestore+'\n'+restore);
let checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
const actor='00000000-0000-0000-0000-000000000002';
const device='aaaaaaaa-1111-1111-1111-111111111111';
async function config(progress='',wake='',user=actor,role='authenticated'){
 await db.query("SELECT set_config('acprod.collection_v3_progress_mode',$1,false),set_config('acprod.collection_v3_wake_decision',$2,false),set_config('request.jwt.claim.sub',$3,false),set_config('request.jwt.claim.role',$4,false),set_config('acprod.collection_v3_decision','prior-decision',false)",[progress,wake,user||'',role]);
}
try{
 // The ingress changes exactly one presentation condition. Authorization,
 // receipt persistence, queueing, deduplication and result JSON remain unchanged.
 eq(ingressAfter.replace("       AND current_setting('acprod.collection_v3_progress_mode', true) IS DISTINCT FROM 'final_only'\n",''),ingressBefore);
 let normalized=immediateAfter.replace(" previous_progress_mode text:=coalesce(current_setting('acprod.collection_v3_progress_mode',true),'');\n",'').replace(" PERFORM set_config('acprod.collection_v3_progress_mode','final_only',true);\n",'').replaceAll(" PERFORM set_config('acprod.collection_v3_progress_mode',previous_progress_mode,true);\n",'');
 eq(normalized,immediateBefore);
 const modeSet=immediateAfter.indexOf("PERFORM set_config('acprod.collection_v3_progress_mode','final_only',true)");
 assert.ok(modeSet>immediateAfter.indexOf("RAISE EXCEPTION 'COLLECTION_IMMEDIATE_BATCH_LIMIT_5'")&&modeSet<immediateAfter.indexOf('ingress:=public.ingest_collection_batch_v3'));checks++;
 eq((immediateAfter.match(/set_config\('acprod.collection_v3_progress_mode',previous_progress_mode,true\)/g)||[]).length,2);
 await db.exec(`CREATE SCHEMA auth;CREATE SCHEMA realtime;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.role',true),'')$$;
 CREATE TABLE public.fixture_relays(id bigserial,event text,topic text,payload jsonb,is_private boolean);
 CREATE FUNCTION realtime.send(p_payload jsonb,p_event text,p_topic text,p_private boolean) RETURNS void LANGUAGE plpgsql AS $$BEGIN INSERT INTO public.fixture_relays(event,topic,payload,is_private) VALUES(p_event,p_topic,p_payload,p_private);END;$$;
 `);
 const start=ingressAfter.indexOf('    IF v_broadcast_enabled\n');
 const end=ingressAfter.indexOf('    END IF;',start)+'    END IF;'.length;
 assert.ok(start>0&&end>start);checks++;
 // This body executes the exact patched broadcast block, not a reimplementation
 // of its condition. The wake flag is independently set as the actual async
 // queue-message trigger does before it reaches this block.
 await db.exec(`CREATE FUNCTION public.fixture_ingress(p_device_id uuid,p_enabled boolean DEFAULT true,p_error boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $q$
 DECLARE v_broadcast_enabled boolean:=p_enabled;v_row record;v_now timestamptz:='2026-10-14T12:00:00Z';
 BEGIN
  PERFORM set_config('acprod.collection_v3_wake_decision','sent',true);
  SELECT 'SYNTHETIC-EVENT'::text client_event_id INTO v_row;
  ${ingressAfter.slice(start,end)}
  IF p_error THEN RAISE EXCEPTION 'FIXTURE_INGRESS_FAILURE' USING ERRCODE=coalesce(nullif(current_setting('fixture.error_sqlstate',true),''),'22023');END IF;
  RETURN jsonb_build_object('persisted',true,'client_event_id',v_row.client_event_id,'queue_status','enqueued');
 END;$q$;`);
 const authStart=immediateAfter.indexOf(' IF actor IS NULL');
 const ingressPosition=immediateAfter.indexOf(' ingress:=public.ingest_collection_batch_v3');
 const exactEntry=immediateAfter.slice(authStart,ingressPosition);
 const restoration=immediateAfter.slice(immediateAfter.indexOf(" PERFORM set_config('acprod.collection_v3_progress_mode',previous_progress_mode,true);"),immediateAfter.indexOf(' RETURN jsonb_build_object('));
 const exception=immediateAfter.slice(immediateAfter.indexOf('EXCEPTION WHEN OTHERS OR query_canceled'),immediateAfter.lastIndexOf('END;'));
 await db.exec(`CREATE FUNCTION public.fixture_immediate(p_device_id uuid,p_events jsonb,p_error boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $q$
 DECLARE actor uuid:=auth.uid();previous_progress_mode text:=coalesce(current_setting('acprod.collection_v3_progress_mode',true),'');previous_wake text:=coalesce(current_setting('acprod.collection_v3_wake_decision',true),'');previous_decision text:=coalesce(current_setting('acprod.collection_v3_decision',true),'');previous_lock_timeout text:=current_setting('lock_timeout');ingress jsonb;
 BEGIN
 ${exactEntry}
 ingress:=public.fixture_ingress(p_device_id,true,p_error);
 -- Production's final broadcasts are deliberately not conditioned on this
 -- progress marker. The response still carries the durable terminal result.
 PERFORM realtime.send(jsonb_build_object('client_event_id','SYNTHETIC-EVENT','decision','approved'),'collection.finalized','collection:device:'||p_device_id::text,true);
 PERFORM realtime.send(jsonb_build_object('client_event_id','SYNTHETIC-EVENT','decision','approved'),'collection.finalized','collection:event:SYNTHETIC-EVENT',true);
 ${restoration}
 RETURN jsonb_build_object('confirmation_mode','immediate_decision','decision','approved');
 ${exception}
 END;$q$;`);
 const envelope={events:[{client_event_id:'SYNTHETIC-EVENT'}]};
 const relay=async()=>(await db.query('SELECT event,topic,is_private FROM fixture_relays ORDER BY id')).rows;
 const state=async()=>(await db.query("SELECT current_setting('acprod.collection_v3_progress_mode',true) progress,current_setting('acprod.collection_v3_wake_decision',true) wake,current_setting('acprod.collection_v3_decision',true) decision,current_setting('lock_timeout') lock_timeout")).rows[0];
 await config('', '');
 await db.query('SELECT fixture_ingress($1)',[device]);
 eq(await relay(),[{event:'collection.received',topic:'collection:device:'+device,is_private:true}]);
 await db.exec('DELETE FROM fixture_relays');
 await config('','sent');
 await db.query('SELECT fixture_ingress($1)',[device]);
 eq((await relay()).map(x=>x.event),['collection.received']);
 await db.exec('DELETE FROM fixture_relays');
 await config('','sent');
 await db.query('SELECT fixture_ingress($1,false)',[device]);
 eq(await relay(),[]);
 for(const [progress,wake]of[['',''],['legacy','sent'],['final_only','prior']]){
  await db.exec('DELETE FROM fixture_relays');await config(progress,wake);
  const original=await state();
  const response=(await db.query('SELECT fixture_immediate($1,$2) result',[device,envelope])).rows[0].result;
  eq(response,{confirmation_mode:'immediate_decision',decision:'approved'});
  eq((await relay()).map(x=>x.event),['collection.finalized','collection.finalized']);
  eq(await state(),original);
 }
 await db.exec('DELETE FROM fixture_relays');await config('legacy','prior');
 const preError=await state();let failure;
 try{await db.query('SELECT fixture_immediate($1,$2,true)',[device,envelope]);}catch(e){failure=e.message;}
 eq(failure,'FIXTURE_INGRESS_FAILURE');eq(await state(),preError);eq(await relay(),[]);
 await db.query("SELECT set_config('fixture.error_sqlstate','57014',false)");
 let cancelled;
 try{await db.query('SELECT fixture_immediate($1,$2,true)',[device,envelope]);}catch(e){cancelled=e.code;}
 eq(cancelled,'57014');eq(await state(),preError);eq(await relay(),[]);
 await db.query("SELECT set_config('fixture.error_sqlstate','',false)");
 for(const [user,role,events,error]of[[null,'authenticated',envelope,'AUTHENTICATED_OPERATOR_REQUIRED'],[actor,'service_role',envelope,'AUTHENTICATED_OPERATOR_REQUIRED'],[actor,'authenticated',{},'COLLECTION_BATCH_ENVELOPE_INVALID'],[actor,'authenticated',{events:[]},'COLLECTION_IMMEDIATE_BATCH_LIMIT_5']]){
  await config('legacy','prior',user,role);const previous=await state();let denial;
  try{await db.query('SELECT fixture_immediate($1,$2)',[device,events]);}catch(e){denial=e.message;}
  eq(denial,error);eq(await state(),previous);eq(await relay(),[]);
 }
 await config();await db.exec('DELETE FROM fixture_relays');
 await db.query('SELECT fixture_immediate($1,$2)',[device,envelope]);
 // Once the HTTP transaction has returned, unrelated asynchronous ingress and
 // the existing dashboard projection relay continue to deliver normally.
 await db.query('SELECT fixture_ingress($1)',[device]);
 await db.query("SELECT realtime.send('{}'::jsonb,'collection.projection_delta','collection:cell:synthetic',true)");
 eq((await relay()).map(x=>x.event),['collection.finalized','collection.finalized','collection.received','collection.projection_delta']);
 console.log(JSON.stringify({passed:true,checks,exactIngressCoreUnchanged:true,exactImmediateCoreUnchanged:true,asyncWakeSentStillBroadcasts:true,immediateReceivedSuppressedOnly:true,successAndExceptionRestore:true,finalAndPostAckProjectionPreserved:true,authorizationEntryPreserved:true}));
}catch(error){console.error(JSON.stringify({passed:false,checks,message:error.message,code:error.code,where:error.where,query:error.query?.slice(-500),stack:error.code?undefined:error.stack}));process.exitCode=1;}
finally{await db.close();}
