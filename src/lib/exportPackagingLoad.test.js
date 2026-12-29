import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPackagingLoadReport, createPackagingLoadPdf } from './exportPackagingLoad';

const item = (code, extra = {}) => ({ code, name: 'LATERAL DIREITA', environment: 'COZINHA', module: 'COZINHA', material: 'MDF BRANCO 15MM', length: 700.5, width: 350, thickness: 15,
  quantity: 1, packed: true, packed_at: '2026-12-28T17:05:00Z', packed_by: 'Operador Um da Silva', source: 'coleta', ...extra });
const data = (extra = {}) => ({ batch_id: 'b', lot: '90001', load_code: '9000101', shipment_id: 's', trip: 2, status: 'parcial', kind: 'normal', completed_at: '2026-12-29T18:40:00Z', completed_by: 'Conferente',
  previous_trips: 1, previously_loaded: 12, carrier: 'Transportadora', plate: 'ABC1D23', volumes: 14, weight_kg: 380.5,
  totals: { orders: 1, customers: 1, pieces: 3, loaded: 2, missing: 1, area_m2: 0.49, unpacked: 1 },
  orders: [{ order: '901001', customer: 'Cliente Exemplo', place: null, pieces: 3, loaded: 2, area_m2: 0.49,
    items: [item('90000001'), item('90000002', { packed: false, packed_at: null })],
    missing: [{ code: '90000003', name: 'PORTA', environment: 'QUARTO', length: 500, width: 300, thickness: 15, packed: false }] }], ...extra });
const printed = async (value, options = {}) => {
  const doc = await createPackagingLoadPdf(buildPackagingLoadReport(value, { sector: { name: 'LSM' }, generatedAt: '2026-12-29T19:00:00Z' }), { logoDataUrl: null, ...options });
  return { doc, content: doc.internal.pages.flat().join('\n') };
};
afterEach(() => vi.restoreAllMocks());

describe('Relatório de carregamento em PDF', () => {
  it('traz a situação, o transporte, as peças carregadas e as que ficaram', async () => {
    const report = buildPackagingLoadReport(data());
    expect(report).toMatchObject({ statusLabel: 'CARREGAMENTO CONCLUÍDO - PARCIAL', filename: 'carregamento-90001-carga-9000101-viagem-2.pdf',
      transport: { plate: 'ABC1D23', volumes: '14', weight: '380,5 kg' }, totals: { loaded: 2, missing: 1 } });
    expect(report.orders[0].items[0]).toMatchObject({ code: '90000001', dimensions: '700,5 x 350 x 15', place: 'COZINHA', packed: '28/12 14:05\nOperador Um' });
    expect(report.orders[0].items[1].packed).toBe('Sem embalagem');
    expect(report.orders[0].missing[0].situation).toBe('Falta embalar');
    const { content } = await printed(data());
    for (const expected of ['90000001', '90000003', 'ABC1D23', '9000101', 'Motorista / Transportadora']) expect(content).toContain(expected);
  });

  it('usa o código da etiqueta na assistência e diz de qual lote ela veio', () => {
    const report = buildPackagingLoadReport(data({ kind: 'assistencia', original_lot: '90001', lot: '90001-AT1', load_code: null, trip: 1,
      orders: [{ order: '901001-AT1', customer: 'Cliente', pieces: 1, loaded: 1, items: [item('90000001-AT1')], missing: [] }] }));
    expect(report.rework).toEqual({ label: 'Assistência', original: '90001' });
    expect(report.orders[0].items[0].code).toBe('90000001');
    expect(report.filename).toBe('carregamento-90001-AT1.pdf');
  });

  it('nunca apresenta uma prévia ou uma carga reaberta como concluída', async () => {
    expect(buildPackagingLoadReport(data({ status: 'previa', trip: null, completed_at: null }))).toMatchObject({ statusLabel: 'PRÉVIA - NÃO CONCLUÍDO' });
    const reopened = await printed(data({ status: 'reaberto', reopened_at: '2026-12-29T18:50:00Z', reopened_reason: 'Caminhão trocado' }));
    expect(reopened.content).toContain('CARREGAMENTO REABERTO');
    expect(reopened.content).toContain('Caminhão trocado');
  });

  it('pagina cargas grandes com numeração e recusa dados que o servidor não confirmou', async () => {
    const items = Array.from({ length: 400 }, (_, index) => item(String(90000001 + index)));
    const { doc, content } = await printed(data({ orders: [{ order: '901001', customer: 'Cliente', pieces: 400, loaded: 400, items, missing: [] }] }));
    expect(doc.getNumberOfPages()).toBeGreaterThan(8);
    expect(content).toContain('90000400');
    expect(content).toContain(`${doc.getNumberOfPages()}/${doc.getNumberOfPages()}`);
    expect(() => buildPackagingLoadReport({ batch_id: 'b' })).toThrow('não confirmou');
  });
});
