import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ download: vi.fn(), context: null, assertWorkspace: vi.fn() }));
vi.mock('@/lib/workspaceExportGuard', () => ({ beginWorkspaceExport: () => mock.assertWorkspace }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({
  getWorkspaceContext: () => mock.context,
  workspaceError: () => Object.assign(new Error('O setor mudou.'), { code: 'SECTOR_CONTEXT_CHANGED' }),
}));
vi.mock('@/lib/reportBranding', async importOriginal => ({
  ...await importOriginal(), downloadBlob: mock.download, loadLeoLogoDataUrl: async () => null,
}));

import { buildLotIntegrityReport, compactLotIntegrityColors, createLotIntegrityPdf, prepareLotIntegrityPdf, exportLotIntegrityPdf } from './exportLotIntegrity';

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
const stock = (patch = {}) => ({
  material: 'MDF Branco 2750x1850x18 MM', materialType: 'MDF',
  sheetLengthMm: 2750, sheetWidthMm: 1850, sheetThicknessMm: 18,
  pieces: 1, areaKnownPieces: 1, areaM2: 2.54375,
  sheetKnownPieces: 1, sheetEquivalents: 0.5, ...patch,
});
const sheetInput = () => {
  const eighteen = stock({ pieces: 2, areaKnownPieces: 2, areaM2: 5.0875,
    sheetKnownPieces: 2, sheetEquivalents: 1 });
  const six = stock({ material: 'MDF Branco 2750x1840x6 MM', sheetWidthMm: 1840,
    sheetThicknessMm: 6, areaM2: 5.06, sheetEquivalents: 1 });
  return input({
    clientLots: [lot({ total_pieces: 3 }), lot({ lot_id: 'order-2', lot_code: '004321', total_pieces: 2 })],
    colorsByLot: {
      'order-1': [{ color: 'Branco', quantity: 2, material: eighteen.material, sheetUsage: eighteen },
        { color: 'Branco', quantity: 1, material: six.material, sheetUsage: six }],
      'order-2': [{ color: 'Branco', quantity: 1, material: eighteen.material, sheetUsage: stock() },
        { color: 'Branco', quantity: 1, material: six.material,
          sheetUsage: { ...six, areaKnownPieces: 0, areaM2: 0, sheetKnownPieces: 0, sheetEquivalents: 0 } }],
      unfiltered: [{ color: 'RESTRITA', quantity: 200,
        sheetUsage: stock({ material: 'NAOEXPORTAR', pieces: 200 }) }],
    },
  });
};

// Inspect the generated PDF's text positions to prove that each aggregate
// quantity is printed beside its own finish, including the second column.
const summaryRuns = doc => {
  const content = doc.internal.pages.flat().join('\n');
  const start = content.indexOf('(Resumo de cores do lote)');
  const end = content.indexOf('(Pedido / carga / cliente)', start);
  return [...content.slice(start, end).matchAll(/([\d.-]+) ([\d.-]+) Td\n\(([^()]*)\) Tj/g)]
    .map(([, x, y, value]) => ({ x: Number(x), y: Number(y), value }));
};
const expectSummaryQuantity = (runs, color, quantity) => {
  const name = runs.find(run => run.value === color);
  expect(name).toBeDefined();
  const nextNumber = runs.filter(run => run.y === name.y && run.x > name.x
    && /^(?:[0-9.]+|A confirmar)$/.test(run.value)).sort((a, b) => a.x - b.x)[0];
  expect(nextNumber?.value).toBe(quantity);
};

beforeEach(() => {
  mock.context = null;
  mock.download.mockReset();
  mock.assertWorkspace.mockReset();
});

describe('cores compactas por pedido', () => {
  it('une o mesmo acabamento de materiais distintos e separa as cores da cava', () => {
    expect(compactLotIntegrityColors([
      { color: 'Branco', material: 'MDF Branco 18', quantity: 3 },
      { color: 'Branco', material: 'MDF Branco 6', quantity: 4 },
      { color: 'Branco', quantity: 2, cavaColor: 'Preto' },
      { color: 'Branco', quantity: 1, cavaColor: 'Preto' },
      { color: 'Carvalho', quantity: 5 },
    ])).toEqual([
      { color: 'Branco', cavaColor: '', quantity: 7 },
      { color: 'Branco', cavaColor: 'Preto', quantity: 3 },
      { color: 'Carvalho', cavaColor: '', quantity: 5 },
    ]);
  });

  it('mantém a quantidade a confirmar se a soma ultrapassar o limite inteiro seguro', () => {
    expect(compactLotIntegrityColors([
      { color: 'Branco', quantity: Number.MAX_SAFE_INTEGER },
      { color: 'Branco', quantity: 1 },
    ])).toEqual([{ color: 'Branco', cavaColor: '', quantity: null }]);
  });

  it('preserva uma quantidade desconhecida ao unir cores, sem assumir zero', () => {
    expect(compactLotIntegrityColors([{ color: 'Branco', quantity: 3 }, { color: 'Branco', quantity: null }]))
      .toEqual([{ color: 'Branco', cavaColor: '', quantity: null }]);
  });
});

describe('snapshot do relatório de integridade', () => {
  it('preserva somente os pedidos filtrados, suas cores e totais sem incluir outros pedidos', () => {
    const report = buildLotIntegrityReport(input());
    expect(report.rows.map(row => row.code)).toEqual(['001234']);
    expect(report.rows[0].colors.map(color => [color.color, color.quantity])).toEqual([['Branco', 6], ['Sorrento', 4]]);
    expect(report.rows[0]).toMatchObject({ total: 10, ready: 7, pending: 3, blocked: 1, rework: 2, replacements: 1, integrity: 70, progress: 81.5 });
    expect(report.totals).toEqual({ total: 10, ready: 7, pending: 3, blocked: 1, rework: 2, replacements: 1 });
    expect(report.allOrders).toBe(6);
    expect(report.colorTotals).toEqual([{ color: 'Branco', cavaColor: '', quantity: 6 }, { color: 'Sorrento', cavaColor: 'Preto', quantity: 4 }]);
    expect(JSON.stringify(report)).not.toContain('SEGREDO');
    expect(JSON.stringify(report)).not.toContain('NÃO EXPORTAR');
    expect(report.filters).toEqual({ search: 'Cliente', status: 'Pedidos iniciados (em andamento)', cell: 'Corte concluída (100%)', balance: 'Menos equilibrados (variação >= 25%)', missingInProgress: 'Todos os pedidos' });
    expect(report.stageSummary).toBe(false);
    expect(report.stageDistribution).toEqual([]);
  });

  it('registra o botão de faltantes em andamento e o resumo por etapa no relatório', () => {
    const report = buildLotIntegrityReport(input({
      filters: { clientLotSearch: '', filterStatus: 'all', filterCell: 'all', filterBalance: 'all', onlyMissingInProgress: true },
      stageSummary: true,
    }));
    expect(report.activeFilters).toEqual(['Só pedidos faltantes em andamento']);
    expect(report.filters.missingInProgress).toBe('Só faltantes em andamento');
    expect(report.rows[0]).toMatchObject({ currentStage: 'Furação', stageState: 'in_progress', pendingStages: 'Furação 3' });
    expect(report.stageDistribution).toEqual([{ label: 'Furação', orders: 1 }]);
    expect(report.filename).toBe('integridade-lote-015955-resumo-etapas.pdf');
  });

  it('soma as cores dos pedidos apresentados sem duplicar materiais e mantém a cava separada', () => {
    const source = input({
      clientLots: [lot(), lot({ lot_id: 'order-2', lot_code: '004321', total_pieces: 7, ready_for_separation_pieces: 4 })],
      colorsByLot: {
        'order-1': [
          { color: 'Branco', material: 'MDF Branco 18', quantity: 6 },
          { color: 'Sorrento', quantity: 4, cavaColor: 'Preto' },
        ],
        'order-2': [
          { color: 'Branco', material: 'MDF Branco 6', quantity: 3 },
          { color: 'Branco', material: 'MDF Branco 15', quantity: 4 },
        ],
        unfiltered: [{ color: 'NÃO EXPORTAR', quantity: 500 }],
      },
    });
    const report = buildLotIntegrityReport(source);
    expect(compactLotIntegrityColors(report.rows[0].colors)).toEqual([
      { color: 'Branco', cavaColor: '', quantity: 6 },
      { color: 'Sorrento', cavaColor: 'Preto', quantity: 4 },
    ]);
    expect(compactLotIntegrityColors(report.rows[1].colors)).toEqual([{ color: 'Branco', cavaColor: '', quantity: 7 }]);
    expect(report.colorTotals).toEqual([
      { color: 'Branco', cavaColor: '', quantity: 13 },
      { color: 'Sorrento', cavaColor: 'Preto', quantity: 4 },
    ]);
    expect(report.colorTotals.reduce((sum, color) => sum + color.quantity, 0)).toBe(report.totals.total);
    expect(report.totals.total).toBe(17);
    expect(JSON.stringify(report.colorTotals)).not.toContain('NÃO EXPORTAR');
  });

  it('não mistura acabamentos com cavas diferentes no total do lote', () => {
    const report = buildLotIntegrityReport(input({
      clientLots: [lot(), lot({ lot_id: 'order-2' })],
      colorsByLot: {
        'order-1': [{ color: 'Branco', quantity: 6 }, { color: 'Branco', cavaColor: 'Preto', quantity: 4 }],
        'order-2': [{ color: 'Branco', cavaColor: 'Preto', quantity: 3 }, { color: 'Branco', cavaColor: 'Cinza', quantity: 7 }],
      },
    }));
    expect(report.colorTotals).toEqual([
      { color: 'Branco', cavaColor: '', quantity: 6 },
      { color: 'Branco', cavaColor: 'Preto', quantity: 7 },
      { color: 'Branco', cavaColor: 'Cinza', quantity: 7 },
    ]);
  });

  it('soma chapas dos pedidos filtrados por cor sem misturar formatos, espessuras ou cobertura parcial', () => {
    const report = buildLotIntegrityReport(sheetInput());
    // Piece counts retain their established shape and are independent from
    // the fractional area equivalents of each stock format.
    expect(report.colorTotals).toEqual([{ color: 'Branco', cavaColor: '', quantity: 5 }]);
    expect(report.sheetTotals).toEqual([{ color: 'Branco', cavaColor: '', stocks: [
      stock({ pieces: 3, areaKnownPieces: 3, areaM2: expect.closeTo(7.63125, 10), sheetKnownPieces: 3, sheetEquivalents: 1.5 }),
      stock({ material: 'MDF Branco 2750x1840x6 MM', sheetWidthMm: 1840,
        sheetThicknessMm: 6, pieces: 2, areaKnownPieces: 1, areaM2: 5.06,
        sheetKnownPieces: 1, sheetEquivalents: 1 }),
    ] }]);
    expect(JSON.stringify(report.sheetTotals)).not.toContain('NAOEXPORTAR');
    expect(JSON.stringify(report.sheetTotals)).not.toContain('RESTRITA');
  });

  it('preserva os estoques por cava e congela o snapshot antes de alterações nos dados de origem', () => {
    const source = sheetInput();
    source.colorsByLot['order-2'][0].cavaColor = 'Preto';
    const report = buildLotIntegrityReport(source);
    expect(report.sheetTotals.map(total => [total.color, total.cavaColor])).toEqual([
      ['Branco', ''], ['Branco', 'Preto'],
    ]);
    const snapshot = JSON.stringify(report);
    const original = source.colorsByLot['order-1'][0].sheetUsage;
    original.sheetWidthMm = 1;
    original.areaM2 = 99;
    original.sheetEquivalents = 99;
    source.colorsByLot['order-2'][0].cavaColor = 'outra';
    source.colorsByLot['order-1'].push({ color: 'Branco', quantity: 500, sheetUsage: stock() });
    expect(JSON.stringify(report)).toBe(snapshot);
    expect(report.sheetTotals[0].stocks[0]).not.toBe(original);
  });

  it('identifica como não informada a cor ausente, preservando o total conhecido do pedido', () => {
    const report = buildLotIntegrityReport(input({
      clientLots: [lot(), lot({ lot_id: 'order-2', total_pieces: 7 })],
    }));
    expect(report.colorTotals).toEqual([
      { color: 'Branco', cavaColor: '', quantity: 6 },
      { color: 'Sorrento', cavaColor: 'Preto', quantity: 4 },
      { color: 'Não informada', cavaColor: '', quantity: 7 },
    ]);
  });

  it('preserva quantidade desconhecida de uma cor no resumo, mesmo com peças conhecidas em outro pedido', () => {
    const report = buildLotIntegrityReport(input({
      clientLots: [lot(), lot({ lot_id: 'order-2', total_pieces: 3 })],
      colorsByLot: {
        'order-1': [{ color: 'Branco', quantity: 10 }],
        'order-2': [{ color: 'Branco', quantity: null }],
      },
    }));
    expect(report.colorTotals).toEqual([{ color: 'Branco', cavaColor: '', quantity: null }]);
  });

  it('não converte em zero as peças de um pedido sem cor nem total confirmado', () => {
    const report = buildLotIntegrityReport(input({
      clientLots: [lot({ total_pieces: undefined })], colorsByLot: {},
    }));
    expect(report.colorTotals).toEqual([{ color: 'Não informada', cavaColor: '', quantity: null }]);
  });

  it('copia pedidos, células, cores, filtros e datas antes de qualquer trabalho assíncrono', () => {
    const source = input({ generatedAt: new Date('2026-10-29T18:00:00Z') });
    const report = buildLotIntegrityReport(source);
    source.clientLots[0].lot_code = 'outro';
    source.clientLots[0].stages[0].stage_label = 'outra';
    source.colorsByLot['order-1'][0].color = 'outra';
    source.colorsByLot['order-1'][0].quantity = 99;
    source.filters.clientLotSearch = 'outra';
    source.generatedAt.setFullYear(2000);
    expect(report.rows[0].code).toBe('001234');
    expect(report.rows[0].stages[0].label).toBe('Furação');
    expect(report.rows[0].colors[0].color).toBe('Branco');
    expect(report.colorTotals).toEqual([{ color: 'Branco', cavaColor: '', quantity: 6 }, { color: 'Sorrento', cavaColor: 'Preto', quantity: 4 }]);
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


describe('PDF compacto de integridade', () => {
  it('imprime o resumo por etapa com a etapa atual e a carga de cada pedido filtrado', async () => {
    const report = buildLotIntegrityReport(input({
      clientLots: [lot(), lot({ lot_id: 'order-2', lot_code: '002345', progress_percent: 100,
        stages: [{ stage_code: 'drill', stage_label: 'Furação', required_pieces: 10, completed_pieces: 10, remaining_pieces: 0, progress_percent: 100 }] })],
      loadsByLot: { 'order-1': '00424601' },
      filters: { clientLotSearch: '', filterStatus: 'all', filterCell: 'all', filterBalance: 'all', onlyMissingInProgress: true },
      stageSummary: true,
    }));
    const doc = await createLotIntegrityPdf(report, { logoDataUrl: null });
    const content = doc.internal.pages.flat().join('\n');
    expect(content).toContain('(Integridade do lote 015955 - resumo por etapa)');
    expect(content).toContain('(Só pedidos faltantes em andamento)');
    expect(content).toContain('(Resumo por etapa)');
    expect(content).toContain('(Etapa atual)');
    expect(content).toContain('Furação: 1 pedido');
    expect(content).toContain('Concluído: 1 pedido');
    expect(content).toContain('(Furação 3)');
    expect(content).toContain('(Nada faltando na produção)');
  });

  it('sem o resumo, o PDF não traz a tabela de etapas', async () => {
    const doc = await createLotIntegrityPdf(buildLotIntegrityReport(input()), { logoDataUrl: null });
    expect(doc.internal.pages.flat().join('\n')).not.toContain('(Resumo por etapa)');
  });

  it('imprime a carga sob o pedido filtrado e identifica a ausência de vínculo', async () => {
    const report = buildLotIntegrityReport(input({
      clientLots: [lot(), lot({ lot_id: 'order-2', lot_code: '002345' })],
      loadsByLot: { 'order-1': '00424601', unfiltered: 'CARGA-FORA' },
    }));
    const doc = await createLotIntegrityPdf(report, { logoDataUrl: null });
    const content = doc.internal.pages.flat().join('\n');
    expect(content).toContain('(Pedido / carga / cliente)');
    expect(content).toContain('(Carga: 00424601)');
    expect(content).toContain('(Carga: Não informada)');
    expect(content).not.toContain('CARGA-FORA');
  });

  it('mostra somente dados essenciais, filtro ativo, cores e quantidades do pedido', async () => {
    const doc = await createLotIntegrityPdf(buildLotIntegrityReport(input()), { logoDataUrl: null });
    const content = doc.internal.pages.flat().join('\n');
    expect(doc.output('arraybuffer').byteLength).toBeGreaterThan(1000);
    for (const label of ['Branco: 6', 'Sorrento / cava Preto: 4', '001234', '70%', 'Pendentes', 'Integridade', 'Cliente']) expect(content).toContain(label);
    for (const removed of ['SEGREDO', 'MDF Sorrento', 'origem: material', 'Gargalo', 'Bloqueadas', 'Retrabalho', 'Andamento por', 'Forte', 'Simples', 'Juntos']) expect(content).not.toContain(removed);
    expect(content).toContain('Página 1/');
    expect(doc.getNumberOfPages()).toBe(1);
  });

  it('imprime cores e quantidades de cada pedido e os totais corretos do lote em duas colunas', async () => {
    const source = input({
      clientLots: [lot(), lot({ lot_id: 'order-2', lot_code: '004321', total_pieces: 9, ready_for_separation_pieces: 4 })],
      colorsByLot: {
        'order-1': [{ color: 'Branco', quantity: 6 }, { color: 'Sorrento', cavaColor: 'Preto', quantity: 4 }],
        'order-2': [{ color: 'Branco', quantity: 3, material: 'MDF Branco 6' }, { color: 'Branco', quantity: 4, material: 'MDF Branco 18' }, { color: 'Freijo', quantity: 2 }],
        unfiltered: [{ color: 'RESTRITA', quantity: 600 }],
      },
    });
    const doc = await createLotIntegrityPdf(buildLotIntegrityReport(source), { logoDataUrl: null });
    const content = doc.internal.pages.flat().join('\n');
    expect(content).toContain('Resumo de cores do lote');
    expect(content).toContain('Totais dos pedidos apresentados');
    for (const label of ['001234', '004321', 'Branco: 6', 'Branco: 7', 'Freijo: 2', 'Sorrento / cava Preto: 4']) expect(content).toContain(label);
    const totals = summaryRuns(doc);
    expectSummaryQuantity(totals, 'Branco', '13');
    expectSummaryQuantity(totals, 'Sorrento / cava Preto', '4');
    expectSummaryQuantity(totals, 'Freijo', '2');
    expect(content).not.toContain('RESTRITA');
    expect(doc.getNumberOfPages()).toBe(1);
  });

  it('exibe quantidade desconhecida a confirmar no resumo e no pedido', async () => {
    const source = input({ colorsByLot: { 'order-1': [{ color: 'Branco', quantity: null }] } });
    const doc = await createLotIntegrityPdf(buildLotIntegrityReport(source), { logoDataUrl: null });
    expectSummaryQuantity(summaryRuns(doc), 'Branco', 'A confirmar');
    expect(doc.internal.pages.flat().join('\n')).toContain('Branco: A confirmar');
  });

  it('mostra peças por cor e chapas equivalentes fracionárias por formato, com cobertura parcial explícita', async () => {
    const doc = await createLotIntegrityPdf(buildLotIntegrityReport(sheetInput()), { logoDataUrl: null });
    const content = doc.internal.pages.flat().join('\n');
    expectSummaryQuantity(summaryRuns(doc), 'Branco', '5');
    for (const label of ['Branco: 3', 'Branco: 2', '2.750 x 1.850 x 18 mm',
      '2.750 x 1.840 x 6 mm', '1,500 eq.', '1,000 eq.', 'parcial', '1/2',
      'sem considerar perdas do corte', 'Formatos e espessuras calculados separadamente']) expect(content).toContain(label);
    expect(content).not.toContain('RESTRITA');
    expect(content).not.toContain('NAOEXPORTAR');
    expect(content).not.toContain('consumo real');
    expect(doc.getNumberOfPages()).toBe(1);
  });

  it('exibe chapas a confirmar quando a base falta, preservando as peças sem inventar zero equivalente', async () => {
    const source = input({ colorsByLot: { 'order-1': [{ color: 'Branco', quantity: 10,
      material: 'MDF Branco sem formato', sheetUsage: stock({
        material: 'MDF Branco sem formato', sheetLengthMm: null, sheetWidthMm: null,
        sheetThicknessMm: null, pieces: 10, areaKnownPieces: 10, areaM2: 4,
        sheetKnownPieces: 0, sheetEquivalents: 0,
      }) }] } });
    const doc = await createLotIntegrityPdf(buildLotIntegrityReport(source), { logoDataUrl: null });
    const content = doc.internal.pages.flat().join('\n');
    expectSummaryQuantity(summaryRuns(doc), 'Branco', '10');
    expect(content).toContain('Chapas eq.: A confirmar');
    expect(content).toContain('Branco: 10');
    expect(content).not.toContain('0,000 eq.');
  });

  it('mantém equivalentes positivos muito pequenos visíveis tanto na cobertura completa quanto na parcial', async () => {
    const source = input({ clientLots: [lot({ total_pieces: 3 })], colorsByLot: { 'order-1': [
      { color: 'Branco', quantity: 1, sheetUsage: stock({ areaM2: 0.0010175, sheetEquivalents: 0.0002 }) },
      { color: 'Cinza', quantity: 2, sheetUsage: stock({ material: 'MDF Cinza 2750x1850x18 MM',
        pieces: 2, areaM2: 0.002035, sheetEquivalents: 0.0004 }) },
    ] } });
    const doc = await createLotIntegrityPdf(buildLotIntegrityReport(source), { logoDataUrl: null });
    const content = doc.internal.pages.flat().join('\n');
    expectSummaryQuantity(summaryRuns(doc), 'Branco', '1');
    expectSummaryQuantity(summaryRuns(doc), 'Cinza', '2');
    expect((content.match(/< 0,001 eq\./g) || [])).toHaveLength(2);
    expect(content).toContain('parcial');
    expect(content).toContain('1/2');
    expect(content).toContain('Branco: 1');
    expect(content).toContain('Cinza: 2');
    expect(content).not.toContain('0,000 eq.');
  });

  it('pagina uma cor com muitos estoques sem perder o último formato e mantém os pedidos', async () => {
    const colors = Array.from({ length: 160 }, (_, index) => {
      const material = index === 159 ? 'ESTOQUEFINAL Branco 2750x1850x18 MM'
        : `MDF Branco 2750x1850x18 MM referência ${index}`;
      return { color: 'Branco', material, quantity: 1, sheetUsage: stock({ material }) };
    });
    const source = input({ clientLots: [lot({ total_pieces: 160 })], colorsByLot: { 'order-1': colors } });
    const doc = await createLotIntegrityPdf(buildLotIntegrityReport(source), { logoDataUrl: null });
    const content = doc.internal.pages.flat().join('\n');
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    expect(content).toContain('ESTOQUEFINAL');
    expect(content).toContain('Branco: 160');
    expect(content).toContain('001234');
    expect((content.match(/Resumo de cores do lote/g) || []).length).toBeGreaterThan(1);
    expect(content).toContain(`Página ${doc.getNumberOfPages()}/${doc.getNumberOfPages()}`);
  });

  it('não ocupa o cabeçalho com filtros padrão sem restrições', async () => {
    const report = buildLotIntegrityReport(input({ filters: {} }));
    expect(report.activeFilters).toEqual([]);
    const content = (await createLotIntegrityPdf(report, { logoDataUrl: null })).internal.pages.flat().join('\n');
    expect(content).not.toContain('Todos os andamentos');
    expect(content).not.toContain('Todos os níveis');
    expect(content).not.toContain('Todas as células');
  });

  it('mantém 35 pedidos comuns em poucas páginas, sem omitir o último pedido', async () => {
    const clientLots = Array.from({ length: 35 }, (_, i) => lot({ lot_id: `order-${i}`, lot_code: `PEDIDO-${String(i).padStart(3, '0')}`, customer_name: `Cliente ${i}` }));
    const colorsByLot = Object.fromEntries(clientLots.map(order => [order.lot_id, [{ color: 'Branco', quantity: 10 }]]));
    const doc = await createLotIntegrityPdf(buildLotIntegrityReport(input({ clientLots, colorsByLot, filters: {} })), { logoDataUrl: null });
    expect(doc.getNumberOfPages()).toBeLessThanOrEqual(3);
    const content = doc.internal.pages.flat().join('\n');
    for (const row of clientLots) expect(content).toContain(row.lot_code);
  });

  it('pagina um pedido com centenas de cores e textos longos sem perder dados finais', async () => {
    const source = input({ clientLots: [lot({ customer_name: 'Cliente extenso '.repeat(300) + 'FINAL-CLIENTE' })],
      colorsByLot: { 'order-1': Array.from({ length: 250 }, (_, n) => ({ color: `COR-${n} acabamento de referência`, material: 'Descrição de material dispensável '.repeat(20), quantity: 1 })) } });
    const doc = await createLotIntegrityPdf(buildLotIntegrityReport(source), { logoDataUrl: null });
    expect(doc.getNumberOfPages()).toBeGreaterThan(3);
    const content = doc.internal.pages.flat().join('\n');
    expect(content).toContain('COR-249');
    expect((content.match(/COR-249/g) || []).length).toBeGreaterThanOrEqual(2);
    expect((content.match(/Resumo de cores do lote/g) || []).length).toBeGreaterThan(1);
    expect(content).toContain('FINAL-CLIENTE');
    expect(content).toContain('continua');
    expect(content).not.toContain('dispensável');
    expect(content).toContain(`Página ${doc.getNumberOfPages()}/${doc.getNumberOfPages()}`);
  });

  it('prepara o PDF para visualização sem iniciar download nem criar URL', async () => {
    const assertCurrent = vi.fn();
    const result = await prepareLotIntegrityPdf(input(), { assertCurrent });
    expect(result).toMatchObject({ records: 1, filename: 'integridade-lote-015955-filtrado.pdf' });
    expect(result.blob.type).toBe('application/pdf');
    expect(result.blob.size).toBeGreaterThan(1000);
    expect(assertCurrent.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(mock.assertWorkspace).toHaveBeenCalledOnce();
    expect(mock.download).not.toHaveBeenCalled();
  });

  it('mantém o download explícito depois de todas as validações', async () => {
    const result = await exportLotIntegrityPdf(input());
    expect(mock.assertWorkspace).toHaveBeenCalledTimes(2);
    expect(mock.download).toHaveBeenCalledOnce();
    expect(mock.download.mock.calls[0][0].type).toBe('application/pdf');
    expect(result).toMatchObject({ records: 1, filename: 'integridade-lote-015955-filtrado.pdf' });
  });

  it('revalida o setor se o acesso mudar na microtarefa entre preparação e download', async () => {
    let revoked = false;
    mock.assertWorkspace.mockImplementation(() => {
      if (revoked) throw new Error('Acesso revogado após a preparação.');
      queueMicrotask(() => { revoked = true; });
    });
    await expect(exportLotIntegrityPdf(input())).rejects.toThrow('Acesso revogado após a preparação.');
    expect(mock.download).not.toHaveBeenCalled();
  });

  it('impede preparar o arquivo se filtros ou seleção mudarem durante a geração', async () => {
    let checks = 0;
    const assertCurrent = () => { if (++checks > 1) throw new Error('A consulta mudou.'); };
    await expect(prepareLotIntegrityPdf(input(), { assertCurrent })).rejects.toThrow('A consulta mudou.');
    expect(mock.download).not.toHaveBeenCalled();
  });

  it('impede preparar o arquivo após revogação ou troca de setor', async () => {
    mock.assertWorkspace.mockImplementation(() => { throw new Error('Acesso revogado.'); });
    await expect(prepareLotIntegrityPdf(input())).rejects.toThrow('Acesso revogado.');
    expect(mock.download).not.toHaveBeenCalled();
  });

  it('cede a execução e cancela um único pedido que ocupe muitas páginas', async () => {
    const source = input({ colorsByLot: { 'order-1': Array.from({ length: 250 }, (_, i) => ({ color: `COR ${i}`, quantity: 1 })) } });
    let yielded = false;
    const originalScheduler = globalThis.scheduler;
    Object.defineProperty(globalThis, 'scheduler', { configurable: true, value: { yield: async () => { yielded = true; } } });
    try {
      await expect(createLotIntegrityPdf(buildLotIntegrityReport(source), { logoDataUrl: null,
        assertCurrent: () => { if (yielded) throw new Error('Geração cancelada.'); } })).rejects.toThrow('Geração cancelada.');
      expect(yielded).toBe(true);
    } finally {
      Object.defineProperty(globalThis, 'scheduler', { configurable: true, value: originalScheduler });
    }
  });

  it('rejeita setor de outro snapshot antes de preparar arquivo', async () => {
    mock.context = { id: 'outro-setor', generation: 1 };
    await expect(prepareLotIntegrityPdf(input())).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
    expect(mock.download).not.toHaveBeenCalled();
  });
});

