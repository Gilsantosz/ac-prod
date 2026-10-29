import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ download: vi.fn(), context: null, assertWorkspace: vi.fn() }));
vi.mock('@/lib/workspaceExportGuard', () => ({ beginWorkspaceExport: () => mock.assertWorkspace }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({
  getWorkspaceContext: () => mock.context,
  workspaceError: () => Object.assign(new Error('O setor mudou.'), { code: 'SECTOR_CONTEXT_CHANGED' }),
}));
vi.mock('@/lib/reportBranding', async importOriginal => ({
  ...await importOriginal(), downloadBlob: mock.download,
}));

import { buildLotIntegrityReport, createLotIntegrityPdf, exportLotIntegrityPdf } from './exportLotIntegrity';

const lot = (patch = {}) => ({
  lot_id: 'order-1', lot_code: '001234', customer_name: 'Cliente selecionado',
  total_pieces: 10, ready_for_separation_pieces: 7, progress_percent: 81.5,
  blocked_pieces: 1, rework_pieces: 2, replacement_pending_pieces: 1,
  bottleneck_stage: 'Furação', stages: [{ stage_code: 'drill', stage_label: 'Furação',
    required_pieces: 10, completed_pieces: 7, remaining_pieces: 3, progress_percent: 70 }], ...patch,
});
const input = (patch = {}) => ({
  generalLot: { batch_id: 'batch-1', general_lot_code: '015955', client_lots_count: 6,
    client_lots: [lot(), lot({ lot_id: 'unfiltered', lot_code: 'SEGREDO' })] },
  clientLots: [lot()], sector: { id: 'sector-1', generation: 1, name: 'LSM' },
  filters: { clientLotSearch: 'Cliente', filterStatus: 'started', filterCell: 'cut', filterBalance: 'unbalanced' },
  colorsByLot: { 'order-1': [
    { color: 'Branco', material: 'MDF Branco', quantity: 6, colorSource: 'cadastro' },
    { color: 'Sorrento', material: 'MDF Sorrento 2750x1850x18', quantity: 4, colorSource: 'material', cavaColor: 'Preto' },
  ], unfiltered: [{ color: 'NÃO EXPORTAR', material: 'Restrito', quantity: 20 }] },
  generatedAt: '2026-10-29T18:00:00Z', dataUpdatedAt: '2026-10-29T17:59:00Z', ...patch,
});

beforeEach(() => {
  mock.context = null;
  mock.download.mockReset();
  mock.assertWorkspace.mockReset();
});

describe('snapshot do relatório de integridade', () => {
  it('preserva somente os pedidos filtrados, suas cores e totais sem incluir outros pedidos', () => {
    const report = buildLotIntegrityReport(input());
    expect(report.rows.map(row => row.code)).toEqual(['001234']);
    expect(report.rows[0].colors.map(color => [color.color, color.quantity])).toEqual([['Branco', 6], ['Sorrento', 4]]);
    expect(report.rows[0]).toMatchObject({ total: 10, ready: 7, pending: 3, blocked: 1, rework: 2, replacements: 1, integrity: 70, progress: 81.5 });
    expect(report.totals).toEqual({ total: 10, ready: 7, pending: 3, blocked: 1, rework: 2, replacements: 1 });
    expect(report.allOrders).toBe(6);
    expect(JSON.stringify(report)).not.toContain('SEGREDO');
    expect(JSON.stringify(report)).not.toContain('NÃO EXPORTAR');
    expect(report.filters).toEqual({ search: 'Cliente', status: 'Pedidos iniciados (em andamento)', cell: 'Corte concluída (100%)', balance: 'Menos equilibrados (variação >= 25%)' });
  });

  it('copia pedidos, células, cores, filtros e datas antes de qualquer trabalho assíncrono', () => {
    const source = input({ generatedAt: new Date('2026-10-29T18:00:00Z') });
    const report = buildLotIntegrityReport(source);
    source.clientLots[0].lot_code = 'outro';
    source.clientLots[0].stages[0].stage_label = 'outra';
    source.colorsByLot['order-1'][0].color = 'outra';
    source.filters.clientLotSearch = 'outra';
    source.generatedAt.setFullYear(2000);
    expect(report.rows[0].code).toBe('001234');
    expect(report.rows[0].stages[0].label).toBe('Furação');
    expect(report.rows[0].colors[0].color).toBe('Branco');
    expect(report.filters.search).toBe('Cliente');
    expect(report.generatedAt.getUTCFullYear()).toBe(2026);
  });

  it('não transforma contadores ausentes ou inválidos em zero nem libera fechamento', () => {
    const report = buildLotIntegrityReport(input({ clientLots: [lot({ ready_for_separation_pieces: undefined, blocked_pieces: undefined, rework_pieces: -1, replacement_pending_pieces: 'NaN', progress_percent: null, can_close: true })] }));
    expect(report.rows[0]).toMatchObject({ ready: null, pending: null, blocked: null, rework: null, replacements: null, integrity: null, progress: null, status: 'A confirmar' });
    expect(report.totals.ready).toBeNull();
    expect(report.rows[0]).not.toHaveProperty('can_close');
  });

  it('usa somente as raízes prontas para a integridade, sem confundir percentuais de células', () => {
    const report = buildLotIntegrityReport(input({ clientLots: [lot({ total_pieces: 221, ready_for_separation_pieces: 219, progress_percent: 99.5,
      stages: [{ stage_code: 'cnc', required_pieces: 161, completed_pieces: 159, progress_percent: 98.76 }] })] }));
    expect(report.rows[0].pending).toBe(2);
    expect(report.rows[0].integrity).toBeCloseTo(21900 / 221);
    expect(report.rows[0].stages[0].remaining).toBe(2);
    expect(report.rows[0].total).toBe(221);
  });

  it('aceita cores em Map e mantém as origens material/cava e os nomes desconhecidos', () => {
    const report = buildLotIntegrityReport(input({ colorsByLot: new Map([['order-1', [{ quantity: 3, colorSource: 'guess' }, { color: 'Sorrento', material: 'MDF Sorrento', quantity: 7, colorSource: 'material', cavaColor: 'Preto' }]]]) }));
    expect(report.rows[0].colors[0]).toEqual({ color: 'Não informada', material: 'Não informado', quantity: 3, colorSource: null, cavaColor: '' });
    expect(report.rows[0].colors[1]).toMatchObject({ color: 'Sorrento', colorSource: 'material', cavaColor: 'Preto' });
  });

  it.each([
    { generalLot: null }, { clientLots: [] }, { clientLots: [lot({ lot_id: '' })] },
    { sector: null }, { filters: { filterStatus: 'inventado' } },
    { filters: { filterCell: 'inventada' } }, { filters: { filterBalance: 'inventado' } },
    { clientLots: [lot(), lot()] }, { generatedAt: 'invalid' },
  ])('rejeita consultas sem seleção, filtros inválidos ou pedidos duplicados: %j', patch => {
    expect(() => buildLotIntegrityReport(input(patch))).toThrow();
  });
});

describe('PDF de integridade', () => {
  it('gera PDF real com o filtro, cores por pedido, quantidades e células', async () => {
    const doc = await createLotIntegrityPdf(buildLotIntegrityReport(input()), { logoDataUrl: null });
    const content = doc.internal.pages.flat().join('\n');
    expect(doc.output('arraybuffer').byteLength).toBeGreaterThan(1000);
    expect(content).toContain('Branco');
    expect(content).toContain('Sorrento');
    expect(content).toContain('origem: material');
    expect(content).toContain('Preto');
    expect(content).toContain('001234');
    expect(content).not.toContain('SEGREDO');
    expect(content).toContain('Pagina 1/');
  });

  it('pagina todas as cores, clientes e células longas sem perder os dados finais', async () => {
    const clientLots = Array.from({ length: 4 }, (_, i) => lot({ lot_id: `order-${i}`, lot_code: `FINAL-PEDIDO-${i}`, customer_name: 'Cliente com nome extenso '.repeat(20),
      stages: Array.from({ length: 9 }, (_, j) => ({ stage_label: `Célula de produção com nome longo ${j}`, required_pieces: 10, completed_pieces: j, progress_percent: j * 10 })) }));
    const colorsByLot = Object.fromEntries(clientLots.map(order => [order.lot_id, Array.from({ length: 60 }, (_, n) => ({ color: `COR-${order.lot_id}-${n}`, material: `MDF ${'Acabamento extenso '.repeat(n === 0 ? 250 : 4)} FINAL-MATERIAL-${order.lot_id}-${n}`, quantity: n }))]));
    const doc = await createLotIntegrityPdf(buildLotIntegrityReport(input({ clientLots, colorsByLot })), { logoDataUrl: null });
    expect(doc.getNumberOfPages()).toBeGreaterThan(10);
    const content = doc.internal.pages.flat().join('\n');
    for (const order of clientLots) {
      expect(content).toContain(`COR-${order.lot_id}-59`);
      expect(content).toContain(`FINAL-MATERIAL-${order.lot_id}-59`);
      expect(content).toContain(order.lot_code);
    }
    expect(content).toContain(`Pagina ${doc.getNumberOfPages()}/${doc.getNumberOfPages()}`);
  });

  it('download só ocorre depois das validações finais de consulta e setor', async () => {
    const assertCurrent = vi.fn();
    const result = await exportLotIntegrityPdf(input(), { assertCurrent });
    expect(assertCurrent).toHaveBeenCalledTimes(2);
    expect(mock.assertWorkspace).toHaveBeenCalledOnce();
    expect(mock.download).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ records: 1, filename: 'integridade-lote-015955-filtrado.pdf' });
  });

  it('impede o download se filtros/seleção mudarem durante a geração', async () => {
    let checks = 0;
    const assertCurrent = () => { if (++checks > 1) throw new Error('A consulta mudou.'); };
    await expect(exportLotIntegrityPdf(input(), { assertCurrent })).rejects.toThrow('A consulta mudou.');
    expect(mock.download).not.toHaveBeenCalled();
  });

  it('impede o download após revogação/troca de setor', async () => {
    mock.assertWorkspace.mockImplementation(() => { throw new Error('Acesso revogado.'); });
    await expect(exportLotIntegrityPdf(input())).rejects.toThrow('Acesso revogado.');
    expect(mock.download).not.toHaveBeenCalled();
  });

  it('libera a interface e interrompe uma tabela de muitas cores quando a consulta muda', async () => {
    const source = input({ colorsByLot: { 'order-1': Array.from({ length: 100 }, (_, i) => ({ color: `COR ${i}`, material: `MDF ${i}`, quantity: 1 })) } });
    let checks = 0;
    const assertCurrent = () => { if (++checks > 2) throw new Error('Geração cancelada.'); };
    await expect(exportLotIntegrityPdf(source, { assertCurrent })).rejects.toThrow('Geração cancelada.');
    expect(checks).toBe(3);
    expect(mock.download).not.toHaveBeenCalled();
  });

  it('rejeita setor de outro snapshot antes de gerar o arquivo', async () => {
    mock.context = { id: 'outro-setor', generation: 1 };
    await expect(exportLotIntegrityPdf(input())).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
    expect(mock.download).not.toHaveBeenCalled();
  });
});
