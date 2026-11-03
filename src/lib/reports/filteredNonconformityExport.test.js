import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareFilteredNcExport, downloadFilteredNcExport } from './filteredNonconformityExport';

const mocks = vi.hoisted(()=>({ read:vi.fn(), download:vi.fn(), createPdf:vi.fn() }));
vi.mock('@/lib/qualityService',()=>({
  getNonconformities:mocks.read,
  NC_STATUS_LABELS:{ open:{label:'Aberta'} }, NC_DISPOSITION_LABELS:{ scrap:{label:'Refugo'} },
}));
vi.mock('@/lib/reportBranding',()=>({ downloadBlob:mocks.download }));
vi.mock('./reportPdfRenderer',()=>({ createReportPdfBuffer:mocks.createPdf }));
const row = id => ({ id, nc_code:'NC-'+id, quantity:1, defect_name:'Lasca', severity:'high', status:'open', disposition:'scrap', updated_at:'2026-10-31T12:00:00Z' });
const input = overrides => ({
  filters:{status:'open',search:'Lasca',severity:'high',cellName:'Corte',disposition:'scrap',dateFrom:'2026-10-01',dateTo:'2026-10-31'},
  period:{from:'2026-10-01',to:'2026-10-31'}, generatedBy:'Ana', expectedCount:3, visibleRows:[row('b')], visibleOffset:1,assertCurrent:()=>{},...overrides,
});
beforeEach(()=>{mocks.read.mockReset();mocks.createPdf.mockReset();mocks.download.mockReset();});
describe('exportação do recorte de NCs',()=>{
  it('reaplica o mesmo recorte em todas as páginas e confere o total, os IDs e a revisão da página visível',async()=>{
    mocks.read.mockResolvedValueOnce({count:3,nonconformities:[row('a'),row('b')]}).mockResolvedValueOnce({count:3,nonconformities:[row('c')]});
    const args=input(), { report }=await prepareFilteredNcExport(args,'xlsx');
    expect(mocks.read.mock.calls.map(([params])=>params)).toEqual([{...args.filters,limit:3,offset:0,includeActions:false},{...args.filters,limit:1,offset:2,includeActions:false}]);
    expect(report.filters).toEqual({Busca:'Lasca',Situação:'Aberta',Disposição:'Refugo',Severidade:'Alta',Posto:'Corte'});
    expect(report.tables[0].rows.map(item=>item.code)).toEqual(['NC-a','NC-b','NC-c']);
    expect(report.tables).toHaveLength(1);
    expect(report.summary[0].value).toBe(3);
  });
  it.each([
    ['contagem alterada',{count:4,nonconformities:[row('a')]}],
    ['página incompleta',{count:3,nonconformities:[]}],
    ['IDs repetidos',{count:3,nonconformities:[row('a'),row('a'),row('c')]}],
    ['linha exibida mudou',{count:3,nonconformities:[row('a'),row('x'),row('c')]}],
    ['versão visível mudou',{count:3,nonconformities:[row('a'),{...row('b'),updated_at:'2026-11-01T12:00:00Z'},row('c')]}],
  ])('recusa %s sem baixar dados incompletos',async(_reason,batch)=>{
    mocks.read.mockResolvedValue(batch);
    await expect(prepareFilteredNcExport(input(),'csv')).rejects.toThrow('lista de NCs mudou');
    expect(mocks.download).not.toHaveBeenCalled();
  });
  it('recusa excessos do formato antes de consultar a base',async()=>{
    await expect(prepareFilteredNcExport(input({expectedCount:5001}),'pdf')).rejects.toThrow('5.000');
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it('interrompe a paginação quando o contexto autorizado muda',async()=>{
    let active=true;
    const assertCurrent=()=>{ if(!active)throw new Error('acesso alterado'); };
    mocks.read.mockImplementation(async()=>{active=false;return {count:3,nonconformities:[row('a')]};});
    await expect(prepareFilteredNcExport(input({assertCurrent}),'csv')).rejects.toThrow('acesso alterado');
    expect(mocks.read).toHaveBeenCalledTimes(1);expect(mocks.download).not.toHaveBeenCalled();
  });
  it('confere novamente setor/permissão antes do download mesmo depois da renderização do PDF',async()=>{
    let active=true;
    mocks.createPdf.mockImplementation(async()=>{active=false;return new ArrayBuffer(2);});
    await expect(downloadFilteredNcExport({report:{},assertCurrent:()=>{ if(!active)throw new Error('setor ou permissão alterados'); }},'pdf')).rejects.toThrow('setor ou permissão alterados');
    expect(mocks.download).not.toHaveBeenCalled();
  });
});
