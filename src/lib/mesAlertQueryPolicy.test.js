import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MES_ALERT_QUERY_OPTIONS } from './mesAlertQueryPolicy';
afterEach(() => { vi.useRealTimers(); });
describe('recuperação de consultas MES sem tempestade de timeouts', () => {
  it('para o polling depois do erro, não repete automaticamente e aceita nova consulta manual', async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const queryFn = vi.fn().mockResolvedValueOnce({ confirmed: true })
      .mockRejectedValueOnce(new Error('statement timeout')).mockResolvedValue({ confirmed: true });
    const observer = new QueryObserver(client, { queryKey: ['all-alerts-list', 'test'], queryFn, ...MES_ALERT_QUERY_OPTIONS });
    const unsubscribe = observer.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(queryFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(queryFn).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult().isError).toBe(true);
    expect(observer.getCurrentResult().data).toEqual({ confirmed: true });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(queryFn).toHaveBeenCalledTimes(2);
    await observer.refetch();
    expect(queryFn).toHaveBeenCalledTimes(3);
    expect(observer.getCurrentResult().isError).toBe(false);
    unsubscribe(); client.clear();
  });
});
