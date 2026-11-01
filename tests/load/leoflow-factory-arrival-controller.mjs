import { CAPACITY_PROJECT_REF } from './leoflow-capacity-auth-fixture.mjs';
import { executePlan, assertPublicKey } from './leoflow-load-core.mjs';
import { pairedArrivalPcpPlan } from './leoflow-paired-arrival-controller.mjs';
import { sourceExpectation } from './leoflow-capacity-prepare-run.mjs';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const failed = code => ({ success: false, code, requests: 0, requestBytes: 0, responseBytes: 0,
  http429: 0, retries: 0, operations: [], receipts: [], checkpoints: [] });
export const factoryArrivalPcpPlan = () => ({ ...pairedArrivalPcpPlan(), name: 'factory-arrival-durable-pcp-file' });

function combine(results, began) {
  return { ...(results.at(-1) || failed('factory_missing_result')), success: results.every(r => r.success),
    durationMs: performance.now() - began,
    ...Object.fromEntries(['requests', 'requestBytes', 'responseBytes', 'http429', 'retries', 'uploadedBytes']
      .map(key => [key, results.reduce((sum, result) => sum + (result[key] || 0), 0)])),
    ...Object.fromEntries(['operations', 'receipts', 'checkpoints'].map(key => [key, results.flatMap(r => r[key] || [])])),
    ...(results.some(r => Number.isFinite(r.receiptMs)) ? { receiptMs: Math.max(...results.map(r => r.receiptMs || 0)) } : {}) };
}

