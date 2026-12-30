import { describe, expect, it } from 'vitest';
import { buildPackagingPackedReport, createPackagingPackedPdf, packagingPackedFile } from './exportPackagingPacked';

const item = (code, extra = {}) => ({ code, name: 'LATERAL DIREITA', environment: 'COZINHA', module: 'BALCÃO', material: 'MDF BRANCO 15MM', length: 1000, width: 500, thickness: 15,
  quantity: 1, packed: true, packed_at: '2026-12-28T17:05:00Z', packed_by: 'Operador Um', source: 'coleta', ...extra });
const order = (extra = {}) => ({ load_code: '9000101', order: '901001', customer: 'Cliente Exemplo', pieces: 4, packed: 3, loaded: 1, area_m2: 1.5,
  items: [item('90000001'), item('90000002', { packed_at: '2026-12-29T10:30:00Z', packed_by: 'Operador Dois' }), item('90000003', { source: 'promob', packed_by: null })], ...extra });
const data = (extra = {}) => ({ batch_id: 'b', lot: '90001', load_code: '9000101', whole_lot: false, kind: 'normal', original_lot: null,
  totals: { orders: 1, customers: 1, pieces: 4, packed: 3, loaded: 1, loaded_unpacked: 0, area_m2: 1.5 }, missing_stages: [{ stage: 'edge', pieces: 1 }], orders: [order()], ...extra });
const printed = async value => {
  const doc = await createPackagingPackedPdf(buildPackagingPackedReport(value, { sector: { name: 'LSM' }, generatedAt: '2026-12-29T19:00:00Z' }), { logoDataUrl: null });
  return { doc, content: doc.internal.pages.flat().join('\n') };
};

describe('Relatório de embalagem em PDF', () => {
  it('resume o que foi embalado, por quem, quando e o que já saiu', () => {
    const report = buildPackagingPackedReport(data());
    expect(report).toMatchObject({ status: { label: 'EMBALAGEM EM ANDAMENTO' }, percent: 75, scope: '9000101', filename: 'embalagem-90001-carga-9000101.pdf',
      totals: { pieces: 4, packed: 3, loaded: 1, dock: 2, missing: 1, area: 1.5 }, missingStages: [{ stage: 'Bordo', pieces: 1 }], loads: [] });
    expect(report.packers.map(({ name, pieces, area, reading }) => [name, pieces, area, reading]))
      .toEqual([['Arquivo do Promob', 1, 0.5, false], ['Operador Dois', 1, 0.5, true], ['Operador Um', 1, 0.5, true]]);
    expect(new Date(report.first).toISOString()).toBe('2026-12-28T17:05:00.000Z');
    expect(new Date(report.last).toISOString()).toBe('2026-12-29T10:30:00.000Z');
  });

  it('tem cabeçalho de embalagem, sem os campos de transporte', async () => {
    const { content } = await printed(data());
    for (const expected of ['DE EMBALAGEM', 'EMBALAGEM EM ANDAMENTO', 'Quem embalou', 'Embalado por', 'Faltam embalar', '90000001', '90000003']) expect(content).toContain(expected);
    for (const absent of ['CARREGAMENTO CONCLU', 'Transportadora', 'Placa do ve', 'Motorista']) expect(content).not.toContain(absent);
  });

  it('só diz que a embalagem está concluída com todas as peças lidas, mesmo por uma de diferença', () => {
    const whole = (packed, pieces) => buildPackagingPackedReport(data({ totals: { ...data().totals, pieces, packed } }));
    expect(whole(1000, 1000)).toMatchObject({ status: { label: 'EMBALAGEM CONCLUÍDA' }, percent: 100 });
    expect(whole(999, 1000)).toMatchObject({ status: { label: 'EMBALAGEM EM ANDAMENTO' }, percent: 99 });
  });

  it('separa por carga no relatório do lote inteiro e usa o código da etiqueta na assistência', async () => {
    const value = data({ load_code: null, whole_lot: true, kind: 'assistencia', lot: '90001-AT1', original_lot: '90001',
      totals: { orders: 2, customers: 2, pieces: 6, packed: 4, loaded: 1, loaded_unpacked: 1, area_m2: 2 },
      orders: [order({ items: [item('90000001-AT1'), item('90000002-AT1'), item('90000003-AT1')] }), order({ load_code: null, order: '901002', pieces: 2, packed: 1, loaded: 0, area_m2: 0.5, items: [item('90000009-AT1')] })] });
    const report = buildPackagingPackedReport(value);
    expect(report).toMatchObject({ scope: 'Todas (2)', filename: 'embalagem-90001-AT1.pdf', rework: { label: 'Assistência', original: '90001' } });
    expect(report.loads.map(load => [load.code, load.pieces, load.packed])).toEqual([['9000101', 4, 3], ['', 2, 1]]);
    expect(report.orders[1].items[0].code).toBe('90000009');
    const { content } = await printed(value);
    expect(content).not.toMatch(/\(J. carregadas/);
    for (const expected of ['Resumo por carga', 'Sem carga vinculada', 'no caminh', '(Na doca)', '(1 pe']) expect(content).toContain(expected);
  });

  it('recusa gerar vazio ou com dados que o servidor não confirmou', () => {
    expect(() => buildPackagingPackedReport(data({ totals: { ...data().totals, packed: 0 } }))).toThrow('Nenhuma peça desta carga foi embalada ainda.');
    expect(() => buildPackagingPackedReport({ batch_id: 'b' })).toThrow('não confirmou');
  });

  it('pagina um lote grande com numeração', async () => {
    const items = Array.from({ length: 600 }, (_, index) => item(String(90000001 + index)));
    const { doc, content } = await printed(data({ totals: { ...data().totals, pieces: 600, packed: 600 }, missing_stages: [], orders: [order({ pieces: 600, packed: 600, items })] }));
    expect(doc.getNumberOfPages()).toBeGreaterThan(12);
    expect(content).toContain('90000600');
    expect(content).toContain(`${doc.getNumberOfPages()}/${doc.getNumberOfPages()}`);
  });

  it('entrega o PDF em memória, com nome e título, pronto para compartilhar', async () => {
    const pdf = await packagingPackedFile(data(), { sector: { name: 'LSM' }, logoDataUrl: null });
    expect(pdf).toMatchObject({ title: 'Relatório de embalagem - Carga 9000101', pieces: 3 });
    expect(pdf.file).toMatchObject({ name: 'embalagem-90001-carga-9000101.pdf', type: 'application/pdf' });
    expect(pdf.file.size).toBeGreaterThan(3000);
  });
});
