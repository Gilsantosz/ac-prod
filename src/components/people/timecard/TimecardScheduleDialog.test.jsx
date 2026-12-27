import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { analyzeTimecard, summarizeTimecards } from '@/lib/timecard/timecardAnalysis';
import { TIMECARD_COLUMNS } from '@/lib/timecard/timecardParser';

const saved = vi.hoisted(() => ({ batches: [] }));
vi.mock('@/hooks/usePeopleWorkspace', () => ({
  usePeopleWorkspace: () => ({
    data: {
      employees: [{ id: 'ana', name: 'Ana Exemplo', corporate_id: '12345', active: true }],
      employments: [{ id: 'ana-job', employee_id: 'ana', status: 'active', admission_date: '2020-01-01' }],
      allocations: [{ id: 'a1', employment_id: 'ana-job', cell_id: 'c1', cell_name: 'Embalagem', shift: '2', valid_from: '2026-01-01' }],
      schedules: [],
    },
    scope: { id: 'setor', generation: 1 },
    refetch: vi.fn(),
  }),
}));
vi.mock('@/lib/peopleScheduleSave', () => ({
  saveScheduleBatches: vi.fn(async (batches, scope, { onProgress }) => {
    saved.batches = batches;
    saved.scope = scope;
    onProgress?.(batches.length, batches.length);
    return { created: batches.reduce((total, batch) => total + batch.records.length, 0), errors: [], failed: [] };
  }),
}));
vi.mock('@/lib/peopleRefresh', () => ({ refreshPeopleAfterSave: vi.fn(async () => {}) }));

import TimecardScheduleDialog from './TimecardScheduleDialog';

const values = () => Object.fromEntries(TIMECARD_COLUMNS.map((column) => [column, 0]));
const day = (date, code = '0241') => ({ date, day: Number(date.slice(8)), weekday: 'SEG', code, punches: ['14:30', '19:30', '20:00', '22:30'], note: '', values: { ...values(), worked: 450 }, unread: [] });
const card = (code, name, days) => ({ id: `${code}|p`, source: 'ponto.pdf', period: { from: '2026-12-01', to: '2026-12-03' },
  employee: { code, name, role: '', team: '', location: '', category: '' }, schedules: { '0241': ['14:30', '19:30', '20:00', '22:30'] }, days,
  totals: { worked: 0, night: 0, bank_credit: 0, bank_debit: 0, bank_balance: 0, absence: 0, late: 0 } });

describe('TimecardScheduleDialog', () => {
  it('mostra quantas jornadas o cartão gera e cadastra em lotes por dia', async () => {
    const user = userEvent.setup();
    const summary = summarizeTimecards([card('12345', 'ANA EXEMPLO', [day('2026-12-01'), day('2026-12-02'), day('2026-12-03', '9999')]), card('77', 'SEM CADASTRO', [day('2026-12-01')])].map(analyzeTimecard));
    const workspace = { scope: { id: 'setor', generation: 1 }, refetch: vi.fn() };
    render(<QueryClientProvider client={new QueryClient()}><TimecardScheduleDialog period={{ from: '2026-12-01', to: '2026-12-03', summary }} workspace={workspace} onClose={() => {}} /></QueryClientProvider>);
    expect(screen.getByRole('status')).toHaveTextContent('2 jornada(s) para 1 colaborador(es) · 15 h previstas');
    expect(screen.getByText('Embalagem · 2º Turno')).toBeInTheDocument();
    expect(screen.getByText('Sem cadastro no LeoFlow')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cadastrar 2 jornada(s)' }));
    expect(await screen.findByText('2 jornada(s) cadastrada(s)')).toBeInTheDocument();
    expect(saved.batches.map((batch) => [batch.date, batch.records.length])).toEqual([['2026-12-01', 1], ['2026-12-02', 1]]);
    expect(saved.batches[0].records[0]).toMatchObject({ employment_id: 'ana-job', allocation_id: 'a1', break_minutes: 30 });
    expect(saved.scope).toEqual({ id: 'setor', generation: 1 });
    expect(workspace.refetch).toHaveBeenCalled();
  });
});
