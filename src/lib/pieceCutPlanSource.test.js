import { describe, expect, it } from 'vitest';
import { boardSizeFromMaterial, cutPlanAttributes, exactCutPlanRow, grainLabel, materialPattern } from './pieceCutPlanSource.mjs';
import { effectiveGrain, normalizeTechnicalDocument, technicalAppearance } from './pieceTechnicalModel.mjs';

// Sanitised copies of the two reference rows (customer, order and file names removed).
const cells = (overrides) => {
  const row = Array(33).fill('');
  Object.entries(overrides).forEach(([index, value]) => { row[Number(index)] = value; });
  return row;
};
const back = { id: 'p-back', traceability_code: '90000001', pcp_import_batch_id: 'b1', width: 2180, height: 620, length: 620, thickness: 6, material: 'MDF ITAPUA EW ULTRA 2F 2750X1840X6MM DURATEX ESSENCIAL WOOD ULTRA P' };
const backRow = { batch_id: 'b1', barcode_normalized: '90000001', row_number: 729, raw_cells: cells({ 5: '2180', 6: '620', 7: '6', 10: back.material, 11: 'FUNDO 2180X620X6X620MM ITAPUA EW ULTRA', 14: '90000001', 18: '1' }) };
const side = { id: 'p-side', traceability_code: '90000002', pcp_import_batch_id: 'b1', width: 350, height: 152, length: 152, thickness: 15, material: 'MDF OFF WHITE SUAVE 2F 2750X1850X15MM' };
const sideRow = { batch_id: 'b1', barcode_normalized: '90000002', row_number: 1610, raw_cells: cells({ 5: '350', 6: '152', 7: '15', 10: side.material, 14: '90000002', 15: 'PRG00000001A', 16: 'PRG00000001B', 18: '0' }) };

