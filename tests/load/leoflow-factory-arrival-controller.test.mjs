import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createFactoryArrivalController, factoryArrivalPcpPlan } from './leoflow-factory-arrival-controller.mjs';
import { durableCsvPlan } from './leoflow-durable-plans.mjs';
import { writeSyntheticFiles } from './leoflow-synthetic-files.mjs';
import { fixtureTemplate } from './leoflow-fixture-template.mjs';
import { validateManifest } from './leoflow-100-machines.mjs';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const parentFixture = 'cap100-factory-test', fixtureId = parentFixture + '-nominal', schemaSha = 'a'.repeat(40);
const origin = 'https://smnsihksrhzbkhcbdjfu.supabase.co', key = 'sb_publishable_factory_fixture';
const session = n => ({ subject: id(n), session: id(n + 100), sectorId: id(900), accessToken: 'synthetic-own-session', refresh: async () => {} });
const observerSession = session(99);
const response = data => new Response(JSON.stringify(data), { status: 200 });
const options = { fixtureId, parentFixture, schemaSha, origin, key, observerSession };

test('the100-machine factory manifest rejects unsafe or incomplete source/target bindings before login', () => {
  const manifest = fixtureTemplate(), profile = { sessions: 100, pcp: 3, csv: 7, durationMs: 1800000, producerPeriodMs: 1800000,
    cacheMode: 'unprimed', resourceMode: 'popular', periodMs: 5000, burst: true };
  Object.assign(manifest, { bindingRequired: false, fixtureId, schemaSha, machineTopology: 'producers-within-readers', originalArchiveMeasured: true,
    factoryArrival: { version: 1, parentFixture, receiptFile: '/private/tmp/factory-receipts-unit.jsonl', finalOracleRequired: true },
    readers: Array.from({ length: 100 }, (_, slot) => ({ credential: 'machine-' + slot, sectorId: id(900), resources: [{ kind: 'general_lot', id: id(700) }] })),
    observer: { credential: 'observer', sectorId: id(900) } });
  for (const [kind, count, start] of [['pcp', 3, 0], ['csv', 7, 3]]) manifest.producers[kind] = {
    plan: kind === 'pcp' ? factoryArrivalPcpPlan() : durableCsvPlan(), actors: Array.from({ length: count }, (_, slot) => ({
      ...manifest.readers[start + slot], resources: [{ arrivalKey: `factory-${kind === 'pcp' ? 'p' : 'c'}${slot + 1}-n0001`,
        contextFile: '/private/tmp/immutable-factory-context.json', contextSha256: 'e'.repeat(64),
        sourceFileSha256: (slot + 1).toString(16).repeat(64), ...(kind === 'csv' ? { id: id(800 + slot) } : {}) }] })) };
  manifest.isolationChecks.forEach(check => { check.credential = 'machine-0'; });
  assert.doesNotThrow(() => validateManifest(manifest, profile));
  for (const mutate of [
    m => { m.factoryArrival.finalOracleRequired = false; },
    m => { m.originalArchiveMeasured = false; },
    m => { m.producers.pcp.actors[0].resources[0].id = id(20); },
    m => { m.producers.csv.actors[1].resources[0].id = m.producers.csv.actors[0].resources[0].id; },
    m => { m.producers.csv.actors[0].resources[0].contextSha256 = ''; },
    m => { m.producers.csv.actors[0].credential = 'outside-machine'; },
  ]) { const unsafe = structuredClone(manifest);mutate(unsafe);assert.throws(() => validateManifest(unsafe, profile)); }
});

