import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('disponibilidade das setas de voltar e avançar', () => {
  let historyAvailability;
  const openedBy = type => vi.spyOn(window.performance, 'getEntriesByType').mockReturnValue([{ type }]);
  beforeEach(async () => {
    sessionStorage.clear(); vi.resetModules();
    openedBy('reload');
    ({ historyAvailability } = await import('./navigationHistory'));
  });
  afterEach(() => vi.restoreAllMocks());

  it('libera avançar só depois de voltar e bloqueia de novo ao abrir outra tela', () => {
    expect(historyAvailability('POP', { idx: 0 })).toEqual({ back: false, forward: false });
    expect(historyAvailability('PUSH', { idx: 1 })).toEqual({ back: true, forward: false });
    expect(historyAvailability('PUSH', { idx: 2 })).toEqual({ back: true, forward: false });
    expect(historyAvailability('POP', { idx: 1 })).toEqual({ back: true, forward: true });
    expect(historyAvailability('REPLACE', { idx: 1 })).toEqual({ back: true, forward: true });
    expect(historyAvailability('POP', { idx: 0 })).toEqual({ back: false, forward: true });
    expect(historyAvailability('PUSH', { idx: 1 })).toEqual({ back: true, forward: false });
  });

  it('mantém o avançar depois de recarregar a página', async () => {
    historyAvailability('PUSH', { idx: 3 });
    vi.resetModules();
    ({ historyAvailability } = await import('./navigationHistory'));
    expect(historyAvailability('POP', { idx: 2 })).toEqual({ back: true, forward: true });
  });

  it('endereço digitado na mesma aba não herda telas à frente', async () => {
    historyAvailability('PUSH', { idx: 3 });
    vi.restoreAllMocks(); openedBy('navigate'); vi.resetModules();
    ({ historyAvailability } = await import('./navigationHistory'));
    expect(historyAvailability('POP', { idx: 0 })).toEqual({ back: false, forward: false });
  });
});
