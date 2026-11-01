import test from 'node:test';
import assert from 'node:assert/strict';
import { factorySourcePlan, factoryCsvVersions } from './leoflow-factory-sources.mjs';
import { makeSyntheticFiles } from './leoflow-synthetic-files.mjs';
import { arrivalSchedule } from './leoflow-load-core.mjs';

test('the factory source budget matches all ten real open-loop arrival streams', () => {
  for (const producerPeriodMs of [1800000, 3600000]) {
    const plan = factorySourcePlan({ durationMs: 7200000, producerPeriodMs });
    const events = arrivalSchedule({ sessions: plan.machines, pcp: plan.pcp, csv: plan.csv,
      durationMs: plan.durationMs, producerPeriodMs, periodMs: 5000, burst: true });
    assert.equal(events.filter(e => e.kind === 'pcp').length, plan.pcpFiles);
    assert.equal(events.filter(e => e.kind === 'csv').length, plan.csvFiles);
    assert.equal(plan.maximumPhysicalPieces, plan.seedPieces + plan.nominalPcpPieces);
    assert.equal(plan.remoteCalls, 0);assert.equal(plan.bindingRequired, true);
  }
  assert.throws(() => factorySourcePlan({ volume: 5000 }));
  assert.throws(() => factorySourcePlan({ producerPeriodMs: 600000 }));
  assert.throws(() => factorySourcePlan({ durationMs: 24 * 3600000 }));
});

test('successive CSV arrivals preserve one composition and make distinct irreversible packaging progress', () => {
  const source = makeSyntheticFiles({ runTag: 'factory-csv-source', volume: 3500 });
  const versions = factoryCsvVersions(source, 4);
  assert.deepEqual(versions.map(v => v.expected.declared_missing_quantity), [350, 300, 250, 200]);
  assert.equal(new Set(versions.map(v => v.sha256)).size, 4);
  for (const [index, version] of versions.entries()) {
    assert.equal(version.expected.original_uids.length, 3500);
    assert.equal(version.expected.missing_uids.length, version.expected.declared_missing_quantity);
    assert.equal(version.expected.external_completions + version.expected.declared_missing_quantity, 3500);
    assert.ok(version.expected.missing_uids.every(uid => version.expected.original_uids.includes(uid)));
    if (index) assert.ok(version.expected.missing_uids.every(uid => versions[index - 1].expected.missing_uids.includes(uid)));
    assert.equal(version.expected.operator_production_entries_delta, 0);
    assert.equal(version.expected.shipping_inferred, 0);
  }
  assert.throws(() => factoryCsvVersions(source, 5));
  assert.throws(() => factoryCsvVersions({ ...source, normalized: [] }, 1));
});
