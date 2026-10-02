import {afterEach,describe,expect,it,vi} from 'vitest';
const mock=vi.hoisted(()=>({download:vi.fn()}));
vi.mock('@/lib/reportBranding',async importOriginal=>({...await importOriginal(),downloadBlob:mock.download}));
import {sectorRuntime} from './sectorWorkspaceRuntime.mjs';
import {beginWorkspaceExport} from './workspaceExportGuard';
import {createReportDefinition} from './reports/reportDefinition';
import {exportReportExcel} from './reports/reportExcelRenderer';
import {exportReportPdf} from './reports/reportPdfRenderer';
const lsm={id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',active:true,cells:[]};
const cs={id:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',active:true,cells:[]};
const report=createReportDefinition({id:'synthetic',title:'Teste sintético',generatedAt:'2026-10-01T00:00:00Z',period:{from:'2026-10-01',to:'2026-10-01'},tables:[{id:'data',primary:true,columns:[{key:'value',label:'Valor',type:'number'}],rows:[{value:1}]}]});
const start=()=>{sectorRuntime.enable();sectorRuntime.activate(lsm);};
afterEach(()=>{sectorRuntime.reset();mock.download.mockClear();});
describe('exportação vinculada ao setor de origem',()=>{
 it('descarta XLSX real gerado durante troca de setor antes do download',async()=>{start();const pending=exportReportExcel(report,{logoDataUrl:null,includeCharts:false});sectorRuntime.activate(cs);await expect(pending).rejects.toMatchObject({code:'SECTOR_CONTEXT_CHANGED'});expect(mock.download).not.toHaveBeenCalled();});
 it('mantém XLSX real e download no mesmo setor',async()=>{start();const result=await exportReportExcel(report,{logoDataUrl:null,includeCharts:false});expect(result.byteLength).toBeGreaterThan(100);expect(mock.download).toHaveBeenCalledTimes(1);});
 it('descarta PDF real após logout antes de devolver o arquivo',async()=>{start();const pending=exportReportPdf(report,{logoDataUrl:null,includeCharts:false,download:false});sectorRuntime.reset();await expect(pending).rejects.toMatchObject({code:'SECTOR_CONTEXT_CHANGED'});expect(mock.download).not.toHaveBeenCalled();});
 it('revogação e congelamento impedem conclusão; ambiente sem workspace mantém compatibilidade',()=>{start();const check=beginWorkspaceExport();sectorRuntime.lock();expect(check).toThrow();sectorRuntime.reset();expect(beginWorkspaceExport()).not.toThrow();});
});
