import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPieceConstruction } from './pieceConstructionService';

const mock = vi.hoisted(() => ({ context: null, rpc: vi.fn(), sources: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mock.rpc } }));
vi.mock('./orderConsultationService', () => ({ loadPieceLabelSources: mock.sources }));
vi.mock('./sectorWorkspaceRuntime.mjs', () => ({
  getWorkspaceContext: () => mock.context,
  workspaceError: () => new Error('O setor mudou.'),
}));
const sector = { id: 'sector-1', generation: 2, accountId: 'account-1' };
const piece = { id: 'piece-1', piece_name: 'PAINEL GALLARDO ZERO', pcp_import_batch_id: 'batch-1', order_number: '147459', traceability_code: '12345678' };
const row = (n=1) => {
  const c=Array(33).fill('');
  Object.assign(c,{1:'Cozinha',4:'1',5:'826',6:'451.5',7:n===1?'6':'15',11:'GALLARDO',13:'GALZ01.'+n,28:'147459',31:'4667'});
  return {batch_id:'batch-1',row_number:n,barcode_normalized:n===1?'12345678':'87654321',raw_cells:c};
};
const respond = (data=[row(1),row(2)],error=null,callback) => mock.rpc.mockReturnValue({abortSignal:vi.fn(async () => { callback?.(); return {data,error}; })});
beforeEach(() => { mock.context={...sector}; mock.sources.mockResolvedValue([row()]); respond(); });
describe('consulta protegida de componentes', () => {
  it('usa a rastreabilidade exata como origem e limita por pedido e agrupamento', async () => {
    const signal=new AbortController().signal;
    const result=await loadPieceConstruction(piece,sector,signal);
    expect(mock.sources).toHaveBeenCalledWith([piece],sector.id,signal);
    expect(mock.rpc).toHaveBeenCalledWith('get_piece_construction_rows_v1',{p_batch_id:'batch-1',p_order:'147459',p_family:'gallardo',p_group:'4667'});
    expect(result.groups[0].complete).toBe(true);
  });
  it('descarta resposta após troca de setor ou conta', async () => {
    respond(undefined,null,()=>{ mock.context={...sector,accountId:'other-account'}; });
    await expect(loadPieceConstruction(piece,sector)).rejects.toThrow('O setor mudou');
  });
  it('descarta a origem se o setor mudou durante sua consulta', async () => {
    mock.sources.mockImplementation(async()=>{mock.context={...sector,generation:3};return [row()];});
    await expect(loadPieceConstruction(piece,sector)).rejects.toThrow('O setor mudou');
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('aborta antes de qualquer leitura', async () => {
    const controller=new AbortController(); controller.abort();
    await expect(loadPieceConstruction(piece,sector,controller.signal)).rejects.toMatchObject({name:'AbortError'});
    expect(mock.sources).not.toHaveBeenCalled();
  });
  it('rejeita lote/pedido divergente e resposta truncada', async () => {
    respond([{...row(),batch_id:'other-batch'}]); await expect(loadPieceConstruction(piece,sector)).rejects.toThrow('origem não confirmou');
    const wrong=row();wrong.raw_cells[28]='147458';respond([wrong]); await expect(loadPieceConstruction(piece,sector)).rejects.toThrow('origem não confirmou');
    respond(Array.from({length:301},(_,n)=>row(n)));await expect(loadPieceConstruction(piece,sector)).rejects.toThrow('origem não confirmou');
  });
  it('não resolve rastreabilidade duplicada nem expõe erro interno de permissão', async () => {
    mock.sources.mockResolvedValue([row(),row()]); await expect(loadPieceConstruction(piece,sector)).rejects.toThrow('ambígua');
    mock.sources.mockResolvedValue([row()]); respond(null,{code:'42501',message:'sensitive details'});
    await expect(loadPieceConstruction(piece,sector)).rejects.toThrow('Composição indisponível para este acesso.');
  });
});
