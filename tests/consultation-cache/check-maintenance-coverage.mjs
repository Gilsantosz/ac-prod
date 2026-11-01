import {commonHotPathProof} from './hot-path-proof.mjs';
import {checkNativeHotPathCoverage} from './check-native-hot-path-coverage.mjs';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const parts = ['base', 'truncate-a', 'truncate-b', 'truncate-c'];
const common = ['captured34-role-flags-and-database-owner', 'original86-function-semantic-baseline',
  'candidate-installs-disabled', 'all4-dtos-2actors-before-maintenance',
  'business-content-identical-after-maintenance-and-truncate-rollbacks',
  'complete-cache-rollback-restores-exact-original-schema-and-business',
  'original86-function-guard-after-rollback', 'candidate-reapply-disabled-returns-canonical-dtos'];
const read = async file => JSON.parse(await readFile(file, 'utf8'));

export async function checkMaintenanceCoverage(directory, { expectedSourceSha, allowDirty = false } = {}) {
  assert.match(expectedSourceSha || '', /^[a-f0-9]{40}$/, 'Exact tested source SHA is required');
  const observed = [], union = new Set();
  let inputs, relations, baseNames, hot_path;
  for (const [index, part] of parts.entries()) {
    const suite = 'maintenance-' + part, root = join(resolve(directory), 'consultation-cache-' + suite);
    const summary = await read(join(root, 'summary.json'));
    const result = await read(join(root, suite, 'native-maintenance-rollback-result.json'));
    assert.equal(summary.status, 'PASS');assert.equal(summary.git_head, expectedSourceSha);
    if (!allowDirty) assert.equal(summary.worktree_dirty, false, 'Dirty source cannot approve CI');
    assert.equal(summary.remote_calls, 0);assert.equal(summary.suites.length, 1);
    assert.equal(summary.suites[0].suite, suite);assert.equal(summary.suites[0].status, 'PASS');
    assert.equal(summary.suites[0].all_clusters_stopped, true);
    assert.equal(result.phase, 'PASS');assert.equal(result.partition, part);assert.equal(result.all_clusters_stopped, true);
    assert.ok(Array.isArray(result.clusters) && result.clusters.length > 0 && result.clusters.every(cluster => cluster.stopped));
    assert.equal(result.remote_calls, 0);assert.equal(result.capacity_claim, false);
    assert.equal(result.hot_path_fixtures?.length,2,'Initial install and OFF reapply must both prove the same hot path');
    const currentHotPath=commonHotPathProof([summary.hot_path,summary.suites[0].hot_path,result.hot_path,...result.hot_path_fixtures]);
    assert.equal(summary.hot_path_source_sha256,currentHotPath.hot_path_sha256);
    hot_path=commonHotPathProof([...(hot_path?[hot_path]:[]),currentHotPath]);
    assert.match(summary.input_manifest_sha256 || '', /^[a-f0-9]{64}$/);
    inputs ??= summary.input_manifest_sha256;assert.equal(summary.input_manifest_sha256, inputs);
    relations ??= result.truncate_catalog;
    assert.equal(relations.length, 21);assert.equal(new Set(relations).size, 21);
    assert.deepEqual(result.truncate_catalog, relations);
    const expectedRelations = part === 'base' ? [] : relations.slice((index - 1) * 7, index * 7);
    assert.deepEqual(result.truncate_partition, expectedRelations, 'No duplicated or omitted TRUNCATE partition');
    const names = result.checks.map(check => { assert.equal(check.status, 'PASS');return check.case; });
    assert.equal(names.length, part === 'base' ? 17 : 15);assert.equal(new Set(names).size, names.length);
    if (part === 'base') {
      assert.ok(common.every(name => names.includes(name)));assert.ok(names.every(name => !name.startsWith('TRUNCATE ')));
      baseNames = names;
    } else {
      assert.deepEqual([...names].sort(), [...common, ...expectedRelations.map(name => `TRUNCATE ${name} CASCADE`)].sort());
    }
    for (const name of names) union.add(name);
    observed.push({ part, observations: names.length, truncate_relations: expectedRelations, all_clusters_stopped: true });
  }
  assert.deepEqual([...union].sort(), [...baseNames, ...relations.map(name => `TRUNCATE ${name} CASCADE`)].sort());
  assert.equal(union.size, 38, 'All38 original maintenance checks must be present');
  return { status: 'PASS', source_sha: expectedSourceSha, input_manifest_sha256: inputs, hot_path,
    original_distinct_checks: union.size, observations: observed.reduce((n, p) => n + p.observations, 0),
    truncate_relations: relations, partitions: observed, allow_dirty_local_validation: allowDirty,
    remote_calls: 0, capacity_claim: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [directory, source, mode] = process.argv.slice(2);
    assert.ok(mode === undefined || mode === '--allow-dirty-local', 'Unknown proof option');
    const result = await checkMaintenanceCoverage(directory, { expectedSourceSha: source, allowDirty: mode === '--allow-dirty-local' });
    result.native_hot_path=await checkNativeHotPathCoverage(directory,{expectedSourceSha:source,allowDirty:mode==='--allow-dirty-local'});
    commonHotPathProof([result.hot_path,result.native_hot_path.hot_path]);
    await writeFile(join(resolve(directory), 'maintenance-coverage.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result));
  } catch (error) { console.error(error.message);process.exitCode = 1; }
}
