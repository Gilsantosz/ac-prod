import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), context: { id: 'sector-one', generation: 1 } }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { functions: { invoke: mocks.invoke } } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.context, workspaceError: () => Object.assign(new Error('O setor mudou.'), { code: 'SECTOR_CONTEXT_CHANGED' }) }));
vi.mock('@/lib/telegramReports', () => ({ telegramErrorLabels: {} }));
import { whatsappScheduleAction } from './whatsappSchedules';

beforeEach(() => { mocks.context = { id: 'sector-one', generation: 1 }; mocks.invoke.mockReset(); });

describe('WhatsApp schedule API boundary', () => {
  it('sends the typed operation with the captured sector header', async () => {
    mocks.invoke.mockResolvedValue({ data: { success: true, schedule: { id: 'schedule' } }, error: null });
    await expect(whatsappScheduleAction('toggle', { id: 'schedule', version: 4, enabled: false })).resolves.toMatchObject({ schedule: { id: 'schedule' } });
    expect(mocks.invoke).toHaveBeenCalledWith('whatsapp-report-schedules', { body: { action: 'toggle', id: 'schedule', version: 4, enabled: false }, headers: { 'x-client-info': 'acprod-workspace/1/sector-one' } });
  });

  it('discards a success that arrives after the sector generation changes', async () => {
    mocks.invoke.mockImplementation(async () => { mocks.context = { id: 'sector-two', generation: 2 }; return { data: { success: true, schedules: [] }, error: null }; });
    await expect(whatsappScheduleAction('state')).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
  });

  it('translates a backend conflict returned inside an invocation error', async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: { context: { json: async () => ({ error: 'REPORT_SCHEDULE_VERSION_CONFLICT' }) } } });
    await expect(whatsappScheduleAction('save', { schedule: {} })).rejects.toMatchObject({ code: 'REPORT_SCHEDULE_VERSION_CONFLICT', message: expect.stringContaining('outra sessão') });
  });

  it('rechecks the scope after reading an asynchronous error body', async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: { context: { json: async () => { mocks.context = { id: 'sector-two', generation: 2 }; return { error: 'REPORT_ACCESS_DENIED' }; } } } });
    await expect(whatsappScheduleAction('save', { schedule: {} })).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
  });
});
