import { describe, expect, it } from 'vitest';
import { forecastSeparationOrder, groupForecastByCover, groupForecastByLoad, specialCategoryItems } from './lotSeparationForecast';

const stage = (code, order, remaining, minutes, label = code) => ({ stage_code: code, stage_label: label, stage_order: order,
  required_pieces: 10, completed_pieces: 10 - remaining, remaining_pieces: remaining, estimated_remaining_minutes: minutes });
const lot = (id, stages, extra = {}) => ({ lot_id: id, lot_code: id.toUpperCase(), customer_name: `Cliente ${id}`, total_pieces: 10, progress_percent: 50, stages, ...extra });

describe('previsão de separação', () => {
  it('pedido pronto vem primeiro e a fila da célula atrasa quem vem depois', () => {
    const ranked = forecastSeparationOrder([
      lot('b', [stage('cut', 1, 4, 40), stage('edge', 2, 4, 40)]),
      lot('a', [stage('cut', 1, 0, 0), stage('edge', 2, 0, 0)], { ready_for_separation: true }),
      lot('c', [stage('cut', 1, 1, 10), stage('edge', 2, 1, 10)]),
    ]);
    expect(ranked.map(item => item.lotCode)).toEqual(['A', 'C', 'B']);
    expect(ranked[0]).toEqual(expect.objectContaining({ ready: true, etaMinutes: 0 }));
    // C passa primeiro (corte 10, borda termina 10 min depois = 20); B espera C no corte: 10 + 40 = 50, borda em 60.
    expect(ranked[1].etaMinutes).toBe(20);
    expect(ranked[2].etaMinutes).toBe(60);
    expect(ranked[2].waitingAt).toBe('cut');
  });

  it('marcenaria das especiais pesa no pedido completo e sai no modo só normais', () => {
    const lots = [
      lot('x', [stage('cut', 1, 0, 0), stage('joinery', 4, 3, 120, 'Marcenaria')]),
      lot('y', [stage('cut', 1, 2, 30), stage('joinery', 4, 0, 0, 'Marcenaria')]),
    ];
    const specials = { lots: {
      x: { special_quantity: 5, special_pending_quantity: 3, replacement_special_pending_quantity: 0, normal_pending_quantity: 0, categories: { joinery: { quantity: 5, pending: 3 }, regua: { quantity: 2, pending: 1 } } },
      y: { special_quantity: 0, special_pending_quantity: 0, replacement_special_pending_quantity: 0, normal_pending_quantity: 2, categories: {} },
    } };
    expect(forecastSeparationOrder(lots, specials).map(item => item.lotCode)).toEqual(['Y', 'X']);
    const normalOnly = forecastSeparationOrder(lots, specials, { includeSpecial: false });
    expect(normalOnly[0]).toEqual(expect.objectContaining({ lotCode: 'X', ready: true, specialPending: 3, normalPending: 0 }));
  });

  it('especiais pendentes fora da marcenaria entram na fila da marcenaria', () => {
    const ranked = forecastSeparationOrder([
      lot('s', [stage('cut', 1, 1, 10, 'Corte'), stage('joinery', 4, 0, 0, 'Marcenaria')]),
      lot('t', [stage('cut', 1, 2, 20, 'Corte')]),
    ], { lots: {
      s: { special_quantity: 4, special_pending_quantity: 4, replacement_special_pending_quantity: 0, normal_pending_quantity: 0, categories: { sorrento: { quantity: 4, pending: 4 } } },
      t: { special_quantity: 0, special_pending_quantity: 0, replacement_special_pending_quantity: 0, normal_pending_quantity: 2, categories: {} },
    } });
    // T: só corte, 20. S espera T no corte (20 + 10 = 30) e a última especial sai da marcenaria 5 min depois.
    expect(ranked.map(item => [item.lotCode, item.etaMinutes])).toEqual([['T', 20], ['S', 35]]);
    expect(ranked[1].remainingByStage).toEqual([{ label: 'Corte', pieces: 1 }, { label: 'Marcenaria', pieces: 4 }]);
  });

  it('sem minutos estimados usa o tempo por peça dos outros pedidos', () => {
    const ranked = forecastSeparationOrder([
      lot('m', [stage('cut', 1, 2, 20)]),
      lot('n', [stage('cut', 1, 1, 0)]),
    ]);
    expect(ranked.map(item => [item.lotCode, item.etaMinutes])).toEqual([['N', 10], ['M', 30]]);
  });

  it('lista categorias especiais sem o total de marcenaria', () => {
    expect(specialCategoryItems({ joinery: { quantity: 5, pending: 1 }, regua: { quantity: 3, pending: 0 }, large: { quantity: 4, pending: 2 } }))
      .toEqual([{ code: 'large', label: 'Peças grandes', quantity: 4, pending: 2 }, { code: 'regua', label: 'Réguas', quantity: 3, pending: 0 }]);
  });
});

describe('previsão por carga e por capa', () => {
  const item = (lotId, etaMinutes, ready, extra = {}) => ({ lotId, lotCode: lotId.toUpperCase(), customer: 'Cliente', etaMinutes, ready,
    specialPending: 0, remainingByStage: ready ? [] : [{ label: 'Corte', pieces: 2 }], ...extra });

  it('carga completa quando todos os pedidos ficam prontos; a mais rápida vem primeiro e sem carga fica no fim', () => {
    const ranked = [item('a', 0, true), item('b', 30, false), item('c', 0, true), item('d', 90, false), item('e', 10, false)];
    const loads = groupForecastByLoad(ranked, { a: '148320', b: '148320', c: '148319', d: '148321', e: '' });
    expect(loads.map(group => group.label)).toEqual(['Carga 148319', 'Carga 148320', 'Carga 148321', 'Sem carga na planilha']);
    expect(loads[0]).toMatchObject({ ready: true, etaMinutes: 0 });
    expect(loads[1]).toMatchObject({ ready: false, etaMinutes: 30 });
    expect(loads[1].orders.map(order => order.lotCode)).toEqual(['A', 'B']);
    expect(loads[1].slowest.lotCode).toBe('B');
    expect(loads[3].orders.map(order => order.lotCode)).toEqual(['E']);
  });

  it('soma especiais pendentes só quando todas são conhecidas', () => {
    const loads = groupForecastByLoad([item('a', 0, true, { specialPending: 2 }), item('b', 5, false, { specialPending: null })], { a: 'X', b: 'X' });
    expect(loads[0]).toMatchObject({ specialKnown: false });
    const covers = groupForecastByCover([item('a', 0, true, { specialPending: 2 }), item('b', 5, false, { specialPending: 1, customer: 'Outro' })]);
    expect(covers.map(group => group.label)).toEqual(['Cliente', 'Outro']);
    expect(covers[0]).toMatchObject({ specialKnown: true, specialPending: 2, ready: true });
  });
});
