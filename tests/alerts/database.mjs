import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
// Isolated Postgres with synthetic identities only. No network or database URL.
const db = new PGlite();
const read = path => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const a=uid(1), b=uid(2), admin=uid(3), operator=uid(4);
let checks=0;
const check=(value,expected)=>{assert.deepEqual(value,expected);checks++;};
const value=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const scope=async(sector,user=admin)=>{
 await db.exec('RESET ROLE');
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.headers',$2,false)",[user,JSON.stringify({'x-client-info':`acprod-workspace/1/${sector}`})]);
 await db.exec('SET ROLE authenticated');
};
const reconcile=(alerts=[],signatures=alerts.map(a=>a.signature))=>value('SELECT public.reconcile_mes_alerts($1,$2)',[JSON.stringify(alerts),signatures]);
const snapshot=()=>db.query("SELECT signature,resolved,condition_active,occurrence_count,resolution_source,resolution_note FROM public.alert_logs ORDER BY signature");
const metadata=()=>db.query("SELECT prosecdef,proowner,proacl,proconfig FROM pg_proc WHERE oid='public.reconcile_mes_alerts(jsonb,text[])'::regprocedure");
try {
 await db.exec(await read('tests/lot-tracking/schema.sql'));
 await db.exec(`CREATE SCHEMA extensions;
 ALTER TABLE private.ws_ownership ADD COLUMN source text CHECK(source IN('lineage','request','linked'));
 CREATE TABLE private.ws_edges(relation_name text,column_name text,parent_relation text);
 CREATE TABLE private.alert_cell_map(name text,sector_id uuid);
 CREATE TABLE public.cells(id uuid PRIMARY KEY,name text,active boolean);
 CREATE TABLE public.sector_cells(sector_id uuid,cell_id uuid);
 CREATE TABLE public.rework_orders(id uuid);
 CREATE TABLE public.production_collection_events(id uuid);
 CREATE TABLE public.alert_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),signature text UNIQUE,cell text,message text,severity text,metadata jsonb DEFAULT '{}',source text,resolved boolean DEFAULT false,condition_active boolean,triggered_at timestamptz DEFAULT now(),date date,created_by uuid,resolved_by uuid,resolved_at timestamptz,resolution_source text,resolution_note text,updated_at timestamptz,created_at timestamptz DEFAULT now(),first_triggered_at timestamptz,last_detected_at timestamptz,occurrence_count integer);
 CREATE TABLE public.alert_action_history(id uuid DEFAULT gen_random_uuid(),alert_id uuid,action text,user_id uuid,note text,metadata jsonb);
 CREATE FUNCTION private.sector_is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active AND role='admin')$$;
 CREATE FUNCTION private.ws_candidate_sectors(relation text,body jsonb) RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT ARRAY(SELECT sector_id FROM private.alert_cell_map WHERE name=body->>'cell')$$;
 CREATE FUNCTION private.ws_infer_sector(relation text,body jsonb) RETURNS uuid LANGUAGE sql STABLE AS $$SELECT CASE WHEN cardinality(x)=1 THEN x[1] END FROM (SELECT private.ws_candidate_sectors(relation,body) x)s$$;
 CREATE FUNCTION public.has_permission(permission text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('test.has_permission',true),'yes')<>'no'$$;
 CREATE FUNCTION public.current_profile_has_global_cell_access() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT private.sector_is_admin()$$;
 CREATE FUNCTION public.profile_can_access_cell(cell text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT cell='Corte'$$;
 `);
 await db.exec(await read('tests/lot-tracking/workspace.sql'));
 await db.exec(`CREATE FUNCTION private.ws_matches(relation text,body jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT private.ws_matches_in_sector(private.ws_requested_sector(),relation,body)$$;
 CREATE FUNCTION private.assert_sector_global_read() RETURNS void LANGUAGE plpgsql STABLE AS $$BEGIN IF auth.uid() IS NULL THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501';END IF; PERFORM private.ws_requested_sector();END$$;
 CREATE VIEW sector_workspace.profiles WITH(security_invoker=true) AS SELECT * FROM public.profiles;
 GRANT USAGE ON SCHEMA public,private,auth,sector_workspace TO authenticated,anon;
 GRANT SELECT ON ALL TABLES IN SCHEMA public,private,sector_workspace TO authenticated;
 `);
 await db.exec(await read('tests/alerts/baseline.sql'));
 await db.exec(`REVOKE ALL ON FUNCTION public.reconcile_mes_alerts(jsonb,text[]) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION public.reconcile_mes_alerts(jsonb,text[]) TO authenticated,service_role;
 CREATE TRIGGER trg_alert_logs_before BEFORE INSERT OR UPDATE ON public.alert_logs FOR EACH ROW EXECUTE FUNCTION public.handle_alert_logs_before();
 CREATE TRIGGER trg_alert_logs_after AFTER INSERT OR UPDATE ON public.alert_logs FOR EACH ROW EXECUTE FUNCTION public.handle_alert_logs_after();`);
 await db.exec(await read('tests/alerts/write-guard.sql'));
 await db.exec('CREATE TRIGGER ws_sector_write_guard BEFORE INSERT OR UPDATE ON public.alert_logs FOR EACH ROW EXECUTE FUNCTION private.ws_guard_write()');
 await db.query("INSERT INTO public.profiles VALUES($1,'admin',true),($2,'operator',true)",[admin,operator]);
 await db.query('INSERT INTO public.sectors VALUES($1,true),($2,true)',[a,b]);
 await db.query('INSERT INTO public.sector_profiles VALUES($1,$2)',[a,operator]);
 for(const [id,sid] of [[uid(10),a],[uid(11),b]]){
  await db.query('INSERT INTO public.production_pieces(id) VALUES($1)',[id]);
  await db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES('production_pieces',$1,$2)",[id,sid]);
 }
 await db.query('INSERT INTO public.promob_import_batches(id) VALUES($1)',[uid(30)]);
 const seed=async(signature,metadata,cell='Corte')=>db.query("INSERT INTO public.alert_logs(signature,metadata,cell,resolved) VALUES($1,$2,$3,false)",[signature,JSON.stringify(metadata),cell]);
 await seed('stuck_pieces_group:recover-a',{piece_ids:[uid(10)],general_lot_id:uid(99)}); // deleted import
 await seed('stuck_pieces_group:recover-b',{piece_ids:[uid(11)]});
 await seed('stuck_pieces_group:conflict',{piece_ids:[uid(10),uid(11)]});
 await seed('stuck_pieces_group:unknown',{piece_ids:[uid(10)],general_lot_id:uid(30)});
 await seed('stuck_pieces_group:cell-conflict',{piece_ids:[uid(10)]},'Other');
 await db.query("INSERT INTO private.alert_cell_map VALUES('Other',$1)",[b]);
 const beforeRows=(await snapshot()).rows, beforeMetadata=(await metadata()).rows;
 const source=await read('supabase/migrations/20261005041838_alerts_visibility_scope.sql');
 await db.exec(source);checks++;
 check((await snapshot()).rows,beforeRows);check((await metadata()).rows,beforeMetadata);
 check(await value("SELECT count(*)::int FROM private.ws_ownership WHERE relation_name='alert_logs'"),2);
 await scope(a);
 // Missing signatures from sector B must remain untouched; A closes normally.
 check((await reconcile()).resolved_count,1);
 await db.exec('RESET ROLE');
 check(await value("SELECT resolved FROM public.alert_logs WHERE signature='stuck_pieces_group:recover-b'"),false);
 await scope(a);
 const alert={signature:'pending_special_piece:new-a',cell:'Corte',message:'Synthetic only',metadata:{type:'special_piece'}};
 check((await reconcile([alert])).detected_count,1);
 await db.exec('RESET ROLE');
 await db.exec("UPDATE public.alert_logs SET resolved=true,resolution_source='manual',resolution_note='Synthetic manual review' WHERE signature='pending_special_piece:new-a'");
 await scope(a);
 await reconcile([alert]);
 await db.exec('RESET ROLE');
 check(await value("SELECT resolved FROM public.alert_logs WHERE signature='pending_special_piece:new-a'"),true);
 await scope(a);await reconcile();await reconcile([alert]);
 await db.exec('RESET ROLE');
 check(await value("SELECT occurrence_count FROM public.alert_logs WHERE signature='pending_special_piece:new-a'"),2);
 check(await value("SELECT resolved FROM public.alert_logs WHERE signature='pending_special_piece:new-a'"),false);
 // Cell restrictions apply even though the reconciler is SECURITY DEFINER.
 await seed('blocked_lot:factory',{piece_ids:[uid(10)]},'Fábrica');
 await scope(a,operator);await reconcile();
 await db.exec('RESET ROLE');
 check(await value("SELECT resolved FROM public.alert_logs WHERE signature='blocked_lot:factory'"),false);
 await scope(b,operator);await assert.rejects(()=>reconcile(),/WORKSPACE_/);checks++;
 await scope(a);await db.exec("SELECT set_config('test.has_permission','no',false)");
 await assert.rejects(()=>reconcile(),/WORKSPACE_ALERT_DIAGNOSTIC_DENIED/);checks++;
 await db.exec("RESET ROLE;SELECT set_config('test.has_permission','yes',false);SET ROLE anon");
 await assert.rejects(()=>reconcile(),/permission denied/);checks++;
 await db.exec('RESET ROLE');
 await assert.rejects(()=>db.exec(source),/ALERT_RECONCILE_SOURCE_CHANGED/);checks++;
 await db.exec('ROLLBACK');
 await db.exec("SELECT set_config('request.headers','{}',false),set_config('request.jwt.claim.role','service_role',false)");
 for(const [file,name] of [['20260728143000_flexible_routes_optional_finish_stages.sql','normalize_production_name'],['20260728145000_optimize_route_stage_progress.sql','canonical_production_stage_name']]){
  const text=await read(`supabase/migrations/${file}`);
  const definition=text.match(new RegExp(`create or replace function public\\.${name}[\\s\\S]*?\\$function\\$;`,'i'))?.[0];
  assert(definition);await db.exec(definition);
 }
 for(const [n,sid,name] of [[50,a,'Bordo'],[51,a,'Usinagem CNC'],[52,b,'Bordo'],[53,b,'Borda']]){
  await db.query('INSERT INTO public.cells VALUES($1,$2,true)',[uid(n),name]);
  await db.query('INSERT INTO public.sector_cells VALUES($1,$2)',[sid,uid(n)]);
 }
 for(const [signature,sid,cell,stage] of [['stuck_pieces_group:alias-a',a,'Borda','edge'],['pending_replacement:alias-cnc',a,'Reposição','cnc'],['stuck_pieces_group:ambiguous',b,'edge','edge']]){
  await seed(signature,{stage},cell);
  const id=await value('SELECT id::text FROM public.alert_logs WHERE signature=$1',[signature]);
  await db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES('alert_logs',$1,$2)",[id,sid]);
 }
 const labels=await read('supabase/migrations/20261005042428_alerts_existing_cell_labels.sql');
 await db.exec(labels);checks++;
 check(await value("SELECT cell FROM public.alert_logs WHERE signature='stuck_pieces_group:alias-a'"),'Bordo');
 check(await value("SELECT cell FROM public.alert_logs WHERE signature='pending_replacement:alias-cnc'"),'Usinagem CNC');
 check(await value("SELECT cell FROM public.alert_logs WHERE signature='stuck_pieces_group:ambiguous'"),'edge');
 check(await value("SELECT resolved FROM public.alert_logs WHERE signature='stuck_pieces_group:alias-a'"),false);
 await db.query("INSERT INTO public.cells VALUES($1,'Marcenaria',true)",[uid(54)]);
 await db.query('INSERT INTO public.sector_cells VALUES($1,$2)',[a,uid(54)]);
 await seed('stuck_pieces_group:maranello',{stage:'maranello'},'maranello');
 const specialId=await value("SELECT id::text FROM public.alert_logs WHERE signature='stuck_pieces_group:maranello'");
 await db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES('alert_logs',$1,$2)",[specialId,a]);
 await db.exec(await read('supabase/migrations/20261005043447_alerts_special_joinery_labels.sql'));checks++;
 check(await value("SELECT cell FROM public.alert_logs WHERE signature='stuck_pieces_group:maranello'"),'Marcenaria');
 check(await value("SELECT resolved FROM public.alert_logs WHERE signature='stuck_pieces_group:maranello'"),false);
 await db.exec(await read('supabase/migrations/20261005044110_alerts_reconcile_cell_compatibility.sql'));checks++;
 await scope(a);
 for(const [stage,cell,expected] of [['edge','Borda','Bordo'],['cnc','Usinagem','Usinagem CNC'],['maranello','maranello','Marcenaria'],['sorrento','sorrento','Marcenaria'],['puxadores cava gallardos','Gallardos','Marcenaria']]){
  await reconcile([{signature:`stuck_pieces_group:compat-${stage}`,cell,message:'Synthetic old client',metadata:{stage}}]);
  await db.exec('RESET ROLE');
  check(await value('SELECT cell FROM public.alert_logs WHERE signature=$1',[`stuck_pieces_group:compat-${stage}`]),expected);
  await scope(a);
 }
 await db.exec('RESET ROLE');
 await db.exec(await read('supabase/migrations/20261011185107_mes_alert_reconcile_batches.sql'));checks++;
 await scope(a);
 const beforeBatch={signature:'late_lot:batch-preserve',cell:'Corte',message:'Synthetic existing',metadata:{}};
 await reconcile([beforeBatch]);
 await value('SELECT reconcile_mes_alert_batch_v1($1,$2,false)',[JSON.stringify([{signature:'late_lot:batch-new',cell:'Corte',message:'Synthetic new',metadata:{}}]),['late_lot:batch-new']]);
 await db.exec('RESET ROLE');check(await value("SELECT resolved FROM alert_logs WHERE signature='late_lot:batch-preserve'"),false);
 await scope(a);await value('SELECT reconcile_mes_alert_batch_v1($1,$2,true)',[JSON.stringify([]),['late_lot:batch-new']]);
 await db.exec('RESET ROLE');check(await value("SELECT resolved FROM alert_logs WHERE signature='late_lot:batch-preserve'"),true);
 await scope(a);await assert.rejects(()=>value('SELECT reconcile_mes_alert_batch_v1($1,$2,false)',[JSON.stringify(Array(51).fill(beforeBatch)),[]]),/ALERT_BATCH_INVALID/);checks++;

 await db.exec('RESET ROLE');
 await db.exec(`CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql STABLE AS $$SELECT role FROM public.profiles WHERE id=auth.uid()$$;
 CREATE TABLE public.test_rule_audit(operation text,rule_id uuid);
 CREATE FUNCTION public.audit_table_changes() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN INSERT INTO public.test_rule_audit VALUES(TG_OP,NEW.id);RETURN NEW;END;$$;`);
 await db.exec(await read('supabase/migrations/20261012025941_configurable_mes_alert_rules.sql'));checks++;
 const configuration=()=>value('SELECT public.get_mes_alert_configuration_v1()');
 await scope(a);const cfg=await configuration();check(cfg.complete,true);check(cfg.count,16);check(cfg.rules.every(r=>r.sector_id===a&&r.active),true);
 const cutRule=cfg.rules.find(r=>r.native_key==='retention_cut');check(cutRule.threshold_minutes,240);
 const configured={signature:'stuck_pieces_group:configured',cell:'Corte',message:'Synthetic configuration test',severity:'warning',metadata:{type:'stuck_pieces_group',stage:'cut',piece_ids:[uid(10)],rule_id:cutRule.id}};
 const configuredReconcile=(alerts,version,complete=true)=>value('SELECT public.reconcile_mes_alert_config_batch_v1($1,$2,$3,$4)',[JSON.stringify(alerts),alerts.map(a=>a.signature),complete,version]);
 check((await configuredReconcile([configured],cfg.rules_version)).detected_count,1);
 await db.query('UPDATE public.mes_alert_rules SET active=false WHERE id=$1 AND revision=1',[cutRule.id]);
 let changed=await configuration();check(changed.rules_version===cfg.rules_version,false);check(changed.rules.find(r=>r.id===cutRule.id).revision,2);
 check((await db.query('UPDATE public.mes_alert_rules SET active=true WHERE id=$1 AND revision=1 RETURNING id',[cutRule.id])).rows.length,0);
 await assert.rejects(()=>configuredReconcile([],cfg.rules_version),/MES_RULE_CONFIGURATION_CHANGED/);checks++;
 await assert.rejects(()=>reconcile([]),/MES_RULE_CONFIGURATION_CHANGED_RELOAD/);checks++;
 await assert.rejects(()=>configuredReconcile([configured],changed.rules_version),/MES_ALERT_RULE_MISMATCH/);checks++;
 check((await configuredReconcile([],changed.rules_version)).success,true);
 check(await value("SELECT resolved FROM public.alert_logs WHERE signature='stuck_pieces_group:configured'"),false);
 await assert.rejects(()=>db.query('UPDATE public.mes_alert_rules SET stage=$1 WHERE id=$2',['edge',cutRule.id]),/MES_NATIVE_RULE_IDENTITY_LOCKED/);checks++;
 await assert.rejects(()=>db.query('INSERT INTO public.mes_alert_rules(sector_id,native_key,name,kind) VALUES($1,$2,$3,$4)',[a,'forged','Forged','blocked_lot']),/MES_NATIVE_RULE_IDENTITY_LOCKED/);checks++;
 await assert.rejects(()=>db.query('INSERT INTO public.mes_alert_rules(sector_id,name,kind) VALUES($1,$2,$3)',[b,'Cross sector','blocked_lot']),/row-level security/);checks++;
 const custom=await value("INSERT INTO public.mes_alert_rules(sector_id,name,kind,threshold_minutes,severity) VALUES($1,'Custom blocked','blocked_lot',30,'high') RETURNING id",[a]);
 changed=await configuration();
 const customAlert={signature:`blocked_lot:custom:rule:${custom}`,cell:'Corte',message:'Synthetic custom',severity:'high',metadata:{type:'blocked_lot',rule_id:custom}};
 check((await configuredReconcile([customAlert],changed.rules_version)).detected_count,1);
 await assert.rejects(()=>configuredReconcile([{...customAlert,signature:'blocked_lot:wrong'}],changed.rules_version),/MES_ALERT_RULE_MISMATCH/);checks++;
 // Partial diagnoses never normalize conditions missing from an unfinished batch.
 await configuredReconcile([],changed.rules_version,false);check(await value("SELECT resolved FROM public.alert_logs WHERE signature=$1",[customAlert.signature]),false);
 await scope(b);const cfgB=await configuration();check(cfgB.count,16);check(cfgB.rules.every(r=>r.sector_id===b&&r.active),true);
 check((await configuredReconcile([],cfgB.rules_version)).success,true);
 await db.exec('RESET ROLE');check(await value("SELECT resolved FROM public.alert_logs WHERE signature=$1",[customAlert.signature]),false);
 await scope(a,operator);check((await configuration()).count,17);
 await assert.rejects(()=>db.query('INSERT INTO public.mes_alert_rules(sector_id,name,kind) VALUES($1,$2,$3)',[a,'Operator denied','blocked_lot']),/row-level security/);checks++;
 check((await db.query('UPDATE public.mes_alert_rules SET active=true WHERE id=$1 RETURNING id',[cutRule.id])).rows.length,0);
 await db.exec('RESET ROLE;SET ROLE anon');await assert.rejects(configuration,/permission denied/);checks++;
 await db.exec('RESET ROLE');
 check(await value("SELECT count(*)::int FROM public.test_rule_audit WHERE operation='UPDATE'"),1);
 await db.query('INSERT INTO public.sectors VALUES($1,true)',[uid(800)]);
 check(await value('SELECT count(*)::int FROM public.mes_alert_rules WHERE sector_id=$1',[uid(800)]),16);
 // 20261225210000: a lista de assinaturas da reconciliação deixa de levar o histórico encerrado.
 // A função vigente e a nova recebem os mesmos envios (parciais e finais) em históricos sorteados;
 // o estado de todos os alertas e a resposta têm de ser iguais.
 {
  const speed=await read('supabase/migrations/20261225210000_read_speed_v1.sql');
  const part=label=>{const from=speed.indexOf(label,speed.indexOf('reconcile_mes_alert_config_batch_v1(jsonb'))+label.length;return speed.slice(from,speed.indexOf(label,from));};
  const current=await value("SELECT pg_get_functiondef('public.reconcile_mes_alert_config_batch_v1(jsonb,text[],boolean,text)'::regprocedure)");
  assert.equal(current.split(part('$old$')).length,2);
  const faster=current.replace(part('$old$'),()=>part('$new$'));
  assert.notEqual(faster,current);
  let state=Number(process.env.LEOFLOW_RECONCILE_SEED||20261225);
  const random=()=>{state=(state+0x6D2B79F5)|0;let t=Math.imul(state^(state>>>15),1|state);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;};
  const pick=list=>list[Math.floor(random()*list.length)];
  await scope(a);
  const setup=await configuration(),version=setup.rules_version,rules=[...setup.rules].sort((x,y)=>`${x.native_key}${x.name}`.localeCompare(`${y.native_key}${y.name}`));
  const inactive=rules.filter(r=>!r.active),active=rules.filter(r=>r.active&&r.kind==='blocked_lot'&&r.cell==='');
  assert(inactive.length>0&&active.length>0);
  await db.exec('RESET ROLE');
  const kinds=['blocked_lot','late_lot','stuck_pieces_group','pending_replacement','pending_special_piece','collection_error','incomplete_package'];
  const world=()=>Array.from({length:4+Math.floor(random()*22)},(_,n)=>({signature:`${pick(kinds)}:mundo-${n}`,cell:pick(['Corte','Bordo','Marcenaria','Fábrica']),source:pick(['mes_diagnostic','mes_diagnostic','mes_diagnostic','manual']),
   resolved:pick([true,true,false,null]),condition:pick([true,false,false,null]),sector:pick([a,a,a,b]),metadata:pick([{},{stage:'cut'},{stage:'edge'},{rule_id:pick(rules).id},{rule_id:pick(inactive).id}])}));
  const run=async(definition,rows,sends)=>{
   await db.exec('BEGIN');
   try{
    await db.exec(definition);
    await db.exec("SELECT set_config('request.headers','{}',true),set_config('request.jwt.claim.role','service_role',true);ALTER TABLE public.alert_logs DISABLE TRIGGER USER;DELETE FROM public.alert_logs");
    for(const row of rows){
     const alertId=await value('INSERT INTO public.alert_logs(signature,cell,source,resolved,condition_active,metadata,message,severity) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id::text',[row.signature,row.cell,row.source,row.resolved,row.condition,JSON.stringify(row.metadata),'antes','warning']);
     await db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES('alert_logs',$1,$2)",[alertId,row.sector]);
    }
    await db.exec('ALTER TABLE public.alert_logs ENABLE TRIGGER USER');
    await scope(a);
    const answers=[];
    // Recusa (alerta de outro setor, por exemplo) também tem de ser a mesma.
    for(const send of sends)try{answers.push(await value('SELECT public.reconcile_mes_alert_config_batch_v1($1,$2,$3,$4)',[JSON.stringify(send.alerts),send.signatures,send.complete,version]));}catch(error){return{answers:[...answers,{refused:error.message}]};}
    await db.exec('RESET ROLE');
    return{answers,rows:(await db.query('SELECT signature,cell,message,severity,resolved,condition_active,resolution_source,resolution_note,occurrence_count,metadata FROM public.alert_logs ORDER BY signature')).rows};
   }finally{await db.exec('ROLLBACK;RESET ROLE');}
  };
  let resolved=0,normalized=0,refused=0;
  for(let n=0;n<Number(process.env.LEOFLOW_RECONCILE_WORLDS||120);n++){
   const rows=world(),rule=pick(active),foreign=rule.native_key?'blocked_lot:outro-setor':`blocked_lot:outro-setor:rule:${rule.id}`;
   // O primeiro histórico sempre tem um alerta de outro setor no envio: a recusa também é comparada.
   if(n===0)rows.unshift({signature:foreign,cell:'Corte',source:'mes_diagnostic',resolved:true,condition:false,sector:b,metadata:{}});
   const alerts=Array.from({length:Math.floor(random()*7)},()=>random()<0.6?pick(rows).signature:`blocked_lot:novo-${Math.floor(random()*5)}`).filter((s,i,list)=>s.startsWith('blocked_lot')&&list.indexOf(s)===i)
    .map(signature=>({signature:random()<0.2?` ${signature} `:signature,cell:pick(['Corte','Bordo']),message:'depois',severity:rule.severity,metadata:{type:'blocked_lot',rule_id:rule.id}}))
    .map(alert=>rule.native_key?alert:{...alert,signature:`${alert.signature.trim()}:rule:${rule.id}`});
   if(n===0)alerts.unshift({signature:foreign,cell:'Corte',message:'depois',severity:rule.severity,metadata:{type:'blocked_lot',rule_id:rule.id}});
   const known=alerts.map(x=>x.signature).filter(()=>random()<0.85),extra=rows.map(x=>x.signature).filter(()=>random()<0.2);
   const cut=Math.floor(random()*(alerts.length+1)),sends=[];
   if(n===0||random()<0.7)sends.push({alerts:alerts.slice(0,cut),signatures:[...known,...extra],complete:false});
   if(n===0||random()<0.8)sends.push({alerts:alerts.slice(sends.length?cut:0),signatures:[...known,...extra],complete:true});
   const reference=await run(current,rows,sends);
   assert.deepEqual(await run(faster,rows,sends),reference,`histórico ${n}`);
   for(const answer of reference.answers){resolved+=answer.resolved_count||0;normalized+=answer.normalized_count||0;refused+=answer.refused?1:0;}
  }
  assert(resolved>50&&normalized>20&&refused>0,`os sorteios encerram alertas dos dois jeitos: ${resolved} ${normalized} ${refused}`);checks++;
 }
 await db.exec(await read('supabase/rollbacks/20261012025941_configurable_mes_alert_rules.sql'));checks++;
 check(await value('SELECT count(*)::int FROM public.mes_alert_rules'),49);
 check(await value("SELECT prosecdef FROM pg_proc WHERE oid='public.reconcile_mes_alerts(jsonb,text[])'::regprocedure"),true);
 console.log(JSON.stringify({passed:true,checks,sector_and_cell_scope:true,manual_lifecycle:true,ownership_only_repair:true}));
} catch(error){console.error(JSON.stringify({passed:false,message:error.message,code:error.code}));process.exitCode=1;}
finally{await db.close();}
