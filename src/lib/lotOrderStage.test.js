import { describe, expect, it } from 'vitest';
import { isMissingInProgress, orderStageSummary, pendingStagesText, stageDistribution } from './lotOrderStage';

const stage = (code, label, order, required, completed, extra = {}) => ({
  stage_code: code, stage_label: label, stage_order: order, required_pieces: required, completed_pieces: completed,
  remaining_pieces: Math.max(0, required - completed), ...extra,
});
const lot = (id, progress, stages) => ({ lot_id: id, lot_code: id, progress_percent: progress, stages });

describe('etapa atual do pedido', () => {
  it('é a primeira etapa do roteiro com peças faltando, com o que falta em cada etapa', () => {
    const summary = orderStageSummary(lot('a', 60, [
      stage('edge', 'Borda', 2, 10, 6), stage('cut', 'Corte', 1, 10, 10), stage('drill', 'Furação', 3, 8, 5),
    ]));
    expect(summary).toMatchObject({ state: 'in_progress', label: 'Borda', current: { code: 'edge', remaining: 4 }, productionRemaining: 7 });
    expect(pendingStagesText(summary)).toBe('Borda 4 · Furação 3');
  });

  it('não iniciado quando nada foi feito; separação opcional não segura a produção', () => {
    expect(orderStageSummary(lot('a', 0, [stage('cut', 'Corte', 1, 5, 0)]))).toMatchObject({ state: 'not_started', label: 'Corte' });
    const ready = orderStageSummary(lot('b', 90, [stage('cut', 'Corte', 1, 5, 5),
      stage('separation', 'Separação', 6, 5, 0, { traceable_collection_required: false })]));
    expect(ready).toMatchObject({ state: 'ready', label: 'Pronto para separação', current: null });
    expect(pendingStagesText(ready)).toBe('Nada faltando na produção');
    expect(orderStageSummary(lot('c', 100, [stage('cut', 'Corte', 1, 5, 5)]))).toMatchObject({ state: 'completed', label: 'Concluído' });
  });

  it('faltante em andamento: começou e ainda não terminou', () => {
    expect([0, 0.5, 50, 99.9, 100].map(progress => isMissingInProgress({ progress_percent: progress }))).toEqual([false, true, true, true, false]);
    expect(isMissingInProgress(null)).toBe(false);
  });

  it('distribui os pedidos pela etapa na ordem do roteiro, com prontos e concluídos no fim', () => {
    const groups = stageDistribution([
      lot('a', 100, [stage('cut', 'Corte', 1, 5, 5)]),
      lot('b', 40, [stage('cut', 'Corte', 1, 5, 5), stage('drill', 'Furação', 3, 5, 1)]),
      lot('c', 10, [stage('cut', 'Corte', 1, 5, 1)]),
      lot('d', 20, [stage('cut', 'Corte', 1, 5, 2)]),
      lot('e', 95, [stage('cut', 'Corte', 1, 5, 5), stage('packaging', 'Embalagem', 7, 5, 0, { traceable_collection_required: false })]),
    ]);
    expect(groups.map(group => [group.label, group.orders])).toEqual([
      ['Corte', 2], ['Furação', 1], ['Pronto para separação', 1], ['Concluído', 1],
    ]);
  });
});
