import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import OperatorList from './OperatorList';
const operator = { id: 'op', name: 'Ana Souza', corporate_id: '000123', login_name: 'ana', active: true, shift: '2º Turno', shift_start_time: '14:00:00', shift_end_time: '22:00:00', primary_cell_id: 'cut', primary_cell: { id: 'cut', name: 'Corte' }, cells: ['Corte'] };
describe('operator list view', () => {
  it('shows the personnel number with leading zeros and opens the same edit and access actions', () => {
    const edit = vi.fn(), history = vi.fn();
    render(<OperatorList operators={[operator]} context={{ cells: [{ id: 'cut', name: 'Corte' }] }} machines={[]} canEdit onEdit={edit} onHistory={history} onToggleActive={vi.fn()} onUnlock={vi.fn()} />);
    const table = screen.getByRole('table', { name: 'Lista de operadores' });
    expect(within(table).getByText('000123')).toBeInTheDocument();
    expect(within(table).getByText('14:00 – 22:00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Editar Ana Souza' })); expect(edit).toHaveBeenCalledWith(operator);
    fireEvent.click(screen.getByRole('button', { name: 'Acessos de Ana Souza' })); expect(history).toHaveBeenCalledWith('ana');
  });
  it('respects read-only permissions', () => {
    render(<OperatorList operators={[operator]} context={null} machines={[]} canEdit={false} onHistory={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Editar Ana Souza' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Desativar Ana Souza' })).toBeDisabled();
  });
});
