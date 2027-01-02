import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const service = vi.hoisted(() => ({
  notifySessionChange: vi.fn(), resumeOperatorSession: vi.fn(), suspendOperatorSession: vi.fn(),
}));
const settings = vi.hoisted(() => ({ current: null }));
vi.mock('@/lib/operatorSessionService', () => service);
vi.mock('@/lib/systemSettingsService', () => ({ getCachedSystemSettings: () => settings.current }));

import { useOperatorSessionExit } from '@/hooks/useOperatorSessionExit';

describe('useOperatorSessionExit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    settings.current = null;
    service.resumeOperatorSession.mockReturnValue(null);
  });

  it('devolve o operador retomado já no primeiro render e avisa as outras telas depois', () => {
    const operator = { name: 'Ana' };
    service.resumeOperatorSession.mockReturnValueOnce(operator);
    const { result } = renderHook(() => useOperatorSessionExit());
    expect(result.current).toBe(operator);
    expect(service.resumeOperatorSession).toHaveBeenCalledWith({ notify: false });
    expect(service.notifySessionChange).toHaveBeenCalledTimes(1);
  });

  it.each([[null, 30], [{}, 30], [{ collection_exit_minutes: 45 }, 45], [{ collection_exit_minutes: 0 }, 0], [{ collection_exit_minutes: 999 }, 30]])(
    'ao sair da tela com a configuração %o guarda por %i minutos', (value, minutes) => {
      const { unmount } = renderHook(() => useOperatorSessionExit());
      settings.current = value;
      unmount();
      expect(service.suspendOperatorSession).toHaveBeenCalledWith(minutes);
    },
  );
});
