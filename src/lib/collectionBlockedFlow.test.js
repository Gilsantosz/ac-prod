import { describe, expect, it } from 'vitest';
import { blockedFlowFromFeedback, blockedGuidance, blockedSubtitle, buildBlockedRoute, stageCode } from './collectionBlockedFlow';

const blocked = {
  success: false, status: 'blocked', reason_code: 'PRODUCTION_FLOW_BLOCKED', client_event_id: 'evt-1',
  piece_id: 'piece-1', step_code: 'edge',
  message: 'ENTRADA BLOQUEADA: A peça pulou etapas obrigatórias anteriores: cut',
};

describe('collectionBlockedFlow', () => {
  it('detects a skipped mandatory step only for sequence blocks', () => {
    expect(blockedFlowFromFeedback(blocked)).toEqual({
      clientEventId: 'evt-1', pieceId: 'piece-1', stepCode: 'edge', pendingCodes: ['cut'], rawValue: null,
    });
    expect(blockedFlowFromFeedback({ ...blocked, message: 'ENTRADA BLOQUEADA: O lote desta peça já foi finalizado/fechado.' })).toBeNull();
    expect(blockedFlowFromFeedback({ ...blocked, status: 'approved', success: true })).toBeNull();
    expect(blockedFlowFromFeedback({ ...blocked, status: 'duplicated' })).toBeNull();
    expect(blockedFlowFromFeedback({ ...blocked, reason_code: 'TARGET_STEP_UNRESOLVED' })).toBeNull();
    expect(blockedFlowFromFeedback({ ...blocked, reason_code: undefined, status: 'wrong_step', message: 'ENTRADA BLOQUEADA: A peça pulou etapas obrigatórias anteriores: cut, edge' }).pendingCodes)
      .toEqual(['cut', 'edge']);
  });

  it('builds the route with skipped, current, done, optional and waiting steps', () => {
    const route = buildBlockedRoute({
      routeSteps: ['cut', 'joinery', 'edge', 'drill', 'separation', 'packaging'], completedSteps: [],
      stepCode: 'drill', pendingCodes: ['cut', 'edge'],
    });
    expect(route.map(step => [step.order, step.label, step.state])).toEqual([
      [1, 'Corte', 'skipped'], [2, 'Marcenaria', 'optional'], [3, 'Bordo', 'skipped'],
      [4, 'Furação', 'current'], [5, 'Separação', 'waiting'], [6, 'Embalagem', 'waiting'],
    ]);
    const partial = buildBlockedRoute({ routeSteps: ['cut', 'edge', 'drill'], completedSteps: ['cut'], stepCode: 'drill', pendingCodes: ['edge'] });
    expect(partial.map(step => step.state)).toEqual(['done', 'skipped', 'current']);
  });

  it('falls back to the server-reported steps when the piece route is unavailable', () => {
    const route = buildBlockedRoute({ stepCode: 'edge', pendingCodes: ['cut'] });
    expect(route.map(step => [step.label, step.state])).toEqual([['Corte', 'skipped'], ['Bordo', 'current']]);
  });

  it('writes the operator guidance in plain Portuguese', () => {
    const route = buildBlockedRoute({ routeSteps: ['cut', 'edge', 'drill'], stepCode: 'edge', pendingCodes: ['cut'] });
    expect(blockedSubtitle(route)).toBe('A peça foi lida em Bordo, mas não há registro de conclusão em Corte.');
    expect(blockedGuidance(route)).toBe('Confira a situação da peça no Corte. Se a operação já foi realizada, solicite a regularização do registro. Depois, leia a etiqueta novamente em Bordo.');
    const two = buildBlockedRoute({ routeSteps: ['cut', 'edge', 'drill'], stepCode: 'drill', pendingCodes: ['cut', 'edge'] });
    expect(blockedSubtitle(two)).toBe('A peça foi lida em Furação, mas não há registro de conclusão em Corte e Bordo.');
    expect(stageCode('Borda')).toBe('edge');
  });
});
