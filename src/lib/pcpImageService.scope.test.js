import { beforeEach, expect, it, vi } from 'vitest';
import { savePcpImages } from './pcpImageService';
const mocks = vi.hoisted(() => ({ current: null, inspect: vi.fn(), diagram: vi.fn(), rpc: vi.fn(), upload: vi.fn(), insert: vi.fn(), own: vi.fn(), remove: vi.fn(), finish: vi.fn() }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ sectorRuntime: { snapshot: () => mocks.current, beginLocalWrite: () => ({ finish: mocks.finish }) } }));
vi.mock('./pcpImageMatching.mjs', () => ({ inspectImage: mocks.inspect, matchPcpImages: (_, files) => ({ matched: files.map(file => ({ file, key: file.name, rows: [] })), conflicts: [], unmatched: [] }) }));
vi.mock('./pcpDiagramClient', () => ({ inspectPcpDiagram: mocks.diagram }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
  from: () => ({ filters: {}, select() { return this; }, eq(column, value) { this.filters[column] = value; return this; }, order() { return this; }, range: async () => ({ data: [] }), async limit() { return { data: mocks.own(this.filters) }; },
    insert: rows => ({ select: () => mocks.insert(rows) }) }),
  rpc: mocks.rpc,
  storage: { from: () => ({ upload: mocks.upload, remove: mocks.remove }) },
} }));
// Cada chamada de insert é uma requisição com uma ou mais imagens.
const insertedRows = () => mocks.insert.mock.calls.flatMap(([rows]) => rows);
const files = [{ name: 'A.BMP', size: 10 }, { name: 'B.BMP', size: 10 }, { name: 'C.BMP', size: 10 }];
beforeEach(() => {
  mocks.current = { enabled: true, context: { id: 'sector', generation: 1, accountId: 'actor' } };
  mocks.inspect.mockReset().mockResolvedValue({ sha256: '123', contentType: 'image/bmp' });
  mocks.upload.mockReset().mockResolvedValue({ error: null });
  mocks.insert.mockReset().mockImplementation(async rows => ({ data: rows.map(row => ({ id: row.file_key, file_key: row.file_key, diagram_analysis: { status: 'pending' } })) })); mocks.own.mockReset().mockReturnValue([]);
  mocks.diagram.mockReset().mockResolvedValue({ status: 'pending' }); mocks.rpc.mockReset().mockResolvedValue({data: {},error: null});
  mocks.remove.mockReset().mockResolvedValue({error:null}); mocks.finish.mockReset();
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
  expect(mocks.upload).toHaveBeenCalledTimes(3); expect(insertedRows()).toHaveLength(3); expect(mocks.insert).toHaveBeenCalledOnce(); expect(progress).toHaveBeenCalledTimes(6); expect(mocks.finish).toHaveBeenCalledOnce();
  expect(progress).toHaveBeenLastCalledWith({phase:'analysis',uploaded:3,analyzed:3,completed:3,total:3});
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
it('continua enviando durante B1 lento e limita todo o pipeline a oito imagens em trânsito',async()=>{
  const pending=[];mocks.diagram.mockImplementation(()=>new Promise(resolve=>pending.push(resolve)));
  const selection=Array.from({length:20},(_,i)=>({name:`pipelined-${i}.bmp`,size:10}));
  const progress=vi.fn(),running=savePcpImages('batch',[],selection,progress);
  await vi.waitFor(()=>expect(mocks.upload).toHaveBeenCalledTimes(8));
  expect(pending).toHaveLength(4);expect(mocks.inspect).toHaveBeenCalledTimes(8);
  await vi.waitFor(()=>expect(progress).toHaveBeenLastCalledWith({phase:'upload',uploaded:8,analyzed:0,completed:0,total:20}));
  for(let completed=0;completed<20;){
    await vi.waitFor(()=>expect(pending.length).toBeGreaterThan(0));
    const group=pending.splice(0);completed+=group.length;group.forEach(resolve=>resolve({status:'pending'}));
  }
  expect((await running).saved).toBe(20);expect(progress).toHaveBeenCalledTimes(40);expect(mocks.finish).toHaveBeenCalledOnce();
});
it('compartilha no máximo quatro operações de rede entre upload, metadados e RPC de bordos',async()=>{
  vi.useFakeTimers();
  let active=0,peak=0;
  const response=(value,ms)=>new Promise(resolve=>{active++;peak=Math.max(peak,active);setTimeout(()=>{active--;resolve(value);},ms);});
  mocks.upload.mockImplementation(()=>response({error:null},5));
  mocks.insert.mockImplementation(value=>response({data:value.map(row=>({id:row.file_key,file_key:row.file_key}))},3));
  mocks.diagram.mockResolvedValue({status:'detected',sides:['top'],horizontal_axis:0});
  mocks.rpc.mockImplementation(()=>response({error:null,data:{}},20));
  try {
    const running=savePcpImages('batch',[],Array.from({length:24},(_,i)=>({name:`network-${i}.bmp`,size:10})));
    await vi.runAllTimersAsync();const result=await running;
    expect(result.saved).toBe(24);expect(mocks.rpc).toHaveBeenCalledTimes(24);expect(peak).toBe(4);expect(active).toBe(0);
  } finally {vi.useRealTimers();}
});
it('pausa durante B1 preserva os inserts confirmados e drena sem iniciar novas imagens ou RPCs',async()=>{
  let paused=false;const pending=[];mocks.diagram.mockImplementation(()=>new Promise(resolve=>pending.push(resolve)));
  const running=savePcpImages('batch',[],Array.from({length:20},(_,i)=>({name:`pause-${i}.bmp`,size:10})),()=>{},
    {assertCurrent(){if(paused)throw Object.assign(new Error('pause'),{code:'PCP_IMPORT_PAUSED'});}});
  const failed=expect(running).rejects.toMatchObject({code:'PCP_IMPORT_PAUSED'});
  await vi.waitFor(()=>expect(mocks.diagram).toHaveBeenCalledTimes(4));await vi.waitFor(()=>expect(insertedRows()).toHaveLength(8));paused=true;
  pending.splice(0).forEach(resolve=>resolve({status:'detected',sides:['top'],horizontal_axis:0}));await failed;
  expect(insertedRows()).toHaveLength(8);expect(mocks.rpc).not.toHaveBeenCalled();expect(mocks.remove).not.toHaveBeenCalled();expect(mocks.finish).toHaveBeenCalledOnce();
});
it('falha de metadados limpa somente o upload ainda sem associação e continua os demais',async()=>{
  mocks.insert.mockImplementation(async rows=>rows.some(row=>row.file_key==='B.BMP')?{error:new Error('insert')}:{data:rows.map(row=>({id:row.file_key,file_key:row.file_key}))});
  const result=await savePcpImages('batch',[],files);
  expect(result.saved).toBe(2);expect(result.failures).toEqual([{name:'B.BMP',message:'insert'}]);
  expect(mocks.remove).toHaveBeenCalledOnce();expect(mocks.remove.mock.calls[0][0]).toHaveLength(1);
  expect(mocks.diagram).toHaveBeenCalledTimes(2);
});
it('aguarda RPC de bordos em voo ao mudar de conta e não inicia novas escritas',async()=>{
  let finishRpc;mocks.diagram.mockResolvedValue({status:'detected',sides:['top'],horizontal_axis:0});
  mocks.rpc.mockImplementation(()=>new Promise(resolve=>{finishRpc=resolve;}));
  const running=savePcpImages('batch',[],[files[0]]),failed=expect(running).rejects.toMatchObject({code:'SECTOR_CONTEXT_CHANGED'});
  await vi.waitFor(()=>expect(mocks.rpc).toHaveBeenCalledOnce());
  mocks.current={enabled:false,context:null};expect(mocks.finish).not.toHaveBeenCalled();
  finishRpc({data:{},error:null});await failed;expect(mocks.finish).toHaveBeenCalledTimes(2);expect(mocks.remove).not.toHaveBeenCalled();
});
it('lote gravado com resposta perdida não apaga as imagens já registradas',async()=>{
  let saved=[];
  mocks.insert.mockImplementation(async rows=>{
    if(!saved.length){saved=rows;return {error:new Error('Failed to fetch')};}
    return {error:Object.assign(new Error('duplicate key'),{code:'23505'})};
  });
  mocks.own.mockImplementation(({storage_path})=>saved.filter(row=>row.storage_path===storage_path).map(row=>({id:row.file_key,...row})));
  const result=await savePcpImages('batch',[],files);
  expect(result).toMatchObject({saved:3,failures:[]});expect(mocks.remove).not.toHaveBeenCalled();
});
it('nome já registrado por outro envio continua sendo erro e limpa só o próprio arquivo',async()=>{
  mocks.insert.mockResolvedValue({error:Object.assign(new Error('duplicate key'),{code:'23505'})});
  const result=await savePcpImages('batch',[],[files[0]]);
  expect(result.saved).toBe(0);expect(result.failures).toEqual([{name:'A.BMP',message:'duplicate key'}]);expect(mocks.remove).toHaveBeenCalledOnce();
});
