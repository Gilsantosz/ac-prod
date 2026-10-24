import { beforeEach, expect, it, vi } from 'vitest';
import { savePcpImages } from './pcpImageService';
const mocks = vi.hoisted(() => ({ current: null, inspect: vi.fn(), upload: vi.fn(), insert: vi.fn(), remove: vi.fn(), finish: vi.fn() }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ sectorRuntime: { snapshot: () => mocks.current, beginLocalWrite: () => ({ finish: mocks.finish }) } }));
vi.mock('./pcpImageMatching.mjs', () => ({ inspectImage: mocks.inspect, matchPcpImages: (_, files) => ({ matched: files.map(file => ({ file, key: file.name, rows: [] })), conflicts: [], unmatched: [] }) }));
vi.mock('./pcpDiagramClient', () => ({ inspectPcpDiagram: async () => ({ status: 'pending' }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
  from: () => ({ select() { return this; }, eq() { return this; }, order() { return this; }, range: async () => ({ data: [] }),
    insert: value => { mocks.insert(value); return { select: () => ({ single: async () => ({ data: { id: value.file_key, diagram_analysis: { status: 'pending' } } }) }) }; } }),
  storage: { from: () => ({ upload: mocks.upload, remove: mocks.remove }) },
} }));
const files = [{ name: 'A.BMP', size: 10 }, { name: 'B.BMP', size: 10 }, { name: 'C.BMP', size: 10 }];
beforeEach(() => {
  mocks.current = { enabled: true, context: { id: 'sector', generation: 1, accountId: 'actor' } };
  mocks.inspect.mockReset().mockResolvedValue({ sha256: '123', contentType: 'image/bmp' });
  mocks.upload.mockReset().mockResolvedValue({ error: null }); mocks.insert.mockReset(); mocks.remove.mockReset(); mocks.finish.mockReset();
});
it('logout durante inspeção bloqueia uploads e inserts com a nova identidade', async () => {
  const pending = []; mocks.inspect.mockImplementation(() => new Promise(resolve => pending.push(resolve)));
  const promise = savePcpImages('batch', [], files); const failed = expect(promise).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
  await vi.waitFor(() => expect(pending).toHaveLength(3));
  mocks.current = { enabled: false, context: null };
  pending.forEach(resolve => resolve({ sha256: '123', contentType: 'image/bmp' })); await failed;
  expect(mocks.upload).not.toHaveBeenCalled(); expect(mocks.insert).not.toHaveBeenCalled(); expect(mocks.remove).not.toHaveBeenCalled(); expect(mocks.finish).toHaveBeenCalledOnce();
});
it('espera uploads já iniciados encerrarem antes de liberar a guarda e não os associa à conta nova', async () => {
  const pending = []; mocks.upload.mockImplementation(() => new Promise(resolve => pending.push(resolve)));
  const promise = savePcpImages('batch', [], files); const failed = expect(promise).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
  await vi.waitFor(() => expect(pending).toHaveLength(3));
  mocks.current = { enabled: true, context: { id: 'other', generation: 2, accountId: 'other' } };
  pending[0]({ error: null }); await Promise.resolve(); expect(mocks.finish).not.toHaveBeenCalled();
  pending[1]({ error: null }); pending[2]({ error: null }); await failed;
  expect(mocks.insert).not.toHaveBeenCalled(); expect(mocks.remove).not.toHaveBeenCalled(); expect(mocks.finish).toHaveBeenCalledOnce();
});
it('imagens confirmadas mantêm fluxo normal e progresso após cada imagem', async () => {
  const progress = vi.fn(); const result = await savePcpImages('batch', [], files, progress);
  expect(result).toMatchObject({ saved: 3, unchanged: 0, failures: [] });
  expect(mocks.upload).toHaveBeenCalledTimes(3); expect(mocks.insert).toHaveBeenCalledTimes(3); expect(progress).toHaveBeenCalledTimes(3); expect(mocks.finish).toHaveBeenCalledOnce();
});
it('sobrepõe a latência dos arquivos com no máximo quatro uploads simultâneos', async () => {
  const pending=[];let active=0,peak=0;
  mocks.upload.mockImplementation(()=>new Promise(resolve=>{active++;peak=Math.max(peak,active);pending.push(()=>{active--;resolve({error:null});});}));
  const selection=Array.from({length:6},(_,i)=>({name:`bounded-${i}.bmp`,size:10}));
  const running=savePcpImages('batch',[],selection);
  await vi.waitFor(()=>expect(pending).toHaveLength(4));expect(peak).toBe(4);
  pending.slice(0,4).forEach(finish=>finish());
  await vi.waitFor(()=>expect(pending).toHaveLength(6));pending.slice(4).forEach(finish=>finish());
  expect((await running).saved).toBe(6);expect(peak).toBe(4);expect(mocks.finish).toHaveBeenCalledOnce();
});
