import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canMarkWorkday, isWorkdayFor, markWorkdayFor, weekdayName, brDate } from './workdayCalendarService';

const db = vi.hoisted(() => ({ rows: [], calls: [] }));
vi.mock('@/lib/supabaseClient', () => ({
  supabase: { from(table) {
    const query = {
      select: () => query,
      eq(column, value) { db.calls.push(['eq', table, column, value]); return query; },
      upsert(row, options) { db.calls.push(['upsert', table, row, options]); return Promise.resolve({ error: null }); },
      then: (resolve) => Promise.resolve({ data: db.rows, error: null }).then(resolve),
    };
    return query;
  } },
}));

describe('calendário de dias úteis', () => {
  beforeEach(() => { db.rows = []; db.calls = []; });

  it('sem cadastro, sábado e domingo não são dias úteis', async () => {
    expect(await isWorkdayFor({ date: '2026-12-20', cell: 'Corte', shift: '1º Turno' })).toBe(false);
    expect(await isWorkdayFor({ date: '2026-12-21', cell: 'Corte', shift: '1º Turno' })).toBe(true);
    expect(weekdayName('2026-12-20')).toBe('domingo');
    expect(brDate('2026-12-20')).toBe('20/12/2026');
  });

  it('o calendário cadastrado decide, inclusive para liberar um domingo', async () => {
    db.rows = [{ id: '1', date: '2026-12-20', cell: 'Corte', shift: '1º Turno', is_workday: true }];
    expect(await isWorkdayFor({ date: '2026-12-20', cell: 'Corte', shift: '1º Turno' })).toBe(true);
    expect(await isWorkdayFor({ date: '2026-12-20', cell: 'Bordo', shift: '1º Turno' })).toBe(false);
  });

  it('marca o dia como útil para a célula e o turno', async () => {
    await markWorkdayFor({ date: '2026-12-20', cell: 'Corte', shift: '1º Turno' });
    expect(db.calls).toContainEqual(['upsert', 'workday_calendar',
      { date: '2026-12-20', cell: 'Corte', shift: '1º Turno', is_workday: true, reason: 'Meta cadastrada para este dia' },
      { onConflict: 'date,cell,shift' }]);
  });

  it('só Gestor e Administrador marcam dia útil, como o banco exige', () => {
    expect(canMarkWorkday({ role: 'admin' })).toBe(true);
    expect(canMarkWorkday({ role: 'manager' })).toBe(true);
    expect(canMarkWorkday({ role: 'supervisor' })).toBe(false);
    expect(canMarkWorkday(null)).toBe(false);
  });
});