// PCP creates its own new batch at arrival time. CSV updates seven separately
// seeded targets; there is no PCP/CSV rendezvous and no industrial fallback.
export function createFactoryArrivalController({ fixtureId, parentFixture, schemaSha, origin, key,
  observerSession, fetcher = fetch, baseDir = '.', onReceipt }) {
  if (origin !== `https://${CAPACITY_PROJECT_REF}.supabase.co` || !/^[a-f0-9]{40}$/.test(schemaSha || '')
    || !/^[a-z0-9-]{6,28}$/.test(parentFixture || '') || !fixtureId?.startsWith(parentFixture + '-')
    || !/^[a-z0-9-]{7,40}$/.test(fixtureId) || !uuid.test(observerSession?.subject || '')
    || !uuid.test(observerSession?.session || '') || typeof onReceipt !== 'function') {
    throw new Error('Factory arrivals require exact staging, source, observer, namespace and a private receipt journal.');
  }
  assertPublicKey(key);
  let blocked = false;
  const offered = new Set(), receipts = [];
  const journal = async record => { receipts.push(record); await onReceipt(record); };
  const execute = async ({ event, plan, session, context }) => {
    const resource = context.resource, isPcp = event.kind === 'pcp';
    if (!['pcp', 'csv'].includes(event.kind) || !Number.isInteger(event.slot) || event.slot < 0
      || event.slot >= (isPcp ? 3 : 7) || !Number.isSafeInteger(event.sequence) || event.sequence < 0
      || context.fixtureId !== fixtureId || context.schemaSha !== schemaSha || resource?.runTag !== fixtureId
      || resource.volume !== 3500 || !uuid.test(session?.subject || '') || !uuid.test(session?.session || '')
      || session.subject === observerSession.subject || session.session === observerSession.session) {
      throw new Error('Factory producer/source/observer identity mismatch.');
    }
    if (blocked) return failed('factory_admission_blocked');
    const arrivalKey = `factory-${isPcp ? 'p' : 'c'}${event.slot + 1}-n${String(event.sequence + 1).padStart(4, '0')}`;
    if (offered.has(arrivalKey)) return failed('duplicate_factory_arrival');
    offered.add(arrivalKey);
    if (resource.arrivalKey !== arrivalKey || isPcp && (resource.id || resource.jobId)
      || !isPcp && !uuid.test(resource.id || '')) throw new Error('Factory arrivals must bind new PCP sources or an existing CSV target.');
    const began = performance.now(), results = [];
    const audit = { format: 'leoflow-factory-receipt-v1', fixture_id: fixtureId, source_sha: schemaSha,
      arrival_key: arrivalKey, kind: event.kind, slot: event.slot, sequence: event.sequence,
      source_sha256: resource.sourceFileSha256, sector_id: session.sectorId };
    let live = { ...context, requestKey: arrivalKey };
    const record = async (phase, values = {}) => journal({ ...audit, phase, ...values, at: new Date().toISOString() });
    const run = async steps => {
      if (blocked && !uuid.test(live.jobId || '')) return failed('factory_admission_blocked');
      const remaining = Math.ceil(Math.min(plan.timeoutMs || 900000, 900000) - (performance.now() - began));
      if (remaining <= 0) return failed('timeout');
      return executePlan({ ...plan, steps, timeoutMs: remaining }, { origin, key, session,
        context: live, baseDir, fetcher });
    };
    try {
      await record('attempt', { batch_id: resource.id || null });
      if (isPcp) {
        if (plan.steps[0]?.name !== 'archive-pcp-original' || plan.steps[1]?.path !== '/rest/v1/rpc/create_pcp_import_batch'
          || plan.steps[2]?.path !== '/rest/v1/rpc/begin_pcp_file_job_v1') throw new Error('Missing measured canonical PCP admission.');
        for (let index = 0; index < 3; index++) {
          const result = await run([plan.steps[index]]); results.push(result); live = result.context || live;
          await record(['original_uploaded', 'batch_created', 'receiving'][index], { success: result.success,
            batch_id: live.batchId || null, job_id: live.jobId || null, code: result.code || null });
          if (!result.success) { blocked = true; return combine(results, began); }
          if (index === 1 && !uuid.test(live.batchId || '') || index === 2 && !uuid.test(live.jobId || '')) {
            throw new Error('Canonical admission did not return a UUID receipt.');
          }
        }
        live = { ...live, resource: { ...resource, id: live.batchId, jobId: live.jobId } };
        const expectation={...sourceExpectation(live.resource,{sourceSha:schemaSha,scenario:'all_missing'}),expectation_mode:'pcp_only'};
        const registered=await executePlan({name:'register-factory-pcp-source',timeoutMs:25000,steps:[{
          path:'/rest/v1/rpc/register_leoflow_load_batch_v1',body:{p_fixture_id:fixtureId,p_batch_id:live.batchId,p_expectation:expectation},expect:{status:200}
        }]},{origin,key,session:observerSession,context:{fixtureId,schemaSha},baseDir,fetcher});
        registered.operations=registered.operations.map(operation=>({...operation,controller:true}));results.push(registered);
        await record('registered',{success:registered.success,batch_id:live.batchId,job_id:live.jobId,code:registered.code||null});
        if(!registered.success){blocked=true;return combine(results,began);}
        results.push(await run(plan.steps.slice(3)));
      } else {
        results.push(await run(plan.steps));
      }
      const result = results.at(-1); live = result.context || live;
      await record('terminal_observed', { success: result.success, batch_id: isPcp ? live.batchId : resource.id,
        job_id: live.jobId || null, preview_job_id: live.previewJobId || null, apply_job_id: live.applyJobId || null,
        import_id: live.importId || null, code: result.code || null });
      if (!result.success) blocked = true;
      return combine(results, began);
    } catch {
      blocked = true;
      return combine([...results, failed('factory_guard_or_journal_failed')], began);
    }
  };
  return { execute, receipts, admissionsBlocked: () => blocked, failArrival: () => { blocked = true; },
    registerRun: () => executePlan({ name: 'register-factory-run', steps: [{ path: '/rest/v1/rpc/register_leoflow_load_run_v1',
      body: { p_parent_fixture: parentFixture, p_run_id: fixtureId, p_source_sha: schemaSha }, expect: { status: 200 } }] },
    { origin, key, session: observerSession, context: {}, baseDir, fetcher, timeoutMs: 25000 }) };
}
