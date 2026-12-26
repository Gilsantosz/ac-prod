import assert from 'node:assert/strict';
import { setup,read,migrationNames,family,actor,owner,own,rpc,value,ADMIN,OPERATOR,id } from './setup.mjs';
const db=await setup(); let checks=0;
const eq=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
try {
 for(const name of migrationNames) await db.exec(await read('supabase/migrations/'+name));
 await db.exec(await read('tests/admin-batch-completion/fixtures/apply-skip-settled-v1.sql'));
 await db.exec("CREATE TABLE private.test_piece_writes(piece_id uuid); CREATE FUNCTION private.test_count_piece_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN INSERT INTO private.test_piece_writes VALUES(NEW.id); RETURN NEW; END$$; CREATE TRIGGER test_piece_write AFTER UPDATE ON public.production_pieces FOR EACH ROW EXECUTE FUNCTION private.test_count_piece_write();");
 const f=await family(db,701,4,{route:['cut','packaging']});
 await actor(db);
 await owner(db);
 for(const piece of f.pieces.slice(0,3)){
  for(const step of ['cut','packaging']){
   const reading=id(900000+f.pieces.indexOf(piece)*10+(step==='cut'?0:1));
   await db.query("INSERT INTO production_stage_readings(id,lot_id,piece_id,tag_value,step_name,status) VALUES($1,$2,$3,'TEST',$4,'approved')",[reading,f.lot,piece,step]);
   await own(db,'production_stage_readings',reading);
  }
  await db.query("UPDATE production_pieces SET completed_steps=route_steps,current_stage='Concluída',status='completed',packaging_status='packed',rework_status='none',replacement_status='none',is_blocked=false WHERE id=$1",[piece]);
 }
 // The third completed piece still needs its packaging field repaired.
 await db.query("UPDATE production_pieces SET packaging_status='pending' WHERE id=$1",[f.pieces[2]]);
 await db.exec('TRUNCATE private.test_piece_writes');
 await actor(db);
 const preview=await rpc(db,'preview_admin_batch_completion_v1',[f.batch]);
 eq(preview.state,'preview','mixed batch requires a real administrative declaration');
 const job=await rpc(db,'confirm_admin_batch_completion_v1',[preview.job_id,preview.fingerprint,'Conferência sintética com peças concluídas e pendentes.',preview.confirmation_text]);
 await actor(db,OPERATOR);
 await assert.rejects(()=>rpc(db,'apply_admin_batch_completion_chunk_v1',[job.job_id]),/administrador|permiss/i);checks++;
 await actor(db);
 let result=job;
 for(let n=0;n<20 && result.state==='applying';n++)result=await rpc(db,'apply_admin_batch_completion_chunk_v1',[job.job_id]);
 eq(result.state,'completed','mixed job finishes');
 eq(result.processed,4,'every physical piece has a confirmed decision');
 await owner(db);
 for(const piece of f.pieces.slice(0,2))eq(await value(db,'SELECT count(*)::int FROM private.test_piece_writes WHERE piece_id=$1',[piece]),0,'settled physical row is not rewritten');
 for(const piece of f.pieces.slice(2))assert.ok(await value(db,'SELECT count(*)::int FROM private.test_piece_writes WHERE piece_id=$1',[piece])>0,'pending fields are still updated'),checks++;
 eq(await value(db,'SELECT count(*)::int FROM private.external_packaging_decisions WHERE import_id=$1 AND processed',[job.job_id]),4,'all decisions remain auditable');
 eq(await value(db,'SELECT count(*)::int FROM private.external_packaging_evidence WHERE import_id=$1',[job.job_id]),8,'every route receives explicit administrative evidence');
 eq(await value(db,"SELECT count(*)::int FROM system_audit_logs WHERE action='admin_batch_completion.piece'"),4,'per-piece audit is retained');
 eq(await value(db,'SELECT count(*)::int FROM production_stage_readings'),6,'administrative closure creates no operator scans');
 eq(await value(db,'SELECT pending_parts FROM promob_import_batches WHERE id=$1',[f.batch]),0,'canonical pending total reaches zero');
 eq(await value(db,"SELECT count(*)::int FROM production_pieces WHERE pcp_import_batch_id=$1 AND status='completed' AND packaging_status='packed'",[f.batch]),4,'final state agrees for both execution paths');
 await actor(db);
 eq((await rpc(db,'apply_admin_batch_completion_chunk_v1',[job.job_id])).state,'completed','completed replay remains idempotent');
 console.log(JSON.stringify({checks,status:'PASS',settled_rows_rewritten:0,audit_preserved:true}));
} finally { await db.close(); }

