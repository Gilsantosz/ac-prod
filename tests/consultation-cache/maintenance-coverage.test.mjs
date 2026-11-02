import {tmpdir} from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkMaintenanceCoverage } from './check-maintenance-coverage.mjs';
import {MAINTENANCE_CI_PARTS,MAINTENANCE_COMMON_CHECKS,MAINTENANCE_BASE_CHECKS,maintenancePartitionRelations,maintenancePartitionCheckCount} from './maintenance-partitions.mjs';

const common=MAINTENANCE_COMMON_CHECKS,base=MAINTENANCE_BASE_CHECKS;
const parts=['base','truncate-a1','truncate-a2','truncate-b','truncate-c'],source='a'.repeat(40);
const ranges={base:[0,0],'truncate-a1':[0,3],'truncate-a2':[3,7],'truncate-b':[7,14],'truncate-c':[14,21]};
const hot_path={hot_path_sha256:'e'.repeat(64),read_body_md5:'f'.repeat(32),revision_body_md5:'1'.repeat(32),policy_compiled_md5:'2'.repeat(32),catalog_body_md5:'4'.repeat(32)};

test('only A is split 3+4 while full and original A preserve exact selections and check counts',()=>{
 const catalog=Array.from({length:21},(_,n)=>`public.test_relation_${String(n).padStart(2,'0')}`);
 assert.deepEqual(MAINTENANCE_CI_PARTS,parts);
 assert.deepEqual(maintenancePartitionRelations('full',catalog),catalog);
 assert.deepEqual(maintenancePartitionRelations('truncate-a',catalog),catalog.slice(0,7));
 assert.deepEqual([...maintenancePartitionRelations('truncate-a1',catalog),...maintenancePartitionRelations('truncate-a2',catalog)],maintenancePartitionRelations('truncate-a',catalog));
 const selected=parts.flatMap(part=>maintenancePartitionRelations(part,catalog));
 assert.deepEqual(selected,catalog);assert.equal(new Set(selected).size,21);
 for(const [part,count]of Object.entries({full:38,base:17,'truncate-a':15,'truncate-a1':11,'truncate-a2':12,'truncate-b':15,'truncate-c':15}))assert.equal(maintenancePartitionCheckCount(part),count);
 for(const part of parts)assert.deepEqual(maintenancePartitionRelations(part,catalog),catalog.slice(...ranges[part]));
 assert.throws(()=>maintenancePartitionRelations('truncate-unknown',catalog));
 assert.throws(()=>maintenancePartitionCheckCount('truncate-unknown'));
 assert.throws(()=>maintenancePartitionRelations('truncate-a1',catalog.slice(1)));
 assert.throws(()=>maintenancePartitionRelations('truncate-a2',[catalog[0],...catalog.slice(0,20)]));
 assert.throws(()=>maintenancePartitionRelations('truncate-a2',[...catalog].reverse()));
});