describe('cut-plan attributes read from the CSV row', () => {
  it('reads the board size and keeps finish qualifiers in the identity', () => {
    expect(boardSizeFromMaterial(back.material)).toEqual({ length: 2750, width: 1840, thickness: 6 });
    const pattern = materialPattern(back.material);
    expect(pattern).toMatchObject({ key: 'itapua', surface: 'wood' });
    expect(pattern.qualifiers).toEqual(expect.arrayContaining(['2F', 'ULTRA', 'EW']));
    expect(materialPattern(side.material)).toMatchObject({ key: 'off-white-suave', surface: 'plain' });
    expect(materialPattern('MDF ITAPUA 2F').identity).not.toBe(materialPattern('MDF ITAPUA EW ULTRA 2F').identity);
  });

  it('selects only the exact occurrence row and refuses ambiguous matches', () => {
    expect(exactCutPlanRow(back, [sideRow, backRow])).toBe(backRow);
    expect(exactCutPlanRow(back, [backRow, { ...backRow, row_number: 9 }])).toBeNull();
    expect(exactCutPlanRow({ ...back, pcp_import_batch_id: 'b2' }, [backRow])).toBeNull();
  });

  it('back panel: column S = 1 locks the grain along F (2180 mm)', () => {
    const plan = cutPlanAttributes(back, backRow);
    expect(plan.grain).toMatchObject({ state: 'source', mode: 'longitudinal', angle: 0, axis: 'F' });
    expect(plan.csvDimensions).toEqual([2180, 620, 6]);
    expect(grainLabel(plan.grain)).toMatch(/comprimento/);
    const piece = { ...back, cut_plan: plan };
    expect(effectiveGrain(piece, {})).toMatchObject({ state: 'source', angle: 0 });
    const appearance = technicalAppearance(piece, {});
    expect(appearance.generated).toMatchObject({ surface: 'wood', directionKnown: true });
    expect(appearance.baseColor).toBe('#a78260');
    expect(appearance.label).toMatch(/Catálogo digital Duratex 2026 \(p\. 22\)/);
    // No machining is created for the plain rectangular drawing.
    expect(normalizeTechnicalDocument(piece, {}).operations).toEqual([]);
  });

  it('drawer side: column S = 0 on a plain board means no grain, without inventing wood', () => {
    const plan = cutPlanAttributes(side, sideRow);
    expect(plan.grain).toMatchObject({ state: 'source', mode: 'none' });
    expect(plan.programs).toEqual({ a: 'PRG00000001A', b: 'PRG00000001B' });
    const appearance = technicalAppearance({ ...side, cut_plan: plan }, {});
    expect(appearance.generated.surface).toBe('plain');
    expect(appearance.baseColor).toBe('#e6e5d9');
  });

  it('unlocked wood is reported as free, and changed axes are a conflict', () => {
    const free = cutPlanAttributes(back, { ...backRow, raw_cells: backRow.raw_cells.map((v, i) => i === 18 ? '0' : v) });
    expect(free.grain.state).toBe('free');
    const rotated = cutPlanAttributes({ ...back, width: 620, height: 2180 }, backRow);
    expect(rotated.grain.state).toBe('conflict');
    expect(rotated.csvDimensions).toBeNull();
  });

  it('a conferred grain always overrides the file grain', () => {
    const piece = { ...back, cut_plan: cutPlanAttributes(back, backRow) };
    const conferred = { state: 'validated', mode: 'transverse', source: 'Conferência' };
    expect(effectiveGrain(piece, { grain: conferred })).toMatchObject({ state: 'validated', angle: 90 });
  });

  it('as setas do desenho dão o veio quando o CSV não trava; discordância com a trava vira conferência', () => {
    const drawn = mode => ({ calibration: { status: 'candidate' }, grain: { state: 'source', mode, angle: mode === 'transverse' ? 90 : 0, axis: mode === 'transverse' ? 'G' : 'F',
      glyphs: mode === 'transverse' ? '^^ vv' : '<< >>', source: { kind: 'drawing_grain_arrows', name: 'Setas de veio do desenho do PCP' } } });
    const free = cutPlanAttributes(back, { ...backRow, raw_cells: backRow.raw_cells.map((v, i) => i === 18 ? '0' : v) });
    // Madeira sem trava no plano de corte: as setas "^^ vv" dizem que o veio corre na largura.
    const grain = effectiveGrain({ ...back, cut_plan: free, drawing_reconstruction: drawn('transverse') }, {});
    expect(grain).toMatchObject({ state: 'source', mode: 'transverse', angle: 90 });
    expect(grainLabel(grain)).toBe('Veio na largura (L), pelas setas do desenho do PCP (^^ vv).');
    expect(technicalAppearance({ ...back, cut_plan: free, drawing_reconstruction: drawn('transverse') }, {}).generated.directionKnown).toBe(true);
    // Sem linha do CSV, o desenho sozinho também orienta.
    expect(effectiveGrain({ ...back, drawing_reconstruction: drawn('longitudinal') }, {})).toMatchObject({ mode: 'longitudinal', angle: 0 });
    // Trava do CSV ao longo de F e setas na largura: não escolhe sozinho.
    const locked = effectiveGrain({ ...back, cut_plan: cutPlanAttributes(back, backRow), drawing_reconstruction: drawn('transverse') }, {});
    expect(locked).toMatchObject({ state: 'conflict', angle: null });
    expect(grainLabel(locked)).toMatch(/Veio pendente: a trava de veio do CSV/);
    // Material liso (coluna S = 0): as setas não inventam madeira.
    expect(effectiveGrain({ ...side, cut_plan: cutPlanAttributes(side, sideRow), drawing_reconstruction: drawn('longitudinal') }, {})).toMatchObject({ mode: 'none' });
  });
});

describe('Duratex catalogue palette', () => {
  it('matches the longest catalogue name and keeps the source page', () => {
    expect(materialPattern('MDF GIANDUIA PURO SENSE 15MM')).toMatchObject({ name: 'Gianduia Puro', surface: 'plain', colorSource: { page: 83 } });
    expect(materialPattern('MDF GIANDUIA TRAMA 6MM 2F')).toMatchObject({ name: 'Gianduia', surface: 'plain' });
    expect(materialPattern('MDF CARVALHO BATUR 18MM')).toMatchObject({ name: 'Carvalho Batur', surface: 'wood' });
    expect(materialPattern('MDF TITANIO TRAMA 15MM 2F RU').colors.base).toBe('#c7baa0');
  });
  it('falls back to an identified approximation for names outside the catalogue', () => {
    const pattern = materialPattern('MDF BRANCO TX 15MM');
    expect(pattern.colorSource).toBeNull();
    expect(pattern.name).toBe('Branco Texturizado');
  });
});

