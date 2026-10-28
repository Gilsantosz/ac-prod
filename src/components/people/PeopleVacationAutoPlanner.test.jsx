import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PeopleVacationAutoPlanner from './PeopleVacationAutoPlanner';
import { PeopleStatus } from './PeopleShared';
const state = vi.hoisted(() => ({ data: null }));
vi.mock('@/hooks/usePeopleWorkspace', () => ({ usePeopleWorkspace: () => ({ data: state.data, scope: { id: 'LSM', generation: 1 }, user: { id: 'manager' }, refetch: vi.fn() }) }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'LSM', name: 'LSM' }) }));

describe('vacation generator review and period colors', () => {
  it('generates suggestions and explicit staffing impact without saving; invalidates them on a new revision', () => {
    state.data = { sector_id: 'LSM', config: { revision: 1 }, employees: ['Ana', 'Bruno'].map(id => ({ id, name: id, active: true, source_details: { cell_name: 'Corte', shift: '1º Turno' } })), vacations: [] };
    const onUse = vi.fn();
    const props = { filters: { from: '2026-11-01', to: '2026-11-06', cells: [], shifts: [] }, onUse };
    const { rerender } = render(<PeopleVacationAutoPlanner {...props} />);
    const details = screen.getByText('Gerador automático de férias').closest('details');
    details.open = true; fireEvent(details, new Event('toggle'));
    fireEvent.change(screen.getByLabelText('Dias por colaborador'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gerar melhores datas' }));
    expect(screen.getByRole('status')).toHaveTextContent('2 sugestões geradas');
    expect(screen.getByText('Impacto previsto por célula e turno')).toBeVisible();
    expect(onUse).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Revisar para salvar' })[0]);
    expect(onUse).toHaveBeenCalledWith(expect.objectContaining({ employee_id: 'Ana', start_date: '2026-11-01', end_date: '2026-11-03' }));
    state.data = { ...state.data, config: { revision: 2 } };
    rerender(<PeopleVacationAutoPlanner {...props} />);
    expect(screen.queryByText('2 sugestões geradas')).not.toBeInTheDocument();
  });
  it.each([
    ['in_progress', 'Em andamento', 'text-emerald-700'],
    ['completed', 'Concluída', 'text-blue-700'],
    ['cancelled', 'Cancelado', 'text-red-700'],
    ['scheduled', 'Agendado', 'text-amber-800'],
  ])('shows %s as written text with the requested color', (status, text, tone) => {
    render(<PeopleStatus status={status}>{text}</PeopleStatus>);
    expect(screen.getByText(text)).toHaveClass(tone);
  });
});
