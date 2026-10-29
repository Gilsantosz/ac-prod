import { afterEach, describe, expect, it, vi } from 'vitest';
import { matchPcpImages, MAX_IMAGE_BYTES } from './pcpImageMatching.mjs';
import { mergePcpImageFiles } from './pcpUploadSelection.mjs';
import { copyPcpUiFiles, mergePcpUiImages, matchPcpImagesCooperatively } from './pcpImageUiPreparation.mjs';

const file = (name, extra = {}) => ({ name, size: 32, lastModified: 1,
  arrayBuffer: vi.fn(() => { throw new Error('Binary data must not be read during selection'); }),
  slice: vi.fn(() => { throw new Error('Pixels must not be read during selection'); }), ...extra });
const immediate = { yieldTask: () => Promise.resolve(), now: () => 0 };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('cooperative PCP image draft preparation', () => {
  it('uses the native scheduler with its receiver and retains metadata task boundaries without scheduling timers', async () => {
    let reads = 0;
    const boundaries = [], list = { length: 7 };
    for (let index = 0; index < list.length; index++) Object.defineProperty(list, index, { get() { reads++; return index; } });
    const nativeScheduler = { yield: vi.fn(function () {
      expect(this).toBe(nativeScheduler); boundaries.push(reads); return Promise.resolve();
    }) };
    vi.stubGlobal('scheduler', nativeScheduler);
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const pending = copyPcpUiFiles(list, { batchSize: 3, now: () => 0 });
    expect(reads).toBe(0);
    expect(await pending).toEqual([0,1,2,3,4,5,6]);
    expect(boundaries).toEqual([0,3,6]); expect(timer).not.toHaveBeenCalled();
  });

  it.each([undefined, { yield: null }])('retains timer yielding when the native API is unavailable: %j', async nativeScheduler => {
    vi.useFakeTimers(); vi.stubGlobal('scheduler', nativeScheduler);
    let reads = 0;
    const list = { length: 5 };
    for (let index = 0; index < list.length; index++) Object.defineProperty(list, index, { get() { reads++; return index; } });
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const pending = copyPcpUiFiles(list, { batchSize: 2, now: () => 0 });
    expect(reads).toBe(0); expect(timer).toHaveBeenCalledTimes(1);
    await vi.runAllTimersAsync();
    expect(await pending).toEqual([0,1,2,3,4]); expect(timer).toHaveBeenCalledTimes(3);
    expect(timer.mock.calls.every(([, delay]) => delay === 0)).toBe(true);
  });

  it('discards metadata work after cancellation at a native scheduling boundary', async () => {
    const controller = new AbortController(); let reads = 0;
    const list = { length: 6 };
    for (let index = 0; index < list.length; index++) Object.defineProperty(list, index, { get() { reads++; return index; } });
    const nativeScheduler = { yield: vi.fn(() => { if (reads === 2) controller.abort(); return Promise.resolve(); }) };
    vi.stubGlobal('scheduler', nativeScheduler);
    await expect(copyPcpUiFiles(list, { signal: controller.signal, batchSize: 2, now: () => 0 })).rejects.toMatchObject({ name: 'AbortError' });
    expect(reads).toBe(2); expect(nativeScheduler.yield).toHaveBeenCalledTimes(2);
  });

  it('discards a cancelled timer continuation before touching FileList metadata', async () => {
    vi.useFakeTimers(); vi.stubGlobal('scheduler', undefined);
    const controller = new AbortController(), read = vi.fn(() => file('one.bmp'));
    const list = { length: 1, get 0() { return read(); } };
    const pending = copyPcpUiFiles(list, { signal: controller.signal });
    const rejection = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort(); await vi.runAllTimersAsync(); await rejection;
    expect(read).not.toHaveBeenCalled();
  });

  it('lets feedback paint before reading a non-iterable FileList and caps each task by the requested item budget', async () => {
    const files = Array.from({ length: 11 }, (_, n) => file(`${n}.bmp`));
    let reads = 0;
    const list = { length: files.length };
    files.forEach((value, index) => Object.defineProperty(list, index, { get() { reads++; return value; } }));
    const boundaries = [];
    const pending = copyPcpUiFiles(list, { now: () => 0, batchSize: 4, yieldTask: async () => { boundaries.push(reads); } });
    expect(reads).toBe(0); expect(boundaries).toEqual([0]);
    expect(await pending).toEqual(files);
    expect(boundaries).toEqual([0, 4, 8]);
  });

  it('yields for elapsed CPU time even before reaching the item limit', async () => {
    let clock = 0, reads = 0;
    const boundaries = [];
    const list = { length: 10 };
    for (let index = 0; index < 10; index++) Object.defineProperty(list, index, { get() { reads++; clock += 3; return index; } });
    expect(await copyPcpUiFiles(list, { now: () => clock, budgetMs: 8, batchSize: 250,
      yieldTask: async () => { boundaries.push({ reads, clock }); } })).toEqual([0,1,2,3,4,5,6,7,8,9]);
    expect(boundaries.map(item => item.reads)).toEqual([0, 3, 6, 9]);
    expect(boundaries.slice(1).every((item, index) => item.clock - boundaries[index].clock <= 11)).toBe(true);
  });

  it('preserves path/size/mtime deduplication, order, and the last existing value for duplicate current identities', async () => {
    const original = file('part.bmp'), sameIdentity = file('part.bmp');
    const otherFolder = file('part.bmp', { webkitRelativePath: 'other/part.bmp' });
    const newer = file('part.bmp', { lastModified: 2 });
    const current = [original, sameIdentity], incoming = [original, otherFolder, newer];
    expect(await mergePcpUiImages(current, incoming, immediate)).toEqual(mergePcpImageFiles(current, incoming));
    expect((await mergePcpUiImages(current, incoming, immediate))[0]).toBe(sameIdentity);
  });

  it('matches the established model for paths, normalized references, conflicts, rejected files, missing references, and saved images', async () => {
    const same = file('"C:\\plots\\a.BMP"');
    const files = [same, same, file('b.png'), file('B.PNG', { webkitRelativePath: 'other/B.PNG' }),
      file('none.jpg'), file('bad.pdf'), file('empty.bmp', { size: 0 }), file('large.bmp', { size: MAX_IMAGE_BYTES + 1 })];
    const rows = [{ imageFileName: 'a.bmp' }, { raw_cells: Array.from({ length: 24 }, (_, n) => n === 23 ? 'a.bmp' : '') },
      { normalized_payload: { imageFileName: 'b.png' } }, { normalized_payload: { raw_cells: Array.from({ length: 24 }, (_, n) => n === 23 ? 'saved.webp' : '') } },
      { imageFileName: 'missing.bmp' }, {}];
    const saved = [{ file_key: 'SAVED.WEBP' }];
    expect(await matchPcpImagesCooperatively(rows, files, saved, { ...immediate, batchSize: 2 })).toEqual(matchPcpImages(rows, files, saved));
    files.forEach(item => { expect(item.arrayBuffer).not.toHaveBeenCalled(); expect(item.slice).not.toHaveBeenCalled(); });
  });

  it('preserves the 512 MB and 10,000 filename limits including rejections after the limit', async () => {
    const byteLimited = Array.from({ length: 53 }, (_, n) => file(`big-${n}.bmp`, { size: MAX_IMAGE_BYTES }));
    expect(await matchPcpImagesCooperatively([], byteLimited, [], immediate)).toEqual(matchPcpImages([], byteLimited));
    const nameLimited = Array.from({ length: 10001 }, (_, n) => file(`${n}.bmp`, { size: 1 }));
    nameLimited.push(nameLimited[0]);
    const actual = await matchPcpImagesCooperatively([], nameLimited, [], immediate);
    expect(actual).toEqual(matchPcpImages([], nameLimited));
    expect(actual.rejected).toHaveLength(2);
  });

  it('retains all distinct duplicate-basename files as conflicts and deduplicates repeated object references', async () => {
    const files = Array.from({ length: 10000 }, (_, n) => file('same.bmp', { webkitRelativePath: `${n}/same.bmp` }));
    files.push(files[0]);
    const actual = await matchPcpImagesCooperatively([{ imageFileName: 'same.bmp' }], files, [], immediate);
    expect(actual).toEqual(matchPcpImages([{ imageFileName: 'same.bmp' }], files));
    expect(actual.conflicts[0].files).toHaveLength(10000);
  });

  it('reuses complete immutable indexes when only saved images change and refreshes a replacement row snapshot', async () => {
    let rowReads = 0, fileReads = 0;
    const rows = [{ get imageFileName() { rowReads++; return 'one.bmp'; } }, { get imageFileName() { rowReads++; return 'two.bmp'; } }];
    const files = [file('one.bmp')];
    Object.defineProperty(files[0], 'name', { get() { fileReads++; return 'one.bmp'; } });
    const first = await matchPcpImagesCooperatively(rows, files, [], immediate);
    expect(first.missing).toEqual(['TWO.BMP']);
    const readsAfterFirst = { rowReads, fileReads };
    const second = await matchPcpImagesCooperatively(rows, files, [{ file_key: 'TWO.BMP' }], immediate);
    expect(second.missing).toEqual([]); expect(second.linkedPieces).toBe(2);
    expect({ rowReads, fileReads }).toEqual(readsAfterFirst);
    const third = await matchPcpImagesCooperatively([...rows, { imageFileName: 'three.bmp' }], files, [], immediate);
    expect(third.missing).toEqual(['TWO.BMP', 'THREE.BMP']); expect(rowReads).toBe(readsAfterFirst.rowReads + 2); expect(fileReads).toBe(readsAfterFirst.fileReads);
  });

  it('does not publish or cache an incomplete reference index after cancellation', async () => {
    const controller = new AbortController(); let reads = 0;
    const rows = Array.from({ length: 20 }, () => ({ get imageFileName() { reads++; return 'one.bmp'; } }));
    const files = [file('one.bmp')];
    await expect(matchPcpImagesCooperatively(rows, files, [], { signal: controller.signal, batchSize: 4, now: () => 0,
      yieldTask: async () => { if (reads > 0) controller.abort(); } })).rejects.toMatchObject({ name: 'AbortError' });
    expect(reads).toBe(4);
    const actual = await matchPcpImagesCooperatively(rows, files, [], immediate);
    expect(actual.linkedPieces).toBe(20); expect(reads).toBe(24);
  });

  it('does not cache an incomplete file selection after cancellation', async () => {
    const controller = new AbortController(); let reads = 0;
    const files = Array.from({ length: 20 }, (_, n) => ({ ...file(`${n}.bmp`), get name() { reads++; return `${n}.bmp`; } }));
    await expect(matchPcpImagesCooperatively([], files, [], { signal: controller.signal, batchSize: 4, now: () => 0,
      yieldTask: async () => { if (reads > 0) controller.abort(); } })).rejects.toMatchObject({ name: 'AbortError' });
    const actual = await matchPcpImagesCooperatively([], files, [], immediate);
    expect(actual.unmatched).toHaveLength(20); expect(reads).toBe(24);
  });

  it('throttles progress notifications while retaining first, phase-change, and final values', async () => {
    let clock = 0;
    const reports = [];
    const list = { length: 1000 };
    for (let index = 0; index < 1000; index++) Object.defineProperty(list, index, { get() { clock++; return index; } });
    await copyPcpUiFiles(list, { batchSize: 10, budgetMs: 1000, now: () => clock,
      yieldTask: () => Promise.resolve(), onProgress: value => reports.push(value) });
    expect(reports[0]).toEqual({ phase: 'indexing', completed: 0, total: 1000 });
    expect(reports.at(-1)).toEqual({ phase: 'indexing', completed: 1000, total: 1000 });
    expect(reports).toHaveLength(11);
  });

  it('honors cancellation before any metadata, scheduling, or progress callback is started', async () => {
    const controller = new AbortController(); controller.abort();
    const yieldTask = vi.fn(), onProgress = vi.fn();
    await expect(copyPcpUiFiles({ length: 2, get 0() { throw new Error('Metadata must not be read'); } },
      { signal: controller.signal, yieldTask, onProgress })).rejects.toMatchObject({ name: 'AbortError' });
    expect(yieldTask).not.toHaveBeenCalled(); expect(onProgress).not.toHaveBeenCalled();
  });
});
