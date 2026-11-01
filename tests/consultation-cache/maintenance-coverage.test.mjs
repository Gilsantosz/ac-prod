import {tmpdir} from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkMaintenanceCoverage } from './check-maintenance-coverage.mjs';

const common = ['captured34-role-flags-and-database-owner', 'original86-function-semantic-baseline',
  'candidate-installs-disabled', 'all4-dtos-2actors-before-maintenance',
  'business-content-identical-after-maintenance-and-truncate-rollbacks',
  'complete-cache-rollback-restores-exact-original-schema-and-business',
  'original86-function-guard-after-rollback', 'candidate-reapply-disabled-returns-canonical-dtos'];
const base = [...common, ...['ANALYZE public.production_pieces', 'VACUUM public.production_pieces',
  'ANALYZE private.consultation_cache_entries_v3', 'VACUUM private.consultation_cache_entries_v3',
  'REINDEX TABLE public.production_pieces', 'VACUUM FULL public.production_pieces',
  'REINDEX TABLE private.consultation_cache_entries_v3', 'update-privilege-plus-RLS-off-cannot-poison-payload',
  'unexpected-trigger-blocks-cache-and-owner-rearm']];
const parts = ['base', 'truncate-a', 'truncate-b', 'truncate-c'], source = 'a'.repeat(40);
const hot_path={hot_path_sha256:'e'.repeat(64),read_body_md5:'f'.repeat(32),revision_body_md5:'1'.repeat(32),policy_compiled_md5:'2'.repeat(32)};

test('coverage requires all38 distinct checks,21 relations, same clean source and fully stopped fixtures', async () => {
  const root = await mkdtemp(join(tmpdir(),'leoflow-maintenance-coverage-unit-'));
  const relations = Array.from({ length: 21 }, (_, n) => `public.test_relation_${String(n).padStart(2, '0')}`);
  const records = [];
  const write = async (file, value) => writeFile(file, JSON.stringify(value));
  try {
    for (const [index, part] of parts.entries()) {
      const suite = 'maintenance-' + part, folder = join(root, 'consultation-cache-' + suite);
      await mkdir(join(folder, suite), { recursive: true });
      const selected = index ? relations.slice((index - 1) * 7, index * 7) : [];
      const summary = { status: 'PASS', git_head: source, worktree_dirty: false, remote_calls: 0,
        input_manifest_sha256: 'b'.repeat(64), hot_path_source_sha256:hot_path.hot_path_sha256,hot_path,suites: [{ suite, status: 'PASS', all_clusters_stopped: true,hot_path }] };
      const result = { phase: 'PASS', partition: part, all_clusters_stopped: true, remote_calls: 0, capacity_claim: false,
        hot_path,hot_path_fixtures:[hot_path,hot_path],clusters: [{ stopped: true }], truncate_catalog: relations, truncate_partition: selected,
        checks: (index ? [...common, ...selected.map(name => `TRUNCATE ${name} CASCADE`)] : base).map(name => ({ case: name, status: 'PASS' })) };
      const summaryFile = join(folder, 'summary.json'), resultFile = join(folder, suite, 'native-maintenance-rollback-result.json');
      await write(summaryFile, summary);await write(resultFile, result);records.push({ summary, result, summaryFile, resultFile });
    }
    const valid = await checkMaintenanceCoverage(root, { expectedSourceSha: source });
    assert.equal(valid.original_distinct_checks, 38);assert.equal(valid.observations, 62);assert.equal(valid.capacity_claim, false);
    for (const mutate of [
      record => { record.summary.git_head = 'c'.repeat(40); },
      record => { record.summary.worktree_dirty = true; },
      record => { record.summary.input_manifest_sha256 = 'd'.repeat(64); },
      record => { record.result.all_clusters_stopped = false; },
      record => { record.result.hot_path_fixtures.pop(); },
      record => { record.result.hot_path_fixtures[1]={...hot_path,read_body_md5:'3'.repeat(32)}; },
      record => { record.result.hot_path_fixtures[1]={...hot_path,revision_body_md5:'3'.repeat(32)}; },
      record => { record.result.hot_path_fixtures[1]={...hot_path,policy_compiled_md5:'3'.repeat(32)}; },
      record => { record.summary.hot_path_source_sha256='3'.repeat(64); },
      record => { record.result.clusters = []; },
      record => { record.result.checks.pop(); },
      record => { record.result.truncate_partition = relations.slice(0, 7); },
    ]) {
      const original = records[2], changed = structuredClone(original);mutate(changed);
      await write(original.summaryFile, changed.summary);await write(original.resultFile, changed.result);
      await assert.rejects(checkMaintenanceCoverage(root, { expectedSourceSha: source }));
      await write(original.summaryFile, original.summary);await write(original.resultFile, original.result);
    }
    await rm(records[3].resultFile);
    await assert.rejects(checkMaintenanceCoverage(root, { expectedSourceSha: source }));
  } finally { await rm(root, { recursive: true, force: true }); }
});
