import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import CellMachinesEditor from './CellMachinesEditor';

const cell = { id: 'bordo', name: 'Bordo', hoursShift1: 8, hoursShift2: 7.3, hoursShift3: 6, goal_mode: 'machines' };
const machines = [{ id: 'h1', name: 'Homag 1', cell_name: 'Bordo ', metric_unit: 'metros', active: true }, { id: 'b1', name: 'Biesse 1', cell_name: 'Corte', metric_unit: 'chapas' }];
const goals = [{ id: 'g', date: '2026-01-01', shift: '1º Turno', machine_id: 'h1', cell_name: 'Bordo', metric_unit: 'meters', target: 800, capacity: 960, nominal_capacity: 1200 }];

describe('máquinas no modal da célula', () => {
  it('resume capacidade e meta da célula e abre o cadastro único para editar, criar e cadastrar do relatório', () => {
    const onNewMachine = vi.fn(), onEditMachine = vi.fn();
    render(<CellMachinesEditor cell={cell} machines={machines} goals={goals} canEdit onNewMachine={onNewMachine} onEditMachine={onEditMachine} />);
    const row = screen.getByRole('listitem', { name: 'Máquina Homag 1' });
    expect(row).toHaveTextContent('Real 120/h · nominal 150/h · meta 100/h metros');
    expect(screen.getByText(/Soma das metas das máquinas ativas: 1º 800 · 2º 0 · 3º 0 — usada como meta da célula/)).toBeVisible();
    expect(screen.queryByRole('listitem', { name: 'Máquina Biesse 1' })).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'Editar máquina Homag 1' }));
    expect(onEditMachine).toHaveBeenCalledWith(machines[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Nova máquina nesta célula' }));
    expect(onNewMachine).toHaveBeenLastCalledWith({ cell: 'Bordo' });
    fireEvent.click(screen.getByRole('button', { name: 'Stefani' }));
    expect(onNewMachine).toHaveBeenLastCalledWith({ cell: 'Bordo', name: 'Stefani', unit: 'metros' });
  });
});
