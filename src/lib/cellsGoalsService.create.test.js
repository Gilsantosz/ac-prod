import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ rows: [], insertError: null, returningRequested: false }));

vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: () => ({
      insert: (rows) => {
        const result = { error: state.insertError };
        if (!state.insertError) state.rows.push(...rows);
        return {
          // Equivale ao banco: pedir a linha no próprio INSERT é recusado pela regra do setor.
          select: () => { state.returningRequested = true; return { single: async () => ({ data: null, error: { code: '42501' } }) }; },
          then: (resolve) => resolve(result),
        };
      },
      select: () => ({ eq: (_column, id) => ({ single: async () => ({ data: state.rows.find((row) => row.id === id) || null, error: null }) }) }),
    }),
  },
}));

const { createCell } = await import('./cellsGoalsService');

describe('createCell', () => {
  beforeEach(() => { state.rows = []; state.insertError = null; state.returningRequested = false; });

  it('grava a célula antes de ler, porque o vínculo com o setor só existe depois do INSERT', async () => {
    const cell = await createCell({ name: '  Usi   Especial ', hoursShift2: 7.3 });
    expect(state.returningRequested).toBe(false);
    expect(cell).toMatchObject({ name: 'Usi Especial', active: true, shift_hours: { shift1: 8, shift2: 7.3, shift3: 8 } });
    expect(cell.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('repassa a recusa do banco sem tentar ler a célula', async () => {
    state.insertError = { code: '42501', message: 'WORKSPACE_WRITE_DENIED' };
    await expect(createCell({ name: 'Corte' })).rejects.toMatchObject({ code: '42501' });
    expect(state.rows).toHaveLength(0);
  });
});
