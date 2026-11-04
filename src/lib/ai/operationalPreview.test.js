import { beforeEach, expect, it, vi } from 'vitest';
import { readOperationalPreview } from './operationalPreview';

const readContext = vi.hoisted(() => vi.fn());
const workspace = vi.hoisted(() => ({id:'setor-a',accountId:'a',active:true,cells:[{name:'Corte'}]}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>workspace}));
vi.mock('./aiContextService', () => ({ fetchAiContext: readContext, canUseAiOperations:user=>user?.role === 'admin' }));
const input = { user: { id:'a', name:'Pessoa autorizada', role:'admin' }, sectorId:'setor-a', startDate:'2026-09-01', endDate:'2026-09-30', cells:['Corte'] };
const context = {
  filters: { cells:['Corte'] }, generatedAt:'2026-09-30T12:00:00Z', warnings:[], sources:[],
  entries:[{ lot_code:'LT-1', date:'2026-09-01', cell:'Corte', produced:9, target:12, scrap:1, downtime:2 }],
  occurrences:[], qualityNonconformities:[{ lot_id:'linked-id', quantity:1 }], qualityActions:[],
  lots:[{ id:'first', lot_code:'LT-1' }, { id:'linked-id', lot_code:'LT-2' }, { id:'other', lot_code:'OUTRO' }], goals:[],
};
beforeEach(() => readContext.mockReset().mockResolvedValue(context));
it('calcula a prévia só com o contexto autorizado e sem inventar rastreio ou identificar a consulta como envio', async () => {
  const report = await readOperationalPreview(input);
  expect(readContext).toHaveBeenCalledWith({startDate:input.startDate,endDate:input.endDate,cells:input.cells}, input.user);
  expect(report.analysis.kpis).toMatchObject({produced:9, efficiency:75, lots:2, downtime:2});
  expect(report.context.lots.map(lot=>lot.id)).toEqual(['first','linked-id']);
  expect(report).toMatchObject({mode:'preview',generatedAt:context.generatedAt});
  expect(report.jobId).toBeUndefined(); expect(report.traceId).toBeUndefined();
  expect(context.lots).toHaveLength(3);
});
it('bloqueia intervalos inválidos e células vazias antes da consulta', async () => {
  await expect(readOperationalPreview({...input,startDate:'2027-01-01'})).rejects.toThrow('período válido');
  await expect(readOperationalPreview({...input,cells:[]})).rejects.toThrow(/células.*autorizadas/);
  expect(readContext).not.toHaveBeenCalled();
});
it('exibe período vazio sem lotes de outros períodos nem observações inventadas', async () => {
  readContext.mockResolvedValue({...context,entries:[],qualityNonconformities:[]});
  const report = await readOperationalPreview(input);
  expect(report.analysis.kpis).toMatchObject({produced:0,records:0,lots:0});
  expect(report.analysis.insights.map(item=>item.title)).toContain('Sem dados no período');
});
