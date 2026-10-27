import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { installPerformance, rollbackPerformance } from './performance-install.mjs';
import { setup, read, fixture, migrationNames, value, id, actor, owner, own, rpc, family, SECTOR, OTHER_SECTOR, ADMIN, ADMIN2, OPERATOR, NULL_ROLE } from './setup.mjs';
const db=await setup();let checks=0;
const same=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
const ok=(a,label)=>{assert.ok(a,label);checks++;};
const sqlValue=(sql,args=[])=>value(db,sql,args);
const inner=sql=>sql.replace(/\nBEGIN;\n/,'\n').replace(/\nCOMMIT;\n$/,'\n');
const migrations=await Promise.all(migrationNames.map(n=>read('supabase/migrations/'+n)));
const rollbacks=await Promise.all(migrationNames.map(n=>read('supabase/rollbacks/'+n)));
const fail=async (fn,pattern,label)=>{await db.exec('SAVEPOINT expected_failure');try{await assert.rejects(fn,pattern);checks++;}finally{await db.exec('ROLLBACK TO SAVEPOINT expected_failure;RELEASE SAVEPOINT expected_failure');} if(label)console.log('checked',label);};
const scenario=async(name,fn)=>{await owner(db);await db.exec('BEGIN');try{await fn();console.log('PASS',name);}finally{await db.exec('ROLLBACK;RESET ROLE');}};
const facts=()=>sqlValue(`SELECT jsonb_build_object('pieces',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY id),'[]') FROM production_pieces p),'lots',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY id),'[]') FROM production_lots p),'orders',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY id),'[]') FROM production_orders p),'readings',(SELECT count(*) FROM production_stage_readings),'entries',(SELECT count(*) FROM production_entries))`);
const confirm=async f=>{await actor(db);const p=await rpc(db,'preview_admin_batch_completion_v1',[f.batch]);return rpc(db,'confirm_admin_batch_completion_v1',[p.job_id,p.fingerprint,'Justificativa sintética de encerramento integral.',p.confirmation_text]);};
const finish=async job=>{let r;for(let n=0;n<30;n++){r=await rpc(db,'apply_admin_batch_completion_chunk_v1',[job]);if(r.state==='completed')return r;}throw Error('job did not complete');};
try{
  const beforeFns=await sqlValue("SELECT jsonb_object_agg(oid::regprocedure::text,to_jsonb(p)-'oid') FROM pg_proc p WHERE oid IN('public.refresh_pcp_batch_progress(uuid)'::regprocedure,'private.external_packaging_apply(uuid)'::regprocedure,'private.external_packaging_get(uuid,integer)'::regprocedure)");
  const oldView=await sqlValue("SELECT pg_get_viewdef('sector_workspace.promob_import_batches'::regclass,true)");
  const beforeFacts=await facts();
  for(let n=0;n<2;n++){await db.exec(migrations[n]);await db.exec(migrations[n]);same(await facts(),beforeFacts,`phase ${n} writes no business facts`);}
  for(const signature of ['private.admin_batch_completion_plan(uuid)','private.admin_batch_close_quality(uuid,uuid)','private.admin_batch_completion_fields_guard()']){
    same(await sqlValue('SELECT has_function_privilege(\'authenticated\',$1,\'EXECUTE\')',[signature]),false,`${signature} private`);
    same(await sqlValue('SELECT has_function_privilege(\'anon\',$1,\'EXECUTE\')',[signature]),false,`${signature} anonymous denied`);
  }
  for(const relation of ['admin_batch_completion_changes','admin_batch_completion_context','admin_batch_completion_rollout_v1']){
    same(await sqlValue("SELECT relrowsecurity AND NOT relforcerowsecurity FROM pg_class WHERE oid=$1::regclass",['private.'+relation]),true,relation+' RLS');
    same(await sqlValue("SELECT has_table_privilege('authenticated',$1,'SELECT,INSERT,UPDATE,DELETE')",['private.'+relation]),false,relation+' no direct privilege');
  }
  for(const [,name,body]of (await read('supabase/changes/admin_batch_completion_functions.sql')).matchAll(/CREATE FUNCTION ([\w.]+)\([\s\S]*?AS \$fn\$([\s\S]*?)\$fn\$;/g)){
    same(await sqlValue('SELECT prosrc FROM pg_proc WHERE pronamespace=$1::regnamespace AND proname=$2',[name.split('.')[0],name.split('.')[1]]),body,name+' shipped body exact');
  }
  await scenario('exact rollback and reinstall',async()=>{
    await db.exec(inner(rollbacks[1]));await db.exec(inner(rollbacks[0]));
    same(await sqlValue("SELECT pg_get_viewdef('sector_workspace.promob_import_batches'::regclass,true)"),oldView,'original 47-column view restored exactly');
    same(await sqlValue("SELECT jsonb_object_agg(oid::regprocedure::text,to_jsonb(p)-'oid') FROM pg_proc p WHERE oid IN('public.refresh_pcp_batch_progress(uuid)'::regprocedure,'private.external_packaging_apply(uuid)'::regprocedure,'private.external_packaging_get(uuid,integer)'::regprocedure)"),beforeFns,'all previous bodies/ACL/config restored');
    for(const migration of migrations)await db.exec(inner(migration));
  });
  await scenario('installation and rollback reject function / relation / ACL drift',async()=>{
    for(const mutation of ["ALTER FUNCTION private.admin_batch_completion_authorize(uuid) COST 999","GRANT SELECT ON private.admin_batch_completion_context TO authenticated","ALTER TABLE private.admin_batch_completion_context DISABLE ROW LEVEL SECURITY","ALTER TABLE promob_import_batches DISABLE TRIGGER admin_batch_completion_fields_guard"]){
      await db.exec('SAVEPOINT drift');await db.exec(mutation);await fail(()=>db.exec(inner(migrations[0])),/DRIFT/);await fail(()=>db.exec(inner(rollbacks[0])),/DRIFT/);await db.exec('ROLLBACK TO SAVEPOINT drift;RELEASE SAVEPOINT drift');
    }
  });
  if(process.env.LEOFLOW_PERFORMANCE==='1') await installPerformance(db);
  await scenario('admin-only and fresh scope/role on every API',async()=>{
    const f=await family(db,100);await actor(db);const p=await rpc(db,'preview_admin_batch_completion_v1',[f.batch]);
    for(const [uid,scope] of [[OPERATOR,SECTOR],[NULL_ROLE,SECTOR],[ADMIN,OTHER_SECTOR],[null,SECTOR],[ADMIN,null]]){
      await actor(db,uid,scope);for(const [fn,args] of [['preview_admin_batch_completion_v1',[f.batch]],['get_admin_batch_completion_v1',[f.batch]],['confirm_admin_batch_completion_v1',[p.job_id,p.fingerprint,'Justificativa longa.',p.confirmation_text]],['apply_admin_batch_completion_chunk_v1',[p.job_id]],['stop_admin_batch_completion_v1',[p.job_id]]])await fail(()=>rpc(db,fn,args),/administrador|setor|permiss/i);
    }
    await owner(db);await db.exec('ALTER TABLE profiles ALTER COLUMN role DROP NOT NULL');await db.query('UPDATE profiles SET role=NULL WHERE id=$1',[NULL_ROLE]);await actor(db,NULL_ROLE);await fail(()=>rpc(db,'preview_admin_batch_completion_v1',[f.batch]),/administrador/);
    await owner(db);await db.query('UPDATE profiles SET active=false WHERE id=$1',[ADMIN]);await actor(db);await fail(()=>rpc(db,'get_admin_batch_completion_v1',[f.batch]),/administrador/);
  });
  await scenario('complete full route, genuine JSON declaration, no scans/OEE',async()=>{
    const f=await family(db,101,3,{route:['cut','edge','drill','cnc','joinery','separation','packaging','shipping','canal']});
    await actor(db);const p=await rpc(db,'preview_admin_batch_completion_v1',[f.batch]);same(p.processed,0,'preview zero changes');same(p.total,3,'physical pieces planned');same(p.summary.pending_steps,27,'all stages previewed');
    await fail(()=>rpc(db,'confirm_admin_batch_completion_v1',[p.job_id,p.fingerprint,'short',p.confirmation_text]),/motivo/);
    await fail(()=>rpc(db,'confirm_admin_batch_completion_v1',[p.job_id,p.fingerprint,'Justificativa suficiente.','WRONG']),/exatamente/);
    let c=await rpc(db,'confirm_admin_batch_completion_v1',[p.job_id,p.fingerprint,'Justificativa administrativa verdadeira.',p.confirmation_text]);same(c.summary.can_apply,false,'confirmed no longer can_apply');
    c=await finish(p.job_id);same(c.state,'completed','job completes');same(c.processed,c.total,'all pieces processed');ok(c.batch.production_closed_at,'closed timestamp');same(c.batch.production_closed_by,ADMIN,'actual admin identity');same(c.batch.production_archived,true,'archived after final');same(c.summary.can_apply,false,'completed cannot apply');
    same(await rpc(db,'apply_admin_batch_completion_chunk_v1',[p.job_id]),c,'completed replay stable');
    const history=await rpc(db,'get_external_packaging_history_v1',[null,f.lot]);same(history.length,3,'admin history contains each physical declaration');same(history.every(event=>event.source==='admin_production_confirmation'&&event.event_type==='external_reconciliation'&&event.quantity===0&&event.metadata.proven_stage===null&&event.metadata.source_kind==='admin_confirmation'&&event.notes.includes('Não representa coleta')),true,'history never claims CSV/physical packaging proof');
    same(history.every(event=>typeof event.id==='string'&&Number.isFinite(Date.parse(event.created_at))&&typeof event.notes==='string'&&typeof event.event_label==='string'&&event.lot_id===f.lot&&['complete','missing'].includes(event.metadata.action)),true,'exact frontend history envelope compatible');
    await owner(db);same(await sqlValue('SELECT count(*)::int FROM production_stage_readings'),0,'no invented scans');same(await sqlValue('SELECT count(*)::int FROM production_entries'),0,'no invented OEE entries');same(await sqlValue('SELECT bool_and(NOT proven) FROM private.external_packaging_evidence'),true,'declaration is not unit proof');
    same(await sqlValue('SELECT count(*)::int FROM active_traceability_lots WHERE id=$1',[f.lot]),0,'closed lot removed from active view');same(await sqlValue('SELECT count(*)::int FROM production_lots WHERE id=$1',[f.lot]),1,'history retained');
    const imported=await sqlValue('SELECT to_jsonb(i)-\'file_bytes\' FROM private.external_packaging_imports i WHERE id=$1',[p.job_id]);same(imported.file_name,'encerramento-administrativo.json','honest JSON file');same(imported.admin_declaration.kind,'admin_confirmation','distinct declaration kind');same(imported.admin_declaration.oee_time_inferred,false,'explicit no OEE inference');
    same(await sqlValue('SELECT file_hash=encode(sha256(file_bytes),\'hex\') FROM private.external_packaging_imports WHERE id=$1',[p.job_id]),true,'exact declaration bytes/hash');
    await fail(()=>db.exec(inner(rollbacks[1])),/EVIDENCE_EXISTS/);
  });
  await scenario('25-piece chunk, another admin resumes, pending remains visible, final only once',async()=>{
    const f=await family(db,102,31);let p=await confirm(f);p=await rpc(db,'apply_admin_batch_completion_chunk_v1',[p.job_id]);same(p.processed,25,'bounded25');same(p.state,'applying','partial still applying');same(p.batch.production_closed_at,null,'no false final');same(p.batch.production_archived,false,'partial stays active');
    await owner(db);await db.query("UPDATE production_lots SET status='completed' WHERE id=$1",[f.lot]);same(await sqlValue('SELECT count(*)::int FROM active_traceability_lots WHERE id=$1',[f.lot]),1,'pending includes completed child');
    await db.query('UPDATE profiles SET active=false WHERE id=$1',[ADMIN]);await actor(db);await fail(()=>rpc(db,'apply_admin_batch_completion_chunk_v1',[p.job_id]),/administrador/);
    await actor(db,ADMIN2);p=await finish(p.job_id);same(p.state,'completed','another current admin resumes explicitly');same(p.created_by,ADMIN,'creator audit preserved');same(p.batch.production_closed_by,ADMIN2,'final admin recorded');
    await owner(db);same(await sqlValue("SELECT count(*)::int FROM system_audit_logs WHERE action='admin_batch_completion.chunk' AND metadata->>'resumed_by'=$1",[ADMIN2]),1,'resumer audited');
  });
  await scenario('stop preserves audited partials and requires new preview',async()=>{
    const f=await family(db,103,27);let p=await confirm(f);p=await rpc(db,'apply_admin_batch_completion_chunk_v1',[p.job_id]);p=await rpc(db,'stop_admin_batch_completion_v1',[p.job_id]);same(p.state,'stopped','stopped');same(p.processed,25,'partial facts retained');same(p.batch.production_archived,false,'stopped not hidden');same(p.summary.can_resume,false,'old stopped job cannot resume');await fail(()=>rpc(db,'apply_admin_batch_completion_chunk_v1',[p.job_id]),/Confirme/);
    const fresh=await rpc(db,'preview_admin_batch_completion_v1',[f.batch]);ok(fresh.job_id!==p.job_id,'new preview distinct audit');same(fresh.total,27,'all physicals re-evaluated');
  });
  await scenario('natural completed union and empty batch no fake job',async()=>{
    const f=await family(db,104,1);await owner(db);await db.query('UPDATE promob_import_batches SET completed_parts=total_parts WHERE id=$1',[f.batch]);await actor(db);const natural=await rpc(db,'preview_admin_batch_completion_v1',[f.batch]);same(natural.state,'already_completed','natural readonly');same(natural.job_id,null,'no fake adminjob');same(natural.batch.production_closed_at,null,'no false admin stamp');
    await owner(db);same(await sqlValue('SELECT count(*)::int FROM private.external_packaging_imports'),0,'no audit declaration fabricated');
    const empty=await family(db,105,0);await actor(db);const p=await rpc(db,'preview_admin_batch_completion_v1',[empty.batch]);same(p.summary.can_apply,false,'empty batch blocked');same(p.total,0,'empty no pieces');
  });
  await scenario('zero route flags and zero operation closure count canonical units',async()=>{
    const f=await family(db,106,2,{route:[]});await owner(db);await db.query('UPDATE production_pieces SET requires_cut=false,requires_packaging=false WHERE pcp_import_batch_id=$1',[f.batch]);let p=await confirm(f);p=await finish(p.job_id);same(p.state,'completed','zero-op closes');await owner(db);same(await sqlValue('SELECT pending_parts FROM promob_import_batches WHERE id=$1',[f.batch]),0,'canonicalpending0');same(await sqlValue('SELECT completed_parts FROM promob_import_batches WHERE id=$1',[f.batch]),2,'two logical units closed');same(await sqlValue('SELECT count(*)::int FROM private.external_packaging_evidence'),0,'zero fabricated operations');
  });
  await scenario('fallback true flags only, route raw remains unchanged',async()=>{
    const f=await family(db,107,1,{route:[]});let p=await confirm(f);p=await finish(p.job_id);await owner(db);same(await sqlValue('SELECT to_jsonb(route_steps) FROM production_pieces WHERE id=$1',[f.pieces[0]]),[],'raw route unchanged');same(await sqlValue('SELECT to_jsonb(completed_steps) FROM production_pieces WHERE id=$1',[f.pieces[0]]),['cut','packaging'],'only real true flags');
  });
  await scenario('legacy frontdoors cannot operate administrative jobs, including completed',async()=>{
    const f=await family(db,108,1);let p=await confirm(f);const calls=[['confirm_external_packaging_v1',[p.job_id,'TEST-108']],['apply_external_packaging_chunk_v1',[p.job_id]],['stop_external_packaging_v1',[p.job_id]],['get_external_packaging_file_v1',[p.job_id]],['get_external_packaging_resolution_v1',[p.job_id,0]],['refresh_external_packaging_preview_v1',[p.job_id]],['resolve_external_packaging_many_v1',[p.job_id,[],'external']],['resolve_external_packaging_v1',[p.job_id,1,'external',[],'justificativa']]];
    for(const phase of ['applying','completed']){await actor(db,OPERATOR);for(const [fn,args]of calls)await fail(()=>rpc(db,fn,args),/administrativo/);await actor(db);if(phase==='applying')p=await finish(p.job_id);}
  });
  await scenario('direct closure fields, origin tamper, private context are forbidden',async()=>{
    const f=await family(db,109,1);let p=await confirm(f);await actor(db);
    for(const expression of ["production_closed_at=now()","production_closed_by='"+ADMIN+"'","production_closed_reason='bypass'","production_closure_pending=false"])await fail(()=>db.query('UPDATE promob_import_batches SET '+expression+' WHERE id=$1',[f.batch]),/auditado/);
    await fail(()=>db.exec("INSERT INTO private.admin_batch_completion_context VALUES(txid_current(),'"+ADMIN+"','"+f.batch+"','"+p.job_id+"','final')"),/permission/);
    await owner(db);await fail(()=>db.query("UPDATE private.external_packaging_imports SET source_kind='official_csv' WHERE id=$1",[p.job_id]),/imutável/);await fail(()=>db.query("UPDATE private.external_packaging_imports SET admin_reason='alterada' WHERE id=$1",[p.job_id]),/imutável/);
  });
  await scenario('closed lifecycle denies original/destination retarget and new work',async()=>{
    const f=await family(db,110,1),other=await family(db,111,1);let p=await confirm(f);await finish(p.job_id);await owner(db);
    await fail(()=>db.query('UPDATE production_pieces SET pcp_import_batch_id=$2,lot_id=$3 WHERE id=$1',[f.pieces[0],other.batch,other.lot]),/encerrada/);
    await fail(()=>db.query('UPDATE production_pieces SET pcp_import_batch_id=$2,lot_id=$3 WHERE id=$1',[other.pieces[0],f.batch,f.lot]),/encerrada/);
    await fail(()=>db.query("INSERT INTO production_pieces(piece_uid,traceability_code,pcp_import_batch_id,lot_id) VALUES('new','new',$1,$2)",[f.batch,f.lot]),/encerrada/);
    await db.query("UPDATE production_pieces SET updated_at=now() WHERE id=$1",[f.pieces[0]]);checks++;
  });
  await scenario('new piece / relationship / quality action invalidates confirmed composition',async()=>{
    for(const mutation of ['piece','quality','action','route']){
      await db.exec('SAVEPOINT variant');const f=await family(db,112,1);let p=await confirm(f);await owner(db);
      if(mutation==='piece'){await db.query("INSERT INTO production_pieces(id,piece_uid,traceability_code,pcp_import_batch_id,lot_id) VALUES($1,'extra','extra',$2,$3)",[id(999112),f.batch,f.lot]);await own(db,'production_pieces',id(999112));}
      if(mutation==='route')await db.query("UPDATE production_pieces SET route_steps=ARRAY['cut','drill'] WHERE id=$1",[f.pieces[0]]);
      if(['quality','action'].includes(mutation)){await db.query('INSERT INTO quality_nonconformities(id,piece_id,lot_id) VALUES($1,$2,$3)',[id(500),f.pieces[0],f.lot]);await own(db,'quality_nonconformities',id(500));}
      await actor(db);await fail(()=>rpc(db,'apply_admin_batch_completion_chunk_v1',[p.job_id]),/mudou|mudaram|pendências/);await owner(db);await db.exec('ROLLBACK TO SAVEPOINT variant;RELEASE SAVEPOINT variant');
    }
  });
  await scenario('quality actions cancel with reason, no efficacy; piece and lot NC close with audit',async()=>{
    const f=await family(db,113,1);await owner(db);
    for(const [n,piece]of [[510,f.pieces[0]],[511,null]]){await db.query('INSERT INTO quality_nonconformities(id,piece_id,lot_id) VALUES($1,$2,$3)',[id(n),piece,f.lot]);await own(db,'quality_nonconformities',id(n));await db.query("INSERT INTO quality_actions(id,nonconformity_id,what,who_owner_name,when_deadline,status) VALUES($1,$2,'Corrigir','Responsável',now(),'pending')",[id(n+100),id(n)]);}
    let p=await confirm(f);p=await finish(p.job_id);await owner(db);same(await sqlValue("SELECT bool_and(status='closed') FROM quality_nonconformities"),true,'both NC closed');same(await sqlValue("SELECT bool_and(status='cancelled' AND NOT efficacy_verified AND result_notes LIKE '%declaração administrativa%') FROM quality_actions"),true,'actions cancelled honestly');same(await sqlValue("SELECT count(*)::int FROM private.admin_batch_completion_changes WHERE relation_name='quality_actions'"),2,'both action before/after audited');
  });
  await scenario('replacement states and recursive leaf accounting, no historical revival',async()=>{
    for(const [index,status]of ['requested','under_review','approved','released','in_production','completed','cancelled'].entries()){
      await db.exec('SAVEPOINT variant');const f=await family(db,120+index,2);await owner(db);const orderId=id(700+index);
      await db.query("INSERT INTO replacement_orders(id,original_piece_id,replacement_piece_id,status,reason) VALUES($1,$2,$3,$4,'Declaração sintética')",[orderId,f.pieces[0],['requested','under_review','cancelled'].includes(status)?null:f.pieces[1],status]);await own(db,'replacement_orders',orderId);
      if(!['requested','under_review','cancelled'].includes(status)){await db.query("UPDATE production_pieces SET is_replacement=true,original_piece_id=$2 WHERE id=$1",[f.pieces[1],f.pieces[0]]);await db.query("UPDATE production_pieces SET status='replaced',replacement_status='replaced' WHERE id=$1",[f.pieces[0]]);}
      let p=await confirm(f);p=await finish(p.job_id);same(p.state,'completed',status+' closes');await owner(db);same(await sqlValue('SELECT status FROM replacement_orders WHERE id=$1',[orderId]),status==='cancelled'?'cancelled':'completed',status+' history respected');same(await sqlValue('SELECT count(*)::int FROM private.external_packaging_decisions WHERE import_id=$1 AND processed',[p.job_id]),2,'all physical pieces represented');await db.exec('ROLLBACK TO SAVEPOINT variant;RELEASE SAVEPOINT variant');
    }
  });
  await scenario('foreign replacements / rework / NC block preview, fresh endpoint changes block apply',async()=>{
    for(const relation of ['replacement_orders','rework_orders','quality_nonconformities']){
      await db.exec('SAVEPOINT variant');const f=await family(db,140,1),other=await family(db,141,1,{sector:OTHER_SECTOR});await owner(db);const relationId=id(800);
      if(relation==='quality_nonconformities')await db.query('INSERT INTO quality_nonconformities(id,piece_id,lot_id) VALUES($1,$2,$3)',[relationId,f.pieces[0],f.lot]);
      else if(relation==='rework_orders')await db.query("INSERT INTO rework_orders(id,original_piece_id,replacement_piece_id,reason_id,stage_at_damage) VALUES($1,$2,$3,$4,'cut')",[relationId,f.pieces[0],other.pieces[0],id(9000)]);
      else await db.query("INSERT INTO replacement_orders(id,original_piece_id,replacement_piece_id,status,reason) VALUES($1,$2,$3,'requested','Declaração sintética')",[relationId,f.pieces[0],other.pieces[0]]);
      await own(db,relation,relationId,OTHER_SECTOR);await actor(db);const p=await rpc(db,'preview_admin_batch_completion_v1',[f.batch]);same(p.summary.can_apply,false,relation+' crossscope blocks');await owner(db);await db.exec('ROLLBACK TO SAVEPOINT variant;RELEASE SAVEPOINT variant');
    }
  });
  await scenario('shared order remains open; only changed parent rows journaled',async()=>{
    const f=await family(db,150,1),other=await family(db,151,1);await owner(db);
    await db.query('UPDATE production_lots SET order_id=$2,production_order_id=$2 WHERE id=$1',[other.lot,f.order]);
    const preserved=await sqlValue('SELECT to_jsonb(o) FROM production_orders o WHERE id=$1',[f.order]);
    let p=await confirm(f);p=await finish(p.job_id);await owner(db);
    same(await sqlValue('SELECT to_jsonb(o) FROM production_orders o WHERE id=$1',[f.order]),preserved,'shared open order byte-identical');
    same(await sqlValue('SELECT status FROM production_lots WHERE id=$1',[other.lot]),'in_progress','other batch child remains active');
    same(await sqlValue("SELECT count(*)::int FROM private.admin_batch_completion_changes WHERE job_id=$1 AND relation_name='production_lots' AND before_state IS DISTINCT FROM after_state",[p.job_id]),1,'target child before/after retained');
    same(await sqlValue("SELECT count(*)::int FROM private.admin_batch_completion_changes WHERE job_id=$1 AND relation_name='production_orders'",[p.job_id]),0,'shared unchanged order not declared closed');
  });
  await scenario('checkpoint250 cannot hide obsolete physical decisions',async()=>{
    const f=await family(db,152,251,{route:['cut']});await owner(db);await db.query("UPDATE production_pieces SET status='cancelled' WHERE id=$1",[f.pieces.at(-1)]);
    let p=await confirm(f);for(let n=0;n<10;n++)p=await rpc(db,'apply_admin_batch_completion_chunk_v1',[p.job_id]);
    same(p.processed,250,'exact checkpoint250');same(p.state,'applying','one obsolete piece still must be audited');same(p.batch.production_archived,false,'all logical roots done still visible');
    await owner(db);same(await sqlValue('SELECT pending_parts FROM promob_import_batches WHERE id=$1',[f.batch]),0,'all logical roots complete before physical tail');same(await sqlValue('SELECT production_closure_pending FROM promob_import_batches WHERE id=$1',[f.batch]),true,'pending guard explicit');
    await actor(db);p=await finish(p.job_id);same(p.total,251,'physical total includes cancelled');same(p.state,'completed','tail finally audited');
    await owner(db);same(await sqlValue('SELECT status FROM production_pieces WHERE id=$1',[f.pieces.at(-1)]),'cancelled','historical cancelled status retained');
  });
  await scenario('fresh moved replacement endpoint rejects before side effects',async()=>{
    const f=await family(db,153,2),other=await family(db,154,1);await owner(db);const rid=id(815);
    await db.query("INSERT INTO replacement_orders(id,original_piece_id,replacement_piece_id,status,reason) VALUES($1,$2,$3,'requested','Synthetic')",[rid,f.pieces[0],f.pieces[1]]);await own(db,'replacement_orders',rid);
    await db.query('UPDATE production_pieces SET is_replacement=true,original_piece_id=$2 WHERE id=$1',[f.pieces[1],f.pieces[0]]);await db.query("UPDATE production_pieces SET status='replaced',replacement_status='replaced' WHERE id=$1",[f.pieces[0]]);
    let p=await confirm(f);await owner(db);await db.query('UPDATE production_pieces SET pcp_import_batch_id=$2,lot_id=$3 WHERE id=$1',[f.pieces[1],other.batch,other.lot]);const before=await facts();
    await actor(db);await fail(()=>rpc(db,'apply_admin_batch_completion_chunk_v1',[p.job_id]),/Vínculo|outro lote|composição/);await owner(db);same(await facts(),before,'failed endpoint guard writes no business state');
  });
  await scenario('NC references must all agree before preview and apply',async()=>{
    for(const direction of ['foreign_lot','foreign_piece']){
      await db.exec('SAVEPOINT variant');const f=await family(db,155,1),other=await family(db,156,1);await owner(db);const nc=id(820);
      await db.query('INSERT INTO quality_nonconformities(id,piece_id,lot_id) VALUES($1,$2,$3)',[nc,direction==='foreign_lot'?f.pieces[0]:other.pieces[0],direction==='foreign_lot'?other.lot:f.lot]);await own(db,'quality_nonconformities',nc);
      await actor(db);const p=await rpc(db,'preview_admin_batch_completion_v1',[f.batch]);same(p.summary.can_apply,false,direction+' blocks inconsistent relationship');await owner(db);await db.exec('ROLLBACK TO SAVEPOINT variant;RELEASE SAVEPOINT variant');
    }
  });
  await scenario('blank batch code receives exact UUID confirmation; no NULL confirmation',async()=>{
    const f=await family(db,157,1);await owner(db);await db.query('UPDATE promob_import_batches SET general_lot_code=NULL WHERE id=$1',[f.batch]);await actor(db);const p=await rpc(db,'preview_admin_batch_completion_v1',[f.batch]);same(p.confirmation_text,'ENCERRAR LOTE '+f.batch,'exact identifier fallback');await fail(()=>rpc(db,'confirm_admin_batch_completion_v1',[p.job_id,p.fingerprint,'Justificativa suficiente.',null]),/exatamente/);
  });
  await scenario('quality action added after confirmation invalidates snapshot',async()=>{
    const f=await family(db,158,1);await owner(db);const nc=id(830);await db.query('INSERT INTO quality_nonconformities(id,piece_id,lot_id) VALUES($1,$2,$3)',[nc,f.pieces[0],f.lot]);await own(db,'quality_nonconformities',nc);let p=await confirm(f);await owner(db);
    await db.query("INSERT INTO quality_actions(id,nonconformity_id,what,who_owner_name,when_deadline) VALUES($1,$2,'Nova ação','Responsável',now())",[id(831),nc]);await actor(db);await fail(()=>rpc(db,'apply_admin_batch_completion_chunk_v1',[p.job_id]),/mudou/);
  });
  await scenario('foundation rollback requires newer metrics rollback first',async()=>{
    if(process.env.LEOFLOW_PERFORMANCE==='1') await rollbackPerformance(db, true);
    await db.exec(inner(rollbacks[1]));await db.exec("CREATE FUNCTION private.dashboard_external_completion_metrics_v1(date,date) RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$");
    await fail(()=>db.exec(inner(rollbacks[0])),/METRICS_FIRST/);same(await sqlValue("SELECT count(*)::int FROM pg_attribute WHERE attrelid='private.external_packaging_imports'::regclass AND attname='source_kind' AND NOT attisdropped"),1,'source kind retained after rejected rollback');
  });
  await scenario('terminal NC actions are cancelled without invented efficacy or historical revival',async()=>{
    for(const status of ['resolved','completed','cancelled']){
      await db.exec('SAVEPOINT variant');const f=await family(db,159,1);await owner(db);const nc=id(840),actionId=id(841);
      await db.query('INSERT INTO quality_nonconformities(id,piece_id,lot_id,status) VALUES($1,$2,$3,$4)',[nc,f.pieces[0],f.lot,status]);await own(db,'quality_nonconformities',nc);await db.query("INSERT INTO quality_actions(id,nonconformity_id,what,who_owner_name,when_deadline,status) VALUES($1,$2,'Ação','Responsável',now(),'in_progress')",[actionId,nc]);
      let p=await confirm(f);p=await finish(p.job_id);await owner(db);same(await sqlValue('SELECT status FROM quality_nonconformities WHERE id=$1',[nc]),status,'terminal NC history kept');same(await sqlValue("SELECT status='cancelled' AND NOT efficacy_verified AND result_notes<>'' FROM quality_actions WHERE id=$1",[actionId]),true,'pending action cancellation audited');await db.exec('ROLLBACK TO SAVEPOINT variant;RELEASE SAVEPOINT variant');
    }
  });
  await scenario('unexpected default grants reject installation atomically',async()=>{
    if(process.env.LEOFLOW_PERFORMANCE==='1') await rollbackPerformance(db, true);
    await db.exec(inner(rollbacks[1]));await db.exec(inner(rollbacks[0]));await db.exec('CREATE ROLE unexpected_reader');
    for(const kind of ['FUNCTIONS','TABLES']){
      await db.exec('SAVEPOINT default_acl');await db.exec(`ALTER DEFAULT PRIVILEGES IN SCHEMA private GRANT ALL ON ${kind} TO unexpected_reader`);
      await fail(()=>db.exec(inner(migrations[0])),/ACL_UNEXPECTED|PRIVACY_DRIFT/);same(await sqlValue("SELECT to_regclass('private.admin_batch_completion_changes')"),null,'default ACL rejection leaves no partial installation');await db.exec('ROLLBACK TO SAVEPOINT default_acl;RELEASE SAVEPOINT default_acl');
    }
  });
  console.log(JSON.stringify({checks,status:'PASS',migration_sha256:migrations.map(s=>crypto.createHash('sha256').update(s).digest('hex')),rollback_sha256:rollbacks.map(s=>crypto.createHash('sha256').update(s).digest('hex'))}));
}catch(e){console.error(JSON.stringify({message:e.message,code:e.code,detail:e.detail,where:e.where,stack:e.stack?.split('\n').slice(0,6)}));process.exitCode=1;}finally{await db.close();}
