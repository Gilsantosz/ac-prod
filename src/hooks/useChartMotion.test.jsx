import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import useChartMotion from './useChartMotion';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('preferência de movimento dos gráficos', () => {
  it('acompanha mudanças usando a API antiga de MediaQueryList', () => {
    let listener;
    const query = { matches: true, addListener: vi.fn((callback) => { listener = callback; }), removeListener: vi.fn() };
    vi.stubEnv('MODE', 'development');
    vi.stubGlobal('matchMedia', vi.fn(() => query));
    const { result, unmount } = renderHook(() => useChartMotion());
    expect(result.current).toBe(false);
    act(() => { query.matches = false; listener(); });
    expect(result.current).toBe(true);
    unmount();
    expect(query.removeListener).toHaveBeenCalledWith(listener);
  });

  it('desativa animação quando o navegador não fornece matchMedia', () => {
    vi.stubEnv('MODE', 'development');
    vi.stubGlobal('matchMedia', undefined);
    const { result } = renderHook(() => useChartMotion());
    expect(result.current).toBe(false);
  });
});
