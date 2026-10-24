import { beforeEach, expect, it, vi } from 'vitest';
import { newDailyReport } from './manualDailyReport';
import { parseManualProductionSource } from './manualProductionImport';
const mocks = vi.hoisted(() => ({ command: vi.fn(), scope: { id: 'lsm', generation: 1, accountId: 'actor' } }));
vi.mock('./manualDailyReportService', () => ({ manualReportCommand: mocks.command, reportRequestId: () => crypto.randomUUID() }));
vi.mock('./sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope, workspaceError: () => Object.assign(new Error('Setor mudou'), { code: 'SECTOR_CONTEXT_CHANGED' }) }));
import { registerManualProductionImport } from './manualProductionImportService';
const cells = [{ id: 'emb', name: 'Embalagem' }];
const base = date => newDailyReport(date, cells);
const snapshot = (date, report = null, revision = 0) => ({ date, sector_id: 'lsm', report, revision, can_write: true, cells, leaves: [] });
const analysis = () => parseManualProductionSource('Data: 19/10/2026 | Turno: 1º\nSupervisor: Jader\nPeças embaladas: 1.747', { rows: base('2026-10-24').rows });
const current = () => ({ report: base('2026-10-24'), revision: 0, baseReport: base('2026-10-24') });
beforeEach(() => { mocks.command.mockReset(); mocks.scope = { id: 'lsm', generation: 1, accountId: 'actor' }; });
it('loads and registers the source day, preserving its other shift and metadata', async () => {
  const historical = base('2026-10-19'); historical.notes = 'Histórico'; historical.customMessages = { '2º Turno': 'Preservar' };
  historical.rows.find(r => r.key === 'emb').values = { '2º Turno': '50' };
  mocks.command.mockImplementation(async args => args.report ? snapshot(args.date, args.report, 8) : snapshot(args.date, historical, 7));
  const data = await registerManualProductionImport({ analysis: analysis(), current: current() });
  expect(mocks.command.mock.calls.every(([args]) => args.date === '2026-10-19')).toBe(true);
  expect(data.report.rows.find(r => r.key === 'emb')).toMatchObject({ total: '1797', values: { '1º Turno': '1747', '2º Turno': '50' } });
  expect(data.report).toMatchObject({ notes: 'Histórico', customMessages: { '2º Turno': 'Preservar' }, supervisors: { '1º Turno': 'Jader' } });
});
it('replays the exact write after an uncertain response instead of creating another command', async () => {
  const pending = {}; let failed = false;
  mocks.command.mockImplementation(async args => {
    if (args.report && !failed) { failed = true; throw new Error('Rede'); }
    return snapshot(args.date, args.report || null, args.report ? 1 : 0);
  });
  const args = { analysis: analysis(), current: current(), pending };
  await expect(registerManualProductionImport(args)).rejects.toThrow('Rede');
  await registerManualProductionImport(args);
  const writes = mocks.command.mock.calls.filter(([a]) => a.report).map(([a]) => a);
  expect(writes).toHaveLength(2); expect(writes[0]).toBe(writes[1]);
  expect(mocks.command.mock.calls.filter(([a]) => !a.report)).toHaveLength(1);
});
it('merges a concurrent other shift and skips the same quantity if another writer has filled it', async () => {
  for (const conflict of [false, true]) {
    mocks.command.mockReset(); let reads = 0, writes = 0;
    const remote = base('2026-10-19'); remote.rows.find(r => r.key === 'emb').values = { [conflict ? '1º Turno' : '2º Turno']: '20' };
    remote.rows.find(r => r.key === 'emb').total = '20';
    mocks.command.mockImplementation(async args => {
      if (!args.report) return ++reads === 1 ? snapshot(args.date) : snapshot(args.date, remote, 1);
      if (++writes === 1) throw Object.assign(new Error('Stale'), { code: 'MANUAL_REPORT_STALE' });
      return snapshot(args.date, args.report, 2);
    });
    const task = registerManualProductionImport({ analysis: analysis(), current: current() });
    if (conflict) { expect((await task).importSummary).toEqual({ registered: 0, skipped: 1 }); expect(writes).toBe(1); }
    else expect((await task).report.rows.find(r => r.key === 'emb').total).toBe('1767');
  }
});
it('registers only the second shift from a consolidated image and reimporting it performs no write', async () => {
  let stored = base('2026-10-19'), revision = 1;
  stored.rows.find(r => r.key === 'emb').values = { '1º Turno': '1747' };
  stored.rows.find(r => r.key === 'emb').total = '1747'; stored.supervisors['1º Turno'] = 'Jader';
  mocks.command.mockImplementation(async args => {
    if (args.report) { stored = args.report; revision += 1; }
    return snapshot(args.date, stored, revision);
  });
  const source = parseManualProductionSource('Data: 19/10/2026\nTurno: 1º\nSupervisor: Outro nome\nTurno: 2º\nSupervisor: Ricardo\nPeças embaladas\n1º Turno: 1.747 peças\n2º Turno: 500 peças\nTotal: 2.247 peças', { rows: stored.rows });
  const result = await registerManualProductionImport({ analysis: source, current: current() });
  expect(result.importSummary).toEqual({ registered: 1, skipped: 1 });
  expect(stored.rows.find(r => r.key === 'emb')).toMatchObject({ total: '2247', values: { '1º Turno': '1747', '2º Turno': '500' } });
  expect(stored.supervisors).toMatchObject({ '1º Turno': 'Jader', '2º Turno': 'Ricardo' });
  expect((await registerManualProductionImport({ analysis: source, current: current() })).importSummary).toEqual({ registered: 0, skipped: 2 });
  expect(mocks.command.mock.calls.filter(([args]) => args.report)).toHaveLength(1);
});
it('registers generic units as covers in a two-shift report without changing existing production or duplicating the resend', async () => {
  let stored = base('2026-10-19'), revision = 1;
  stored.rows.find(r => r.key === 'emb').values = { '1º Turno': '1747' };
  stored.rows.find(r => r.key === 'emb').total = '1747'; stored.supervisors['1º Turno'] = 'Jader';
  mocks.command.mockImplementation(async args => {
    if (args.report) { stored = args.report; revision += 1; }
    return snapshot(args.date, stored, revision);
  });
  const source = parseManualProductionSource('Data: 19/10/2026\nTurno: 1º\nSupervisor: Outro nome\nTurno: 2º\nSupervisor: Ricardo\nPeças embaladas\n1º Turno: 1.747 un\n2º Turno: 500 un\nTotal: 2.247 un\nCapas fechadas\n1º Turno: 15 un\n2º Turno: 10 UNID.\nTotal: 25 unidades', { rows: stored.rows });
  const result = await registerManualProductionImport({ analysis: source, current: current() });
  expect(result.importSummary).toEqual({ registered: 3, skipped: 1 });
  expect(stored.rows.find(r => r.key === 'emb')).toMatchObject({ total: '2247', values: { '1º Turno': '1747', '2º Turno': '500' } });
  expect(stored.rows.find(r => r.key === 'emb_capas')).toMatchObject({ total: '25', values: { '1º Turno': '15', '2º Turno': '10' }, unit: 'covers', kind: 'product' });
  expect(stored.supervisors['1º Turno']).toBe('Jader');
  expect((await registerManualProductionImport({ analysis: source, current: current() })).importSummary).toEqual({ registered: 0, skipped: 4 });
  expect(mocks.command.mock.calls.filter(([args]) => args.report)).toHaveLength(1);
});
it('preserves an existing zero or different quantity, filling only the missing item in the same shift', async () => {
  const stored = base('2026-10-19'); stored.rows.find(r => r.key === 'emb').values = { '1º Turno': '0' };
  stored.rows.find(r => r.key === 'emb').total = '0';
  stored.supervisors['1º Turno'] = 'Jader';
  mocks.command.mockImplementation(async args => snapshot(args.date, args.report || stored, args.report ? 2 : 1));
  const source = parseManualProductionSource('Data: 19/10/2026 | Turno: 1º\nSupervisor: Ricardo\nPeças embaladas: 999 peças\nCapas fechadas: 20 capas', { rows: stored.rows });
  const data = await registerManualProductionImport({ analysis: source, current: current() });
  expect(data.importSummary).toEqual({ registered: 1, skipped: 1 });
  expect(data.report.rows.find(r => r.key === 'emb').values['1º Turno']).toBe('0');
  expect(data.report.rows.find(r => r.key === 'emb_capas').values['1º Turno']).toBe('20');
  expect(data.report.supervisors['1º Turno']).toBe('Jader');
});
it('keeps edits on the source day and refuses an unresolved historical draft', async () => {
  const local = base('2026-10-19'); local.notes = 'Rascunho';
  const draft = { report: local, revision: 0, baseReport: base('2026-10-19') };
  mocks.command.mockImplementation(async args => snapshot(args.date, args.report || null, args.report ? 1 : 0));
  const data = await registerManualProductionImport({ analysis: analysis(), current: current(), draft });
  expect(data.report.notes).toBe('Rascunho');
  mocks.command.mockResolvedValue(snapshot('2026-10-19', null, 2));
  await expect(registerManualProductionImport({ analysis: analysis(), current: current(), draft: { ...draft, baseReport: null } })).rejects.toThrow('rascunho');
});
it('stops before a write if the workspace changes or the image operation is cancelled', async () => {
  const abort = new AbortController();
  for (const change of ['scope', 'abort']) {
    mocks.scope = { id: 'lsm', generation: 1, accountId: 'actor' };
    mocks.command.mockReset().mockImplementation(async args => {
      if (change === 'scope') mocks.scope = { ...mocks.scope, generation: 2 }; else abort.abort();
      return snapshot(args.date);
    });
    await expect(registerManualProductionImport({ analysis: analysis(), current: current(), signal: abort.signal })).rejects.toMatchObject(change === 'scope' ? { code: 'SECTOR_CONTEXT_CHANGED' } : { name: 'AbortError' });
    expect(mocks.command.mock.calls.some(([a]) => a.report)).toBe(false);
  }
});
it('does not write for a viewer or malformed source', async () => {
  mocks.command.mockResolvedValue({ ...snapshot('2026-10-19'), can_write: false });
  await expect(registerManualProductionImport({ analysis: analysis(), current: current() })).rejects.toThrow('perfil');
  mocks.command.mockResolvedValue(snapshot('2026-10-19'));
  const invalid = analysis(); invalid.entries[0].value = '12.5';
  await expect(registerManualProductionImport({ analysis: invalid, current: current() })).rejects.toThrow('quantidade');
  expect(mocks.command.mock.calls.some(([a]) => a.report)).toBe(false);
});
