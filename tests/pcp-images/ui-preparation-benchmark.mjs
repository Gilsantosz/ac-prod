import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { matchPcpImages } from '../../src/lib/pcpImageMatching.mjs';
import { mergePcpImageFiles } from '../../src/lib/pcpUploadSelection.mjs';
import { copyPcpUiFiles, mergePcpUiImages, matchPcpImagesCooperatively } from '../../src/lib/pcpImageUiPreparation.mjs';

// Metadata-only benchmark; no images, database, browser upload, or network.
// setImmediate represents task boundaries in Node. Browser paint/input latency
// must be measured separately; elapsed and longest observed CPU task are data,
// not absolute CI assertions susceptible to machine load and garbage collection.
const imageFiles = duplicateNames => Array.from({ length: 10000 }, (_, index) => ({
  name: duplicateNames ? 'shared.bmp' : `part-${index}.bmp`, size: 1024, lastModified: 1,
  webkitRelativePath: `folder-${index}/${duplicateNames ? 'shared.bmp' : `part-${index}.bmp`}`,
}));
const planRows = duplicateNames => Array.from({ length: 20000 }, (_, index) => ({
  imageFileName: duplicateNames ? 'shared.bmp' : `part-${index % 10000}.bmp`,
  pieceName: `PECA ${index}`, width: 120, height: 2600,
}));

async function cooperative(operation) {
  const durations = [];
  let resumed = performance.now(), first = true, yields = 0;
  const started = performance.now();
  const result = await operation({
    async yieldTask() {
      if (!first) durations.push(performance.now() - resumed);
      first = false; yields++;
      await new Promise(resolve => setImmediate(resolve));
      resumed = performance.now();
    },
  });
  durations.push(performance.now() - resumed);
  return { result, elapsed_ms: performance.now() - started, longest_task_ms: Math.max(...durations), task_yields: yields };
}
const rounded = value => Math.round(value * 100) / 100;
const reports = [];

const files = imageFiles(false);
const list = { length: files.length };
files.forEach((value, index) => { list[index] = value; });
const copied = await cooperative(options => copyPcpUiFiles(list, options));
assert.deepEqual(copied.result, files);
reports.push({ phase: 'copy non-iterable FileList 10,000', elapsed_ms: rounded(copied.elapsed_ms), longest_task_ms: rounded(copied.longest_task_ms), task_yields: copied.task_yields });

const mergeStarted = performance.now();
const baselineMerged = mergePcpImageFiles(files.slice(0, 5000), files);
const mergeBaselineMs = performance.now() - mergeStarted;
const merged = await cooperative(options => mergePcpUiImages(files.slice(0, 5000), files, options));
assert.deepEqual(merged.result, baselineMerged);
reports.push({ phase: 'merge 5,000 existing + 10,000 selected', baseline_block_ms: rounded(mergeBaselineMs), elapsed_ms: rounded(merged.elapsed_ms), longest_task_ms: rounded(merged.longest_task_ms), task_yields: merged.task_yields });

for (const duplicateNames of [false, true]) {
  const selected = imageFiles(duplicateNames), rows = planRows(duplicateNames);
  const baselineStarted = performance.now();
  const baseline = matchPcpImages(rows, selected);
  const baselineMs = performance.now() - baselineStarted;
  const prepared = await cooperative(options => matchPcpImagesCooperatively(rows, selected, [], options));
  assert.deepEqual(prepared.result, baseline);
  reports.push({ phase: duplicateNames ? '20,000 rows / 10,000 duplicate basenames' : '20,000 rows / 10,000 distinct images',
    baseline_block_ms: rounded(baselineMs), elapsed_ms: rounded(prepared.elapsed_ms), longest_task_ms: rounded(prepared.longest_task_ms),
    task_yields: prepared.task_yields, matched: prepared.result.matched.length, conflicts: prepared.result.conflicts.length });
  const refreshed = await cooperative(options => matchPcpImagesCooperatively(rows, selected, [{ file_key: 'SAVED.BMP' }], options));
  assert.deepEqual(refreshed.result, matchPcpImages(rows, selected, [{ file_key: 'SAVED.BMP' }]));
  reports.push({ phase: duplicateNames ? 'cached indexes / duplicate basenames' : 'cached indexes / distinct images',
    elapsed_ms: rounded(refreshed.elapsed_ms), longest_task_ms: rounded(refreshed.longest_task_ms), task_yields: refreshed.task_yields });
}

console.log(JSON.stringify({ contract: 'Deep equality against the established matcher/merge passed for every dataset.',
  environment: { node: process.version, scheduler: 'setImmediate', chunk_items: 250, cpu_budget_ms: 8 }, reports }, null, 2));