describe('edge colour from the production route', () => {
  it('banded pieces (route BORDEAR) show edges in the pattern colour; unbanded keep the core tone', () => {
    const row = cells => ({ raw_cells: Object.assign(Array(33).fill(''), { 5: '350', 6: '152', 7: '15', 10: 'MDF OFF WHITE SUAVE 2F 2750X1850X15MM', 18: '0', ...cells }) });
    const side = { pcp_import_batch_id: 'b', traceability_code: '90000002', width: 350, height: 152, thickness: 15, material: 'MDF OFF WHITE SUAVE 2F 2750X1850X15MM' };
    const banded = technicalAppearance({ ...side, cut_plan: cutPlanAttributes(side, row({ 26: 'CORTAR-BORDEAR-CANAL-FURAR' })) }, {});
    expect(banded.coreColor).toBe(banded.baseColor);
    expect(banded.edgeLabel).toMatch(/BORDEAR/);
    const raw = technicalAppearance({ ...side, cut_plan: cutPlanAttributes(side, row({ 26: 'CORTAR' })) }, {});
    expect(raw.coreColor).toBe('#b9a07b');
  });
});

describe('acabamento da peça com miolo cru', () => {
  const cells = (description, material, grain = '0') => { const row = Array(27).fill(''); row[5] = '780'; row[6] = '350'; row[7] = '42'; row[10] = material; row[11] = description; row[18] = grain; return { row_number: 9, raw_cells: row }; };
  const piece = { width: 780, height: 350, thickness: 42 };
  it('usa a cor da descrição quando a linha traz o MDF cru do miolo', () => {
    const plan = cutPlanAttributes(piece, cells('TAMBURATO 780X42X350MM 780X350X42X350MM ITAPUA', 'MDF CRU EUCALIPTO 2750X1850X30MM'));
    expect(plan.pattern).toMatchObject({ key: 'itapua', surface: 'wood' });
    expect(plan.grain).toMatchObject({ state: 'unknown', mode: 'unknown' });
  });
  it('mantém o cru quando a descrição não diz outra cor', () => {
    const plan = cutPlanAttributes(piece, cells('PORTA GALLARDO MIOLO 3MM 2540X812X3X812MM CRU', 'MDF CRU EUCALIPTO 2750X1840X3MM'));
    expect(plan.pattern.key).toBeNull();
    expect(plan.grain).toMatchObject({ state: 'source', mode: 'none' });
  });
  it('não troca a cor da chapa que já tem acabamento', () => {
    expect(cutPlanAttributes(piece, cells('FRENTE CARVALHO MALVA', 'MDF ITAPUA 2F 2750X1840X18MM')).pattern.key).toBe('itapua');
  });
});

describe('cor abreviada no PCP', () => {
  it.each([['MDF NOG CAIENA DESIGN 2F 2750X1840X6MM', 'Nogueira Caiena'], ['MDF CARV DIAN 2750X1840X15MM', 'Carvalho Dian'], ['MDF GIANDUIA PURO/BCO 2750X1840X6MM', 'Gianduia Puro'], ['MDF BCO DIAMANTE ULTRA 2F', 'Branco Diamante'], ['MDF CZA FOSSIL 2F', 'Cinza Fóssil'], ['MDF NOGUEIRA BOURBOUN', 'Nogueira Bourbon'], ['MDF MOSS/BRANCO ARTICO 1F', 'Moss']])('%s é %s', (material, name) => {
    expect(materialPattern(material).name).toBe(name);
  });
  it('mantém o texto do PCP na identidade e não inventa cor para nome desconhecido', () => {
    expect(materialPattern('MDF NOG CAIENA DESIGN 2F 2750X1840X6MM').identity).toBe('MDF NOG CAIENA DESIGN 2F');
    expect(materialPattern('MDF CRU EUCALIPTO 2750X1840X30MM')).toMatchObject({ name: null, colors: null });
  });
});
