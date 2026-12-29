import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ goals: vi.fn(), upsert: vi.fn(), user: null }));
vi.mock('@/lib/cellsGoalsService', () => ({ getEffectiveProductionGoals: mocks.goals }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/hooks/useOperatorSession', () => ({ useOperatorSession: () => ({ isLoggedIn: false }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: () => ({ upsert: mocks.upsert }) } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
// Native controls isolate form synchronization from the independently tested
// Radix popup mechanics. Production business logic and inputs remain real.
vi.mock('@/components/ui/select', () => ({
  Select: ({ value, onValueChange, children, disabled }) => <select value={value} onChange={e => onValueChange(e.target.value)} disabled={disabled}>{children}</select>,
  SelectTrigger: () => null, SelectValue: () => null,
  SelectContent: ({ children }) => <>{children}</>,
  SelectItem: ({ value, children }) => <option value={value}>{children}</option>,
}));
import DailyGoalEditor from './DailyGoalEditor';
import { PRODUCTION_TABLE_QUERY_KEYS, PRODUCTION_RECOVERY_QUERY_KEYS } from '@/lib/productionRealtimePolicy';

const cells = [{ id: 'cut', name: 'Corte' }];
const goal = { id: 'pieces', date: '2026-07-27', cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', metric_unit_label: 'peças', metric_name: 'Peças produzidas', target: 150, capacity: 200 };

beforeEach(() => {
  mocks.user={id:'admin',role:'admin'};
  mocks.goals.mockReset().mockResolvedValue([goal]);
  mocks.upsert.mockReset().mockImplementation(payload => ({ error: null,
    select: () => ({ single: async () => ({ data: { id: 'saved', ...payload }, error: null }) }),
  }));
});

describe('DailyGoalEditor uses the same effective unit as Daily Summary', () => {
  it('respects an unchecked edit permission even for a manager with a legacy goal grant', async()=>{
    mocks.user={id:'manager',role:'manager',permissions:{view_cells:true,manage_cells:false,manage_goals:true}};
    render(<DailyGoalEditor date="2026-09-29" activeCells={cells}/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:'Salvar meta'})).toBeDisabled());
    fireEvent.click(screen.getByRole('button',{name:'Salvar meta'}));expect(mocks.upsert).not.toHaveBeenCalled();
  });
  it('prefills pieces instead of the cell-name default sheets, and saves that unit', async () => {
    const onSaved = vi.fn();
    render(<DailyGoalEditor date="2026-09-29" activeCells={cells} onSaved={onSaved} />);
    await waitFor(() => expect(screen.getAllByRole('combobox')[2]).toHaveValue('pieces'));
    expect(screen.getByLabelText('Valor da meta')).toHaveValue(150);
    fireEvent.click(screen.getByRole('button', { name: 'Salvar meta' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(mocks.upsert.mock.calls[0][0]).toMatchObject({ date: '2026-09-29', shift: '1º Turno', cell_name: 'Corte', metric_unit: 'pieces', target: 150 });
    expect(mocks.upsert.mock.calls[0][0]).not.toHaveProperty('updated_at');
  });

  it('suggests volumes for Capas Fechadas without a goal and saves the goal in volumes', async () => {
    mocks.goals.mockResolvedValue([]);
    const onSaved = vi.fn();
    render(<DailyGoalEditor date="2026-12-28" activeCells={[{ id: 'covers', name: 'Capas Fechadas' }]} onSaved={onSaved} />);
    await waitFor(() => expect(screen.getAllByRole('combobox')[2]).toHaveValue('volumes'));
    expect([...screen.getAllByRole('combobox')[2].options].map(option => option.textContent)).toEqual(['chapas', 'metros', 'peças', 'capas', 'volumes']);
    fireEvent.change(screen.getByLabelText('Valor da meta'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar meta' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(mocks.upsert.mock.calls[0][0]).toMatchObject({ cell_name: 'Capas Fechadas', metric_unit: 'volumes', metric_unit_label: 'volumes', metric_name: 'Volumes fechados', target: 25 });
  });

  it('keeps the unit of an existing goal in pieces instead of replacing it with the suggestion', async () => {
    mocks.goals.mockResolvedValue([{ ...goal, cell_name: 'Capas Fechadas', target: 10 }]);
    render(<DailyGoalEditor date="2026-12-28" activeCells={[{ id: 'covers', name: 'Capas Fechadas' }]} />);
    await waitFor(() => expect(screen.getByLabelText('Valor da meta')).toHaveValue(10));
    expect(screen.getAllByRole('combobox')[2]).toHaveValue('pieces');
  });

  it('ignores an old response after switching the date', async () => {
    let completeOld;
    const old = new Promise(resolve => { completeOld = resolve; });
    mocks.goals.mockImplementation(date => date === '2026-09-28' ? old : Promise.resolve([{ ...goal, target: 321 }]));
    const { rerender } = render(<DailyGoalEditor date="2026-09-28" activeCells={cells} />);
    rerender(<DailyGoalEditor date="2026-09-29" activeCells={cells} />);
    await waitFor(() => expect(screen.getByLabelText('Valor da meta')).toHaveValue(321));
    await act(async () => { completeOld([{ ...goal, metric_unit: 'sheets', target: 999 }]); await old; });
    expect(screen.getByLabelText('Valor da meta')).toHaveValue(321);
    expect(screen.getAllByRole('combobox')[2]).toHaveValue('pieces');
  });

  it('blocks saving after a failed goal read instead of treating the failure as no goal', async () => {
    mocks.goals.mockRejectedValue(new Error('permission denied'));
    render(<DailyGoalEditor date="2026-09-29" activeCells={cells} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível confirmar a meta vigente');
    expect(screen.getByRole('button', { name: 'Salvar meta' })).toBeDisabled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('duplicates the effective previous-day plan without copying old dates or inheritance fields', async () => {
    const onSaved = vi.fn();
    render(<DailyGoalEditor date="2026-09-29" activeCells={cells} onSaved={onSaved} />);
    await waitFor(() => expect(screen.getAllByRole('combobox')[2]).toHaveValue('pieces'));
    fireEvent.click(screen.getByRole('button', { name: 'Duplicar dia anterior' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(mocks.goals).toHaveBeenCalledWith('2026-09-28');
    const payload = mocks.upsert.mock.calls[0][0];
    expect(payload).toHaveLength(1);
    expect(payload[0]).toMatchObject({ date: '2026-09-29', metric_unit: 'pieces', target: 150 });
    expect(payload[0]).not.toHaveProperty('id');
    expect(payload[0]).not.toHaveProperty('effective_date');
  });
});

it('connects goal changes to every shared indicator and report cache', () => {
  const keys = PRODUCTION_TABLE_QUERY_KEYS.production_daily_goals.map(key => key[0]);
  for (const key of ['productionDailyGoals', 'dailyGoals', 'production-effective-goals', 'collection-kpis', 'oeeStats', 'gamification-production-teams', 'report']) expect(keys).toContain(key);
  expect(PRODUCTION_TABLE_QUERY_KEYS.production_entries).toContainEqual(['report']);
  expect(PRODUCTION_RECOVERY_QUERY_KEYS).toContainEqual(['report']);
});
