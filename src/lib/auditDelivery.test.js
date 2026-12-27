import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ scope: null, send: vi.fn() }));
vi.mock('./supabaseClient', () => ({ supabase: { rpc: (_name, args) => ({ abortSignal: signal => mocks.send(args.p_event, signal) }) } }));
vi.mock('./sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope, WORKSPACE_HEADER_PREFIX: 'acprod-workspace/1/' }));
vi.mock('./runtimeEnvironment', () => ({ runtimeEnvironment: { projectRef: 'test', supabaseUrl: 'https://synthetic.invalid', supabaseAnonKey: 'public-test' } }));
let api;
beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); vi.resetModules();
  mocks.scope = { id: 'sector-a', accountId: 'alice' };
  mocks.send.mockReset().mockImplementation(async event => ({ data: { id: event.id, confirmed: true } }));
  api = await import('./auditDelivery'); api.setAuditIdentity({ id: 'alice' });
});
it('retains an unconfirmed event durably, retries the same ID and clears only after acknowledgement', async () => {
  mocks.send.mockResolvedValueOnce({ error: { message: 'offline' } });
  const result = await api.recordAuditEvent('page_access', { page: '/logs-sistema' });
  expect(result.confirmed).toBe(false); expect(api.getAuditDeliveryState()).toMatchObject({ pending: 1, error: 'offline' });
  expect(localStorage.length).toBe(1);
  await api.flushAuditQueue();
  expect(mocks.send.mock.calls.map(([event]) => event.id)).toEqual([result.id, result.id]);
  expect(localStorage.length).toBe(0); expect(api.getAuditDeliveryState()).toMatchObject({ pending: 0, error: '' });
});
it('survives a reload without attributing queued actions to another account or sector', async () => {
  mocks.send.mockResolvedValueOnce({ error: { message: 'offline' } });
  await api.recordAuditEvent('report_export');
  vi.resetModules(); api = await import('./auditDelivery');
  api.setAuditIdentity({ id: 'bob' }); mocks.scope = { id: 'sector-a', accountId: 'bob' };
  await api.flushAuditQueue(); expect(mocks.send).toHaveBeenCalledTimes(1);
  api.setAuditIdentity({ id: 'alice' }); mocks.scope = { id: 'sector-b', accountId: 'alice' };
  await api.flushAuditQueue(); expect(mocks.send).toHaveBeenCalledTimes(1);
  mocks.scope = { id: 'sector-a', accountId: 'alice' }; await api.flushAuditQueue();
  expect(mocks.send).toHaveBeenCalledTimes(2); expect(localStorage.length).toBe(0);
});
it('redacts nested credentials in metadata and before/after values', async () => {
  await api.recordAuditEvent('user_update', { metadata: { nested: { access_token: 'SECRET', senha: 'SECRET', description: 'ok' } }, old_value: { password: 'SECRET' }, new_value: { api_key: 'SECRET', name: 'Alice' } });
  const event = mocks.send.mock.calls[0][0];
  expect(JSON.stringify(event)).not.toContain('SECRET'); expect(event.new_value.name).toBe('Alice');
});
it('does not accept an empty or wrong acknowledgement', async () => {
  mocks.send.mockResolvedValue({ data: { confirmed: true, id: 'different' } });
  expect((await api.recordAuditEvent('login')).confirmed).toBe(false);
  expect(api.getAuditDeliveryState().pending).toBe(1);
});
it('retains a rejected payload while allowing later valid activity to be confirmed', async () => {
  mocks.send.mockImplementation(async event => event.action === 'invalid'
    ? { error: { message: 'Evento inválido' }, status: 400 }
    : { data: { id: event.id, confirmed: true } });
  const rejected = await api.recordAuditEvent('invalid');
  const valid = await api.recordAuditEvent('page_access');
  expect(rejected.confirmed).toBe(false); expect(valid.confirmed).toBe(true);
  expect(api.getAuditDeliveryState()).toMatchObject({ pending: 1, error: 'Evento inválido' });
  expect(JSON.parse(localStorage.getItem(localStorage.key(0))).event.id).toBe(rejected.id);
});
it('supports existing object-style audit callers without queuing an invalid action', async () => {
  const { auditLog } = await import('./auditLog');
  await auditLog({ action: 'LABEL_PRINT', entity: 'replacement_orders', entityId: 'order-1', details: { copy_number: 2 } });
  expect(mocks.send.mock.calls[0][0]).toMatchObject({ action: 'LABEL_PRINT', entity: 'replacement_orders', entity_id: 'order-1', metadata: { copy_number: 2 } });
});
