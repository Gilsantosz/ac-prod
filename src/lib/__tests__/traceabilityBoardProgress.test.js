import { describe, expect, it } from 'vitest';
import { buildLotRuntimeSummary } from '@/lib/productionHistoryService';

function plannedPiece(id, routeSteps) {
  return {
    id,
    piece_uid: `PECA-${id}`,
    status: 'planned',
    current_stage: routeSteps[0],
    route_steps: routeSteps,
    completed_steps: [],
  };
}

describe('andamento real do Kanban de rastreabilidade', () => {
  it.each(['drill', 'Furação', 'furacao'])('mantém furação pendente após corte e bordo concluídos (%s)', (drillStep) => {
    const route = ['cut', 'edge', drillStep, 'cnc', 'joinery', 'separation', 'shipping'];
    const piece = {
      ...plannedPiece('drill-pending', route),
      status: 'in_progress',
      current_stage: 'drill',
      completed_steps: ['cut', 'edge'],
    };
    const runtime = buildLotRuntimeSummary({
      id: 'lot-drill', current_stage: 'edge', current_step: 'edge', status: 'in_progress',
    }, [], [], [], [], [piece]);

    expect(runtime.currentStage).toBe('drill');
    expect(runtime.currentStep).toBe('drill');
    expect(runtime.currentCell).toBe('drill');
    expect(runtime.routeProgress.map(step => step.stage_code)).toEqual([
      'cut', 'edge', 'drill', 'cnc', 'joinery', 'separation', 'shipping',
    ]);
    expect(runtime.routeProgress[2]).toMatchObject({ total: 1, collected: 0, pending: 1 });
    expect(piece.completed_steps).toEqual(['cut', 'edge']);
    expect(piece.route_steps).toEqual(route);
  });

  it('acompanha o lote agrupado de 2500 peças pelas sete etapas sem trocar a etapa ou alterar a evidência', () => {
    const route = ['cut', 'edge', 'drill', 'cnc', 'joinery', 'separation', 'shipping'];
    for (let completedCount = 0; completedCount <= route.length; completedCount += 1) {
      const group = {
        lot_id: 'lot-seven', production_order_id: 'order-seven', status: 'in_progress',
        route_steps: [...route], completed_steps: route.slice(0, completedCount),
        approved_steps: [], piece_count: 2500,
      };
      const before = structuredClone(group);
      const runtime = buildLotRuntimeSummary({
        id: 'lot-seven', current_stage: 'cut', current_step: 'cut', status: 'in_progress',
      }, [], [], [], [], [group]);

      expect(runtime.currentStage).toBe(route[completedCount] || 'completed');
      expect(runtime.currentStep).toBe(route[completedCount] || 'Finalizado');
      expect(runtime.currentCell).toBe(route[completedCount] || '');
      expect(runtime.routeProgress.map(step => step.stage_code)).toEqual(route);
      expect(runtime.routeProgress.map(step => step.collected)).toEqual(
        route.map((_, index) => index < completedCount ? 2500 : 0)
      );
      expect(runtime.progress).toMatchObject({
        total: 2500, completed: completedCount === route.length ? 2500 : 0,
        pending: completedCount === route.length ? 0 : 2500,
        percent: completedCount === route.length ? 100 : 0,
      });
      expect(group).toEqual(before);
    }
  });

  it('não transforma 0/30 em 30/30 apenas porque o lote foi avançado', () => {
    const pieces = Array.from({ length: 30 }, (_, index) => plannedPiece(`p-${index + 1}`, ['cut', 'edge']));
    const runtime = buildLotRuntimeSummary({
      id: 'lot-1',
      current_stage: 'edge',
      current_step: 'edge',
      status: 'in_progress',
      progress_percent: 70,
    }, [], [], [], [], pieces);

    expect(runtime.routeProgress).toEqual(expect.arrayContaining([
      expect.objectContaining({ step_name: 'cut', total: 30, collected: 0, pending: 30 }),
      expect.objectContaining({ step_name: 'edge', total: 30, collected: 0, pending: 30 }),
    ]));
    expect(runtime.progress.percent).toBe(0);
    expect(runtime.currentStage).toBe('cut');
  });

  it('mantém a coleta especial de Marcenaria sem adiantar as demais etapas do lote', () => {
    const regularPieces = Array.from({ length: 30 }, (_, index) => plannedPiece(`regular-${index + 1}`, ['cut', 'edge']));
    const specialPiece = {
      ...plannedPiece('special-1', ['joinery']),
      status: 'in_progress',
      current_stage: 'separation',
      completed_steps: ['joinery'],
    };
    const readings = [{
      id: 'reading-1',
      piece_id: specialPiece.id,
      step_name: 'joinery',
      status: 'approved',
      created_at: '2026-07-18T12:00:00.000Z',
    }];

    const runtime = buildLotRuntimeSummary({
      id: 'lot-2',
      current_stage: 'joinery',
      current_step: 'joinery',
      status: 'in_progress',
      progress_percent: 90,
    }, [], readings, [], [], [...regularPieces, specialPiece]);

    expect(runtime.routeProgress).toEqual(expect.arrayContaining([
      expect.objectContaining({ step_name: 'cut', total: 30, collected: 0 }),
      expect.objectContaining({ step_name: 'edge', total: 30, collected: 0 }),
      expect.objectContaining({ step_name: 'joinery', total: 1, collected: 1 }),
    ]));
    expect(runtime.progress.percent).toBe(0);
    expect(runtime.currentStage).toBe('cut');
  });
});
