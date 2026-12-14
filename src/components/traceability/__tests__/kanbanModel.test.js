import { describe, expect, it } from 'vitest';
import { computeBoardKpis, filterTest, formatIdle, groupLots, lastMovementAt, matchesSearch, summarizeLot } from '../kanbanModel';
import { translateStage } from '@/hooks/useTraceability';

const NOW = new Date('2026-12-14T12:00:00Z').getTime();
const lot = (overrides = {}) => ({
  id: 'lot-1', lot_code: '148411', current_stage: 'cut', current_step: 'cut', status: 'in_progress',
  pcp_order_load_code: '424924', production_orders: { customer_name: 'Cliente Alfa', order_number: '9001' },
  traceability_progress: { total: 26, completed: 4, pending: 22, percent: 41.6 },
  route_progress: [
    { id: 'a', step_name: 'cut', total: 25, collected: 25 },
    { id: 'b', step_name: 'edge', total: 23, collected: 5 },
    { id: 'c', step_name: 'rasgo_freggio', total: 3, collected: 0 },
  ],
  created_at: '2026-12-10T12:00:00Z',
  ...overrides,
});

describe('resumo do lote no Kanban', () => {
  it('resume progresso, rota, próxima etapa e tempo sem leitura', () => {
    const summary = summarizeLot(lot({ latest_reading: { created_at: '2026-12-14T09:30:00Z' } }), NOW);
    expect(summary).toMatchObject({ code: '148411', customer: 'Cliente Alfa', loadCode: '424924', pieces: 26, pendingPieces: 22, percent: 42, operationsDone: 30, operationsTotal: 51, nextStage: 'edge', nextLabel: 'Bordo', idleLabel: '2h', isIdle: false });
    expect(summary.steps.map((step) => [step.label, step.state])).toEqual([['Corte', 'done'], ['Bordo', 'partial'], ['Rasgo freggio', 'pending']]);
  });

  it('marca bloqueio, atraso e lote parado há mais de 48h', () => {
    const summary = summarizeLot(lot({ status: 'blocked', blocked_reason: 'Falta de chapa', latest_reading: { created_at: '2026-12-10T12:00:00Z' }, production_orders: { customer_name: 'X', delivery_date: '2026-12-01' } }), NOW);
    expect(summary).toMatchObject({ isBlocked: true, blockedReason: 'Falta de chapa', isLate: true, isIdle: true, idleLabel: '4d', hasReading: true });
    expect(summarizeLot(lot({ current_stage: 'completed', production_orders: { delivery_date: '2026-12-01' } }), NOW)).toMatchObject({ isLate: false, isIdle: false, nextStage: null });
    // Progresso só por baixa externa, sem leitura: não vira "parado" pela data de criação do lote.
    expect(summarizeLot(lot(), NOW)).toMatchObject({ hasReading: false, isIdle: false, idleLabel: 'sem leitura' });
  });

  it('usa só leituras de coleta como última movimentação', () => {
    expect(lastMovementAt({ created_at: '2026-12-01T00:00:00Z', production_stage_readings: [{ created_at: '2026-12-13T00:00:00Z' }, { created_at: 'inválida' }] })).toBe(new Date('2026-12-13T00:00:00Z').getTime());
    expect(lastMovementAt({ created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-11T00:00:00Z' })).toBeNull();
    expect(formatIdle(null)).toBe('sem leitura');
    expect(formatIdle(0.5)).toBe('agora');
    expect(formatIdle(50)).toBe('2d 2h');
  });

  it('filtra, busca, agrupa e soma os indicadores', () => {
    const a = summarizeLot(lot(), NOW);
    const b = summarizeLot(lot({ id: 'lot-2', lot_code: '148412', status: 'blocked', pcp_order_load_code: '' }), NOW);
    const c = summarizeLot(lot({ id: 'lot-3', lot_code: '148413', current_stage: 'completed' }), NOW);
    expect(matchesSearch(a, '4249')).toBe(true);
    expect(matchesSearch(a, 'alfa')).toBe(true);
    expect(matchesSearch(a, 'zzz')).toBe(false);
    expect([a, b, c].filter(filterTest('blocked')).map((s) => s.code)).toEqual(['148412']);
    expect(groupLots([a, b].map((summary) => ({ lot: { id: summary.id }, summary })), 'load').map((g) => [g.name, g.entries.length])).toEqual([['Carga 424924', 1], ['Sem carga', 1]]);
    expect(computeBoardKpis([a, b, c])).toMatchObject({ total: 3, active: 2, blocked: 1, completed: 1, pendingPieces: 44, activePieces: 52 });
  });

  it('deixa legível um código de etapa sem tradução', () => {
    expect(translateStage('rasgo_freggio')).toBe('Rasgo freggio');
    expect(translateStage('drill')).toBe('Furação');
    expect(translateStage('Corte')).toBe('Corte');
  });
});
