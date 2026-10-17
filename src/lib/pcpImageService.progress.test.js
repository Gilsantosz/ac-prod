import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { savePcpImages } from './pcpImageService';
import { sectorRuntime } from './sectorWorkspaceRuntime.mjs';

const mocks = vi.hoisted(() => ({ list: vi.fn(), insert: vi.fn(), upload: vi.fn(), remove: vi.fn(), inspect: vi.fn(), diagram: vi.fn(), auth: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  from: () => ({
    select: () => ({ eq: () => ({ order: () => ({ range: mocks.list }) }) }),
    insert: value => ({ select: () => ({ single: () => mocks.insert(value) }) }),
  }),
  storage: { from: () => ({ upload: mocks.upload, remove: mocks.remove }) },
  auth: { getUser: mocks.auth }, rpc: mocks.rpc,
} }));
vi.mock('./pcpImageMatching.mjs', async original => ({ ...await original(), inspectImage: mocks.inspect }));
vi.mock('./pcpDiagram.mjs', () => ({ inspectDiagram: mocks.diagram }));
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function inputs(count = 2) {
  const files = Array.from({ length: count }, (_, i) => ({ name: `${i + 1}.png`, size: 20 }));
  return { files, rows: files.map(file => ({ imageFileName: file.name })) };
}
beforeEach(() => {
  sectorRuntime.reset();
  mocks.list.mockReset().mockResolvedValue({ data: [], error: null });
  mocks.insert.mockReset().mockImplementation(async value => ({ data: { ...value, id: value.file_key }, error: null }));
  mocks.upload.mockReset().mockResolvedValue({ error: null });
  mocks.remove.mockReset().mockResolvedValue({ error: null });
  mocks.inspect.mockReset().mockResolvedValue({ contentType: 'image/png', sha256: 'valid-sha' });
  mocks.diagram.mockReset().mockResolvedValue({ status: 'pending' });
  mocks.auth.mockReset().mockResolvedValue({ data: { user: { id: 'actor' } }, error: null });
});
afterEach(() => expect(sectorRuntime.snapshot().writes).toBe(0));

it('reports the matched total immediately, then real phases and confirmed counts through completion', async () => {
  const initialRead = deferred();
  mocks.list.mockReturnValue(initialRead.promise);
  const { files, rows } = inputs();
  const onProgress = vi.fn();
  const pending = savePcpImages('batch', rows, files, onProgress);
  expect(onProgress).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ phase: 'preparing', completed: 0, total: 2, saved: 0, failed: 0 }));
  expect(sectorRuntime.snapshot().writes).toBe(1);
  initialRead.resolve({ data: [], error: null });
  const result = await pending;
  expect(result).toMatchObject({ saved: 2, unchanged: 0, failures: [] });
  const events = onProgress.mock.calls.map(([event]) => event);
  expect(events.map(event => event.phase)).toEqual(expect.arrayContaining(['checking', 'uploading', 'linking', 'analyzing', 'processing', 'completed']));
  expect(events.at(-1)).toMatchObject({ phase: 'completed', completed: 2, total: 2, saved: 2, failed: 0 });
  expect(events.filter(event => event.phase === 'processing').map(event => event.completed)).toEqual([1, 2]);
});

it('counts existing images without uploading them again', async () => {
  const { files, rows } = inputs();
  mocks.list.mockResolvedValue({ data: [{ id: 'existing', file_key: '1.PNG', sha256: 'valid-sha', diagram_analysis: { status: 'reviewed' } }], error: null });
  const onProgress = vi.fn();
  const result = await savePcpImages('batch', rows, files, onProgress);
  expect(result).toMatchObject({ saved: 1, unchanged: 1, failures: [] });
  expect(mocks.upload).toHaveBeenCalledOnce();
  expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ completed: 2, total: 2, saved: 1, unchanged: 1, phase: 'completed' }));
});

it('reports partial failure, cleans unassociated upload, and waits for all workers despite cleanup rejection', async () => {
  const heldUpload = deferred(), cleanupStarted = deferred();
  const { files, rows } = inputs(3);
  mocks.upload.mockImplementation((_path, file) => file.name === '3.png' ? heldUpload.promise : Promise.resolve({ error: null }));
  mocks.insert.mockImplementation(async value => value.file_key === '2.PNG'
    ? { data: null, error: new Error('associação recusada') } : { data: { ...value, id: value.file_key }, error: null });
  mocks.remove.mockImplementation(async () => { cleanupStarted.resolve(); throw new Error('limpeza indisponível'); });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const onProgress = vi.fn(), settled = vi.fn();
  const pending = savePcpImages('batch', rows, files, onProgress).then(value => { settled(); return value; });
  await cleanupStarted.promise;
  await Promise.resolve();
  expect(settled).not.toHaveBeenCalled();
  expect(sectorRuntime.snapshot().writes).toBe(1);
  expect(mocks.remove).toHaveBeenCalledOnce();
  heldUpload.resolve({ error: null });
  const result = await pending;
  expect(result).toMatchObject({ saved: 2, unchanged: 0, failures: [{ name: '2.png', message: 'associação recusada' }] });
  expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'partial', completed: 3, total: 3, saved: 2, failed: 1 }));
});

it.each([['Error', new Error('view unmounted')], ['null', null], ['undefined', undefined]])('treats a callback throwing %s as observational and still saves every image', async (_label, thrown) => {
  const { files, rows } = inputs();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const result = await savePcpImages('batch', rows, files, () => { throw thrown; });
  expect(result).toMatchObject({ saved: 2, failures: [] });
  expect(mocks.upload).toHaveBeenCalledTimes(2);
  expect(mocks.remove).not.toHaveBeenCalled();
});

it('reports zero eligible images, conflicts and rejected files without inflating the total', async () => {
  const files = [{ name: '1.png', size: 20 }, { name: '1.png', size: 20 }, { name: '2.png', size: 20 }, { name: 'notes.txt', size: 20 }];
  const onProgress = vi.fn();
  const result = await savePcpImages('batch', [{ imageFileName: '1.png' }], files, onProgress);
  expect(result).toMatchObject({ saved: 0, unchanged: 0, failures: [], conflicts: 1, unmatched: 1, rejected: 1 });
  expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'partial', completed: 0, total: 0, selected: 4, conflicts: 1, unmatched: 1, rejected: 1 }));
  expect(mocks.upload).not.toHaveBeenCalled();
});

it('releases the write lease when the initial lookup or authentication fails', async () => {
  const { files, rows } = inputs();
  mocks.list.mockResolvedValueOnce({ data: null, error: new Error('consulta indisponível') });
  await expect(savePcpImages('batch', rows, files)).rejects.toThrow('consulta indisponível');
  expect(sectorRuntime.snapshot().writes).toBe(0);
  mocks.auth.mockResolvedValue({ data: { user: null }, error: null });
  await expect(savePcpImages('batch', rows, files)).rejects.toThrow('Entre novamente');
  expect(mocks.upload).not.toHaveBeenCalled();
});

it('reports no_matches instead of completed when no selected image belongs to the CSV', async () => {
  const onProgress = vi.fn();
  const result = await savePcpImages('batch', [{ imageFileName: 'A.png' }], [{ name: 'B.png', size: 20 }], onProgress);
  expect(result).toMatchObject({ saved: 0, unchanged: 0, failures: [], unmatched: 1 });
  expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'no_matches', total: 0, completed: 0, unmatched: 1 }));
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
});