test('independent CSV starts without a PCP arrival; fresh3500 PCP admission journals its real batch/job before parts', async () => {
  const directory = await mkdtemp('/private/tmp/leoflow-factory-controller-unit-');
  try {
    const files = await writeSyntheticFiles({ directory: join(directory, 'sources'), runTag: fixtureId, volumes: [3500] });
    const source = JSON.parse(await readFile(files.volumes[0].context_file));
    const journal = [], calls = [];
    const fetcher = async (url, request) => {
      const path = new URL(url).pathname; calls.push(path);
      assert.equal(request.headers.Authorization, 'Bearer synthetic-own-session');
      const body = typeof request.body === 'string' ? JSON.parse(request.body) : {};
      if (path.startsWith('/storage/')) return response({});
      if (path.endsWith('create_pcp_import_batch')) return response({ id: id(20) });
      if (path.endsWith('begin_pcp_file_job_v1')) { assert.equal(body.p_rows, 3500); return response({ job_id: id(21) }); }
      if (path.endsWith('stage_pcp_file_job_part_v1')) {
        assert.ok(journal.some(record => record.phase === 'receiving' && record.job_id === id(21)));
        assert.equal(body.p_job_id, id(21)); return response({});
      }
      if (path.endsWith('accept_pcp_file_job_v1')) return response({ durable: true });
      if (path.endsWith('queue_external_packaging_preview_v1')) { assert.equal(body.p_batch_id, id(30)); return response({ job_id: id(31) }); }
      if (path.endsWith('queue_external_packaging_v1')) return response({ job_id: id(32), kind: 'external', durable: true });
      if (path.endsWith('get_file_job_v1')) {
        const pcp = body.p_job_id === id(21), preview = body.p_job_id === id(31);
        return response({ job_id: body.p_job_id, batch_id: pcp ? id(20) : id(30), kind: pcp ? 'pcp' : preview ? 'external_preview' : 'external',
          resource_id: id(33), state: 'completed', processed: 3500, total: 3500, updated_at: new Date().toISOString() });
      }
      if(path.endsWith('register_leoflow_load_batch_v1')){assert.equal(body.p_batch_id,id(20));assert.equal(body.p_expectation.volume,3500);assert.equal(body.p_expectation.expectation_mode,'pcp_only');assert.equal(body.p_expectation.scenario,'all_missing');return response({registered:true});}
      throw new Error('Unexpected fixture endpoint');
    };
    const controller = createFactoryArrivalController({ ...options, fetcher, onReceipt: async record => journal.push(record) });
    const csv = await controller.execute({ event: { kind: 'csv', slot: 0, sequence: 0 }, plan: durableCsvPlan(), session: session(1),
      context: { fixtureId, schemaSha, resource: { ...source, id: id(30), arrivalKey: 'factory-c1-n0001', sourceFileSha256: source.csv.few_missing.sha256 } } });
    assert.equal(csv.success, true, csv.code);
    assert.equal(calls.some(path => path.endsWith('create_pcp_import_batch')), false);
    const pcp = await controller.execute({ event: { kind: 'pcp', slot: 0, sequence: 0 },
      plan: { ...factoryArrivalPcpPlan(), steps: factoryArrivalPcpPlan().steps.filter(step => step.forEach?.$value !== 'resource.images') }, session: session(2),
      context: { fixtureId, schemaSha, resource: { ...source, arrivalKey: 'factory-p1-n0001', sourceFileSha256: source.originalSha256 } } });
    assert.equal(pcp.success, true, pcp.code);assert.equal(controller.admissionsBlocked(), false);
    assert.equal(calls.filter(path => path.endsWith('create_pcp_import_batch')).length, 1);
    assert.equal(calls.filter(path => path.endsWith('stage_pcp_file_job_part_v1')).length, 74);
    assert.ok(calls.findIndex(path=>path.endsWith('register_leoflow_load_batch_v1'))<calls.findIndex(path=>path.endsWith('stage_pcp_file_job_part_v1')));
    assert.equal(journal.at(-1).job_id, id(21));
    assert.equal(journal[1].preview_job_id, id(31));assert.equal(journal[1].apply_job_id, id(32));
    assert.equal(JSON.stringify(journal).includes('synthetic-own-session'), false);
    assert.equal(journal.some(record => record.phase === 'batch_created' && record.batch_id === id(20)), true);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('lost creation acknowledgement stops future admissions without retrying the uncertain write', async () => {
  let calls = 0; const journal = [];
  const controller = createFactoryArrivalController({ ...options, onReceipt: async record => journal.push(record),
    fetcher: async url => {
      calls++;
      if (new URL(url).pathname.startsWith('/storage/')) return response({});
      assert.ok(url.endsWith('create_pcp_import_batch'));
      throw new DOMException('private transport detail', 'AbortError');
    } });
  const resource = { runTag: fixtureId, volume: 3500, arrivalKey: 'factory-p1-n0001', sourceFileSha256: 'b'.repeat(64),
    generalLotCode: 'FACTORY', originalBytes: 1 };
  // A successful disposable upload precedes the lost create acknowledgement.
  const plan = factoryArrivalPcpPlan();
  plan.steps[0] = { ...plan.steps[0], rawFile: undefined, path: '/storage/v1/object/productive-backups/fixture', body: {} };
  const result = await controller.execute({ event: { kind: 'pcp', slot: 0, sequence: 0 }, plan, session: session(2), context: { fixtureId, schemaSha, resource } });
  assert.equal(result.success, false);assert.equal(controller.admissionsBlocked(), true);assert.equal(calls, 2);
  assert.equal(journal.at(-1).phase, 'batch_created');assert.equal(journal.at(-1).success, false);
  const next = await controller.execute({ event: { kind: 'csv', slot: 0, sequence: 0 }, plan: durableCsvPlan(), session: session(3),
    context: { fixtureId, schemaSha, resource: { ...resource, id: id(30), arrivalKey: 'factory-c1-n0001' } } });
  assert.equal(next.code, 'factory_admission_blocked');assert.equal(calls, 2);
  assert.equal(JSON.stringify(journal).includes('private transport detail'), false);
});

test('an unavailable journal prevents the first mutation and foreign targets are rejected', async () => {
  let calls = 0;
  assert.throws(() => createFactoryArrivalController({ ...options, origin: 'https://uozuzdfvnufsjsonswag.supabase.co', onReceipt: async () => {} }));
  const controller = createFactoryArrivalController({ ...options, onReceipt: async () => { throw new Error('journal unavailable'); }, fetcher: async () => { calls++; return response({}); } });
  const result = await controller.execute({ event: { kind: 'csv', slot: 0, sequence: 0 }, plan: durableCsvPlan(), session: session(1),
    context: { fixtureId, schemaSha, resource: { runTag: fixtureId, volume: 3500, id: id(30), arrivalKey: 'factory-c1-n0001' } } });
  assert.equal(result.success, false);assert.equal(calls, 0);assert.equal(controller.admissionsBlocked(), true);
});
