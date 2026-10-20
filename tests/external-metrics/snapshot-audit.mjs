import { testAuditHelperEquivalence } from './audit-helper-equivalence.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Runs in the real operational-metrics fixture after the current142/config3 migrations.
// Stage B is the shipped migration/rollback. Nested scenarios remove only their outer transaction commands.
export async function testSnapshotAuditProjection({db,own,actor,rpc,allPeriods,counts,same,ok,denied,transaction,ROOT,PACK,DENIED,INACTIVE,FOREIGN,CUT_ONLY,SECTOR,LOT}) {
 const load=path=>readFile(new URL(`../../supabase/${path}`,import.meta.url),'utf8');
 const basename='20261020184512_dashboard_snapshot_audit_projection.sql';
 const migration=await load(`migrations/${basename}`),rollback=await load(`rollbacks/${basename}`);
 const backfill=await load('maintenance/backfill_dashboard_snapshot_audit_projection.sql');
 const shippedB=await load('migrations/20261020184812_dashboard_typed_snapshot_audit.sql');
 const shippedRollbackB=await load('rollbacks/20261020184812_dashboard_typed_snapshot_audit.sql');
 const nested=source=>{
  assert.equal((source.match(/^BEGIN;$/gm)||[]).length,1,'exactly one outer BEGIN');
  assert.equal((source.match(/^COMMIT;$/gm)||[]).length,1,'exactly one outer COMMIT');
  return source.replace(/^BEGIN;\n/m,'').replace(/^COMMIT;\n/m,'');
 };
 const candidate=nested(shippedB),restore=nested(shippedRollbackB);
 const transactionalBackfill=backfill.replace(/^BEGIN;\n/m,'').replace(/^COMMIT;\n/m,'');
 const bodyHash=()=>db.query("select md5(prosrc) value from pg_proc where oid='private.dashboard_external_completion_metrics_v1(date,date)'::regprocedure").then(r=>r.rows[0].value);
 const compare=async note=>{
  await actor();const original=await allPeriods();await own();await db.exec(candidate);
  try {await actor();same(await allPeriods(),original,note);}
  catch(error){console.error(JSON.stringify({auditCompareError:error.message,code:error.code,note}));throw error;}
  finally {await own();await db.exec(restore);}
 };
 await own();const initialFacts=await counts();
 for(const mutation of [
  'grant execute on function private.dashboard_external_completion_metrics_v1(date,date) to anon',
  'alter table private.external_packaging_decisions disable trigger external_completion_decision_projection_refresh',
  'grant select on private.external_completion_decision_projections to anon',
  'alter table private.external_completion_decision_projections add column audit_ready boolean',
  'alter default privileges in schema private grant execute on functions to unexpected_projection_reader',
 ]) await transaction(async()=>{await db.exec(mutation);await assert.rejects(db.exec(migration),e=>e.message.includes('EXTERNAL_METRICS_AUDIT_'));ok(true,'audit stage rejects source/relation/ACL/collision drift');});
 await db.exec(migration);
 same(await bodyHash(),'142b4f07c0b23767a31b42dd2cce853f','additive audit migration leaves RPC142 unchanged');
 same((await db.query('select count(*)::int n from private.external_completion_decision_projections where audit_ready')).rows[0].n,0,'audit stage never backfills historical decisions');
 same(await counts(),initialFacts,'audit stage does not change business or evidence rows');
 await transaction(async()=>{await assert.rejects(db.exec(migration),e=>e.message.includes('EXTERNAL_METRICS_AUDIT_'));ok(true,'audit stage rejects unknown reapplication');});
 await compare('missing audit readiness follows exact original JSON path in all six periods');
 await db.exec(backfill);await db.exec(backfill);
 same((await db.query('select count(*)::int n from private.external_completion_decision_projections where audit_ready')).rows[0].n,3,'bounded audit backfill upgrades three existing decisions idempotently');
 await compare('ready audit cache preserves complete JSON across all six periods');
 const derivedMatches=async()=>{
  const result=await db.query(`select bool_and(jsonb_build_object('valid',cache.audit_valid,'bl',cache.audit_before_lot_text,'al',cache.audit_after_lot_text,
   'bb',cache.audit_before_batch_text,'ab',cache.audit_after_batch_text,'bs',to_jsonb(cache.audit_before_steps),'as',to_jsonb(cache.audit_after_steps))=
   jsonb_build_object('valid',audit.audit_valid,'bl',audit.before_lot_text,'al',audit.after_lot_text,'bb',audit.before_batch_text,'ab',audit.after_batch_text,
    'bs',to_jsonb(audit.before_steps),'as',to_jsonb(audit.after_steps))) value
   from private.external_completion_decision_projections cache join private.external_packaging_decisions source on source.id=cache.decision_id
   cross join lateral private.external_completion_audit_projection_v1(source.piece_id,source.route_prefix,source.apply_before_state,source.after_state) audit`);
  same(result.rows[0].value,true,'trigger/backfill fields exactly match pure source derivation');
 };
 await derivedMatches();
 await testAuditHelperEquivalence(db,same,ok);
 // Exercise the exact deployed wrappers once outside any fixture transaction.
 await actor();const beforeOfficialB=await allPeriods();await own();
 await db.exec(shippedB);await actor();same(await allPeriods(),beforeOfficialB,'shipped B transaction preserves the entire JSON in six periods');await own();
 same(await bodyHash(),'ce0f29d113797d32397756e9349cf6ab','exact shipped B installs the expected body');
 await db.exec(shippedRollbackB);
 same(await bodyHash(),'142b4f07c0b23767a31b42dd2cce853f','exact shipped B rollback restores the preceding body');
 same(await counts(),initialFacts,'literal shipped B and rollback never change business/evidence rows');
 const proc=(await db.query("select provolatile,prosecdef,proisstrict,proparallel,prorows,proconfig from pg_proc where oid='private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb)'::regprocedure")).rows[0];
 same(proc,{provolatile:'i',prosecdef:false,proisstrict:false,proparallel:'s',prorows:1,proconfig:['search_path=pg_catalog']},'audit helper is pure, non-strict, one-row and invoker-only');
 for(const role of ['anon','authenticated','service_role']) {
  same((await db.query("select has_function_privilege($1,'private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb)','EXECUTE') value",[role])).rows[0].value,false,'no API role can call audit helper');
  same((await db.query("select has_table_privilege($1,'private.external_completion_decision_projections','SELECT,INSERT,UPDATE,DELETE') value",[role])).rows[0].value,false,'derived audit fields have no API table grants');
 }
 // Every source input and every eligibility transition refreshes or invalidates the same row atomically.
 const target=(await db.query('select min(id) id from private.external_packaging_decisions')).rows[0].id;
 for(const sql of [
  "piece_id='00000000-0000-4000-8000-000000000302'",
  "route_prefix=array['cut','packaging']",
  "apply_before_state=apply_before_state-'id'",
  "after_state=jsonb_set(after_state,'{completed_steps}','[\"cut\",null,0.0,{\"x\":1},[\"edge\"],\"cut\"]')",
  "root_piece_id=null", "match_context='{\"unit_identity_proven\":false}'",
 ]) await transaction(async()=>{await db.query(`update private.external_packaging_decisions set ${sql} where id=$1`,[target]);await derivedMatches();await compare(`atomic audit update ${sql} preserves entire JSON`);});
 for(const [clear,restoreValue]of[["processed=false","processed=true"],["action='missing'","action='complete'"],["result='other'","result='externally_completed'"]])await transaction(async()=>{
  await db.query(`update private.external_packaging_decisions set ${clear} where id=$1`,[target]);
  same((await db.query('select count(*)::int n from private.external_completion_decision_projections where decision_id=$1',[target])).rows[0].n,0,'eligibility invalidation removes derived audit row');
  await compare('ineligible source is never admitted by the cache');
  await db.query(`update private.external_packaging_decisions set ${restoreValue} where id=$1`,[target]);await derivedMatches();
 });
 for(const sql of [
  'delete from private.external_completion_decision_projections',
  "update private.external_completion_decision_projections set audit_ready=false,audit_valid=false,audit_before_lot_text='bad',audit_after_lot_text='bad',audit_before_steps=array['bad']",
  "update private.external_completion_decision_projections set audit_ready=false,metadata_ready=false,route_prefix=null,match_context=null",
 ])await transaction(async()=>{await db.exec(sql);await compare('missing/unready cache ignores derived values and preserves the original fallback');});
 const mutations=[
  "update private.external_packaging_decisions set apply_before_state=apply_before_state-'id'",
  "update private.external_packaging_decisions set after_state=jsonb_set(after_state,'{lot_id}','null')",
  "update private.external_packaging_decisions set apply_before_state=jsonb_set(apply_before_state,'{completed_steps}','[null,0.0,{\"a\":1},[\"nested\"],\"cut\",\"cut\"]')",
  "update private.external_packaging_decisions set after_state=jsonb_set(after_state,'{completed_steps}','[\"cut\",\"edge\",\"packaging\",null,0.0,{\"a\":1},[\"nested\"]]')",
  "update private.external_packaging_decisions set route_prefix='[0:2]={cut,edge,packaging}'::text[]",
  "update private.external_packaging_decisions set route_prefix='[2:4]={cut,edge,packaging}'::text[]",
  'update private.external_packaging_decisions set route_prefix=null',
  "update private.external_packaging_decisions set route_prefix=array[]::text[]",
  "update private.external_packaging_decisions set after_state=jsonb_set(after_state,'{route_steps}','{}')",
  "update private.external_packaging_decisions set apply_before_state='[]',after_state='42'",
  "insert into public.production_stage_readings values('00000000-0000-4000-8000-000000000301','approved','bordo')",
  `insert into public.lot_step_events values('${LOT}','finish',1,'edge')`,
  `insert into public.production_entries(lot_id,approval_status,is_manual,entry_mode,produced,step_code)values('${LOT}','valid',true,'manual',1,'cut')`,
  "update public.routing_steps set active=false where code='edge'",
  "update private.ownership set sector_id='00000000-0000-4000-8000-000000000011' where relation='production_pieces'",
  "delete from private.external_packaging_evidence where step_code='edge'",
  "update private.external_packaging_evidence set proven=true where step_code='cut'",
  "update public.pcp_piece_images set diagram_analysis='{\"status\":\"pending\"}'",
  "update public.production_lot_items set edge_meters=9 where edge_meters>0",
  "update public.pcp_import_rows set normalized_payload=normalized_payload||'{\"width\":\"900\"}'",
  "update public.production_lots set order_number='CURRENT-LIVE-ORDER'",
 ];
 for(const sql of mutations)await transaction(async()=>{await db.exec(sql);await compare('cached immutable audit never freezes current auth/catalog/evidence/manual/B1 or changes JSON: '+sql);});
 // Auth/source gates are exercised under the candidate, not only in the preceding baseline.
 await db.exec(candidate);
 try {
  for(const uid of[ROOT,PACK,CUT_ONLY]){await actor(uid);const current=await allPeriods();await own();await db.exec(restore);await actor(uid);same(await allPeriods(),current,'ready audit keeps exact actor cell visibility');await own();await db.exec(candidate);}
  for(const uid of[DENIED,INACTIVE,FOREIGN,null]){await actor(uid);await denied(rpc());}
  await actor(ROOT,SECTOR,'service_role');await denied(rpc());
  await actor(ROOT);await assert.rejects(rpc('2026-10-18','2026-10-17'),e=>e.code==='22023');ok(true,'candidate keeps range validation');
  await own();await assert.rejects(db.exec(rollback),e=>e.message.includes('EXTERNAL_METRICS_AUDIT_RPC_CHANGED'));ok(true,'additive rollback refuses an active consuming RPC');await db.exec('ROLLBACK');
 }finally{await own();await db.exec(restore);}
 // More than one batch proves LIMIT1000; source facts stay inside this test transaction.
 await transaction(async()=>{
  const inserted=await db.query(`insert into private.external_packaging_decisions(import_id,piece_id,root_piece_id,processed,action,result,apply_before_state,after_state,route_prefix,match_context)
   select import_id,piece_id,root_piece_id,processed,action,result,apply_before_state,after_state,route_prefix,match_context
   from private.external_packaging_decisions cross join generate_series(1,335) where id=$1 returning id`,[target]);
  same(inserted.rows.length,335,'synthetic backfill scale fixture created');
  // Use 1,005 copies without altering authoritative business assertions after rollback.
  await db.query(`insert into private.external_packaging_decisions(import_id,piece_id,root_piece_id,processed,action,result,apply_before_state,after_state,route_prefix,match_context)
   select import_id,piece_id,root_piece_id,processed,action,result,apply_before_state,after_state,route_prefix,match_context from private.external_packaging_decisions where id=any($1::bigint[])`,[inserted.rows.map(r=>r.id)]);
  await db.query(`insert into private.external_packaging_decisions(import_id,piece_id,root_piece_id,processed,action,result,apply_before_state,after_state,route_prefix,match_context)
   select import_id,piece_id,root_piece_id,processed,action,result,apply_before_state,after_state,route_prefix,match_context from private.external_packaging_decisions where id=any($1::bigint[])`,[inserted.rows.map(r=>r.id)]);
  await db.query('update private.external_completion_decision_projections set audit_ready=false where decision_id<>all($1::bigint[])',[[1,2,3]]);
  await db.exec(transactionalBackfill);
  same((await db.query('select count(*)::int n from private.external_completion_decision_projections where not audit_ready')).rows[0].n,5,'first maintenance batch upgrades at most1000');
  await db.exec(transactionalBackfill);same((await db.query('select count(*)::int n from private.external_completion_decision_projections where not audit_ready')).rows[0].n,0,'second bounded batch completes five remaining rows');
 });
 for(const mutation of[
  'grant execute on function private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb) to anon',
  'alter table private.external_packaging_decisions disable trigger external_completion_decision_projection_refresh',
  'alter table private.external_completion_decision_projections alter column audit_valid type text using audit_valid::text',
 ])await transaction(async()=>{await db.exec(mutation);await assert.rejects(db.exec(rollback),e=>e.message.includes('EXTERNAL_METRICS_AUDIT_'));ok(true,'audit rollback rejects helper/relation/shape drift');});
 await db.exec(rollback);
 same(await bodyHash(),'142b4f07c0b23767a31b42dd2cce853f','audit rollback retains RPC142');
 same((await db.query("select to_regprocedure('private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb)') is null value")).rows[0].value,true,'rollback drops only the new pure helper');
 same((await db.query("select md5(prosrc) value from pg_proc where oid='private.refresh_external_completion_decision_projection_v1()'::regprocedure")).rows[0].value,'84401aafbae001ef03725fa1d244ab65','rollback restores exact prior trigger');
 same((await db.query("select count(*)::int n from pg_attribute where attrelid='private.external_completion_decision_projections'::regclass and attname like 'audit_%' and not attisdropped")).rows[0].n,0,'rollback removes the eight derived columns only');
 same(await counts(),initialFacts,'all audit tests and rollback preserve business/evidence row counts');
 await db.exec(migration);await db.exec(backfill);await compare('additive stage reapplies cleanly after guarded rollback');await db.exec(rollback);
}
