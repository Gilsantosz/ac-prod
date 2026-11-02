import {cacheHotPathCandidate,assertInstalledHotPath} from './build-cache-hot-path.mjs';
import {proofPath} from './proof-paths.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createScaledRealRlsCoreFixture as createRealRlsCoreFixture } from './scaled-core-seed.mjs';

const report = { phase:'bootstrap', error_comparison:'SQLSTATE and primary PostgreSQL MESSAGE, excluding different diagnostic call contexts', checks:[], remote_calls:0, engine:'Native PostgreSQL17 with captured real read RLS and exact application role flags',
  industrial_write_equivalence:false, capacity_claim:false };
const clean = value => Array.isArray(value) ? value.map(clean) : value && typeof value==='object'
  ? Object.fromEntries(Object.entries(value).filter(([key])=>key!=='as_of').map(([key,item])=>[key,clean(item)])) : value;
const check = (value,label) => { assert.ok(value,label); report.checks.push(label); };
let c;
try {
  c=await createRealRlsCoreFixture();
  // The embedded connection retains the gateway identity after RESET SESSION
  // AUTHORIZATION. Restore the original owner explicitly for fixture DDL only.
  c.owner=()=>c.db.exec('SET SESSION AUTHORIZATION postgres; RESET ROLE');
  report.fixture_owner_restore='Explicit original owner for local DDL; authenticated scope remains the captured fixture implementation';
  const call=(name,args=[])=>c.value(`SELECT ${name}(${args.map((_,i)=>'$'+(i+1)).join(',')})`,args);
  await c.owner();
  report.volume=c.volume;
  await c.db.exec(await readFile(new URL('./complete-scope-fix.sql',import.meta.url),'utf8'));
  const triggers=JSON.parse(await readFile(new URL('./catalog/revision-trigger-catalog.json',import.meta.url),'utf8')).triggers.filter(t=>/^consultation_revision_(insert|update|delete)_v2$/.test(t.name)&&t.definition.endsWith('EXECUTE FUNCTION private.track_consultation_revision_v2()'));assert.equal(triggers.length,51);
  for(const t of triggers)await c.db.exec(t.definition);
  const templates=triggers.filter(t=>t.definition.includes('ON public.production_entries '));assert.equal(templates.length,3);
  for(const table of ['private.ws_edges','private.ws_relations','private.sector_access_control','private.external_packaging_evidence'])for(const t of templates)await c.db.exec(t.definition.replace('ON public.production_entries ','ON '+table+' '));
  report.phase='start-captured-projection';
  report.projection_start=await call('private.start_consultation_projection_v2');
  report.phase='backfill-captured-projection';
  let processed=0;const chunks=[];
  for(let i=0;i<25;i++){const next=await call('private.backfill_consultation_projection_v2',[1000]);chunks.push(next);processed+=next.processed;if(!next.pending)break;}
  report.projection_backfill={processed,chunks};assert.equal(processed,c.volume,'every physical piece is projected');assert.equal(chunks.at(-1).pending,false);

  report.phase='activate-captured-projection';
  report.projection_activation=await call('private.activate_consultation_paging_v2');
  await c.scope(c.actor,c.sector);
  const actorRole=(await c.db.query('SELECT current_user,session_user')).rows[0];
  assert.deepEqual(actorRole,{current_user:'authenticated',session_user:'authenticator'});
  report.authenticated_role_check=actorRole;
  report.phase='canonical-before-cache';
  const initialArgs=['general_lot',c.batch];
  const initial=await call('public.get_order_consultation_initial_v2',initialArgs);
  check(initial.found===true,'canonical target is visible to actor A');
  assert.equal(Number(initial.summary_by_population.original.quantity),c.volume/2,'the selected-sector count is exact at this volume');
  check(JSON.stringify(initial).includes(c.piece),'canonical includes the selected-sector piece');
  check(!JSON.stringify(initial).includes(c.otherPiece),'canonical excludes the foreign-sector piece');
  await c.owner();
  report.phase='install-local-prototype';
  report.prototype_owner=(await c.db.query("SELECT current_user,session_user,has_schema_privilege(current_user,'private','USAGE') AS private_usage")).rows[0];
  const hotPathCandidate=await cacheHotPathCandidate(),prototype=hotPathCandidate.sql;report.candidate_sha256=hotPathCandidate.candidate_sha256;
  report.prototype_sha256=createHash('sha256').update(prototype).digest('hex');
  await c.db.exec(prototype);report.hot_path=await assertInstalledHotPath(c.db);
  report.phase='derive-authenticated-cache-class';
  await c.scope(c.actor,c.sector);
  report.prototype_authenticated=(await c.db.query("SELECT current_user,session_user,has_schema_privilege(current_user,'private','USAGE') AS private_usage")).rows[0];
  const actorClass=await call('private.consultation_cache_actor_class_v3');
  check(actorClass!==null,'actual operator class is derived under authenticated RLS');
  await c.owner();
  await c.db.query(`UPDATE private.consultation_cache_settings_v3 SET target_ids=$1::uuid[],
    target_sectors=$2::jsonb,approved_classes=$3::jsonb`,[[c.batch],JSON.stringify({[c.batch]:c.sector}),JSON.stringify([actorClass])]);
  report.phase='activate-local-cache-proof';
  await call('private.consultation_cache_activate_v3');
  await c.scope(c.actor,c.sector);
  check(await call('private.consultation_cache_proven_v3'),'captured real scope satisfies the local cache metadata proof');
  report.phase='cold-warm-equivalence';
  const started=performance.now();
  const cold=await call('public.get_order_consultation_initial_cached_v3',initialArgs);
  report.cold_ms=performance.now()-started;
  assert.deepEqual(clean(cold),clean(await call('public.get_order_consultation_initial_v2',initialArgs)));
  report.checks.push('actor A cold DTO equals every canonical field except as_of');
  const warmStarted=performance.now();
  const warm=await call('public.get_order_consultation_initial_cached_v3',initialArgs);
  report.warm_ms=performance.now()-warmStarted;
  assert.deepEqual(warm,cold); report.checks.push('warm DTO reuses the exact stored result');
  await c.owner();
  check(Number(await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3'))===1,'one physical cache entry after cold/warm');
  await c.scope(c.cohortActor,c.sector);
  report.phase='independent-equivalent-actor';
  const second=await call('public.get_order_consultation_initial_cached_v3',initialArgs);
  assert.deepEqual(clean(second),clean(await call('public.get_order_consultation_initial_v2',initialArgs)));
  report.checks.push('independent equivalent actor receives its own complete canonical DTO');
  check(second.revision!==cold.revision,'equivalent accounts retain distinct revision tokens');
  await c.owner();
  check(Number(await c.value('SELECT count(*) FROM private.consultation_cache_entries_v3'))===1,'equivalent actor shares one entry without UID-dependent duplication');
  await c.scope(c.cohortActor,c.sector);
  await assert.rejects(()=>call('public.list_order_consultation_pieces_cached_v3',
    ['general_lot',c.batch,cold.revision,null,50,{},true]),error=>error.code==='40001');
  report.checks.push('a token issued to actor A cannot be used by the equivalent independent actor');
  await c.scope(c.actor,c.sector);
  for(const [canonical,args] of [
    ['get_order_consultation_summary_v2',initialArgs],
    ['list_order_consultation_pieces_v2',['general_lot',c.batch,cold.revision,null,50,{},true]],
    ['list_order_consultation_missing_v2',[c.batch,cold.revision,null,3,{},true]],
  ]) {
    report.phase='full-dto-'+canonical;
    const expected=clean(await call('public.'+canonical,args));
    const cached='public.'+canonical.replace('_v2','_cached_v3');
    assert.deepEqual(clean(await call(cached,args)),expected);
    assert.deepEqual(clean(await call(cached,args)),expected);
    report.checks.push(canonical+' cold and warm preserve every canonical field');
  }
  const outcome=async(name)=>{try{return {ok:true,value:clean(await call(name,initialArgs))};}
    catch(error){return {ok:false,error:{code:error.code||null,message:error.message.split(/\nCONTEXT:/)[0].replace(/^ERROR:\s*/, '')}};}};
  for(const [label,user,sector] of [['foreign sector',c.otherActor,c.otherSector],['inactive profile',c.inactiveActor,c.sector]]){
    report.phase=label;
    await c.scope(user,sector);
    const canonical=await outcome('public.get_order_consultation_initial_v2');
    check(!canonical.ok || canonical.value?.found===false,label+' is denied the target by the canonical rules');
    assert.deepEqual(await outcome('public.get_order_consultation_initial_cached_v3'),canonical);
    report.checks.push(label+' has the identical canonical authorization result');
  }
  report.phase='scaled-local-equivalence-pass';
} catch(error) {
  report.failure_phase=report.phase; report.phase='failed';
  report.error={code:error.code||null,message:error.message.split(/\nCONTEXT:/)[0].replace(/^ERROR:\s*/, ''),detail:error.detail||null,where:error.where||null,position:error.position||null};
  process.exitCode=1;
} finally {
  await writeFile(proofPath('scaled-cache-core-'+(c?.volume||process.env.LEOFLOW_LOCAL_CORE_PIECES||1000)+'-result.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});
  await c?.db.close();
}
console.log(JSON.stringify({phase:report.phase,checks:report.checks.length,volume:report.volume,cold_ms:report.cold_ms,warm_ms:report.warm_ms,error:report.error,remote_calls:0,capacity_claim:false}));
