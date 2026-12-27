import { afterEach, expect, it, vi } from 'vitest';
import { peopleCommandRequest, PEOPLE_COMMAND_TIMEOUT_MS } from './peopleCommandTransport';
afterEach(() => vi.useRealTimers());
it('finishes a stalled transport and preserves the idempotent request parameters', async () => {
  vi.useFakeTimers();
  let signal;
  const rpc = vi.fn(() => ({ abortSignal: value => { signal = value; return new Promise(() => {}); } }));
  const params = { p_request_id: 'same-request' };
  const pending = peopleCommandRequest({ rpc }, 'hr_command_v1', params);
  const rejected = expect(pending).rejects.toThrow('sem duplicar o cadastro');
  await vi.advanceTimersByTimeAsync(PEOPLE_COMMAND_TIMEOUT_MS);
  await rejected;
  expect(signal.aborted).toBe(true);
  expect(rpc).toHaveBeenCalledWith('hr_command_v1', params);
});
it('returns a confirmed result and cancels the deadline', async () => {
  vi.useFakeTimers();
  const receipt = { data: { id: 'saved' }, error: null };
  await expect(peopleCommandRequest({ rpc: () => Promise.resolve(receipt) }, 'save_people_bulk_v1', {})).resolves.toBe(receipt);
  expect(vi.getTimerCount()).toBe(0);
});