test('five-part coverage requires all38 distinct checks,21 relations,70 observations and stopped fixtures', async () => {
  const root = await mkdtemp(join(tmpdir(),'leoflow-maintenance-coverage-unit-'));
  const relations = Array.from({ length: 21 }, (_, n) => `public.test_relation_${String(n).padStart(2, '0')}`);
  const records = [];
  const write = async (file, value) => writeFile(file, JSON.stringify(value));
  try {
    for (const part of parts) {
      const suite = 'maintenance-' + part, folder = join(root, 'consultation-cache-' + suite);
      await mkdir(join(folder, suite), { recursive: true });
      const selected=relations.slice(...ranges[part]);
      const summary = { status: 'PASS', git_head: source, worktree_dirty: false, remote_calls: 0,
        input_manifest_sha256: 'b'.repeat(64), hot_path_source_sha256:hot_path.hot_path_sha256,hot_path,suites: [{ suite, status: 'PASS', all_clusters_stopped: true,hot_path }] };
      const result = { phase: 'PASS', partition: part, all_clusters_stopped: true, remote_calls: 0, capacity_claim: false,
        hot_path,hot_path_fixtures:[hot_path,hot_path],clusters: [{ stopped: true }], truncate_catalog: relations, truncate_partition: selected,
        checks: (part==='base'?base:[...common,...selected.map(name=>`TRUNCATE ${name} CASCADE`)]).map(name => ({ case: name, status: 'PASS' })) };
      const summaryFile = join(folder, 'summary.json'), resultFile = join(folder, suite, 'native-maintenance-rollback-result.json');
      await write(summaryFile, summary);await write(resultFile, result);records.push({ summary, result, summaryFile, resultFile });
    }
    const valid = await checkMaintenanceCoverage(root, { expectedSourceSha: source });
    assert.equal(valid.original_distinct_checks,38);assert.equal(valid.observations,70);assert.equal(valid.partitions.length,5);assert.equal(valid.capacity_claim,false);
    for (const mutate of [
      record => { record.summary.git_head = 'c'.repeat(40); },
      record => { record.summary.worktree_dirty = true; },
      record => { record.summary.input_manifest_sha256 = 'd'.repeat(64); },
      record => { record.result.all_clusters_stopped = false; },
      record => { record.result.hot_path_fixtures.pop(); },
      record => { record.result.hot_path_fixtures[1]={...hot_path,read_body_md5:'3'.repeat(32)}; },
      record => { record.result.hot_path_fixtures[1]={...hot_path,revision_body_md5:'3'.repeat(32)}; },
      record => { record.result.hot_path_fixtures[1]={...hot_path,policy_compiled_md5:'3'.repeat(32)}; },
      record => { record.result.hot_path_fixtures[1]={...hot_path,catalog_body_md5:'3'.repeat(32)}; },
      record => { record.summary.hot_path_source_sha256='3'.repeat(64); },
      record => { record.result.clusters = []; },
      record => { record.result.checks.pop(); },
      record => { record.result.checks[0]={...record.result.checks[1]}; },
      record => { record.result.checks[0].status='FAIL'; },
      record => { record.result.partition='truncate-a'; },
      record => { record.result.truncate_partition = relations.slice(0, 7); },
      record => { record.result.truncate_partition = relations.slice(0, 4); },
      record => { record.result.truncate_catalog=[...relations].reverse(); },
    ]) {
      const original = records[2], changed = structuredClone(original);mutate(changed);
      await write(original.summaryFile, changed.summary);await write(original.resultFile, changed.result);
      await assert.rejects(checkMaintenanceCoverage(root, { expectedSourceSha: source }));
      await write(original.summaryFile, original.summary);await write(original.resultFile, original.result);
    }
    const wrongBase=structuredClone(records[0]);wrongBase.result.checks[8].case='substitute-missing-base-check';
    await write(wrongBase.resultFile,wrongBase.result);await assert.rejects(checkMaintenanceCoverage(root,{expectedSourceSha:source}));
    await write(records[0].resultFile,records[0].result);
    // A1 and A2 cannot exchange relations even when all21 relations remain in the union.
    const swapped=structuredClone(records.slice(1,3)),first=swapped[0].result.truncate_partition[0];
    swapped[0].result.truncate_partition[0]=swapped[1].result.truncate_partition[0];swapped[1].result.truncate_partition[0]=first;
    for(const record of swapped){record.result.checks=[...common,...record.result.truncate_partition.map(name=>`TRUNCATE ${name} CASCADE`)].map(name=>({case:name,status:'PASS'}));await write(record.resultFile,record.result);}
    await assert.rejects(checkMaintenanceCoverage(root,{expectedSourceSha:source}));
    for(const record of records.slice(1,3))await write(record.resultFile,record.result);
    await rm(records[1].resultFile);
    await assert.rejects(checkMaintenanceCoverage(root, { expectedSourceSha: source }));
  } finally { await rm(root, { recursive: true, force: true }); }
});
