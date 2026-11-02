import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import PeopleConfiguration from './PeopleConfiguration';
const workspaceHook = vi.hoisted(() => vi.fn(() => ({})));
vi.mock('@/hooks/usePeopleWorkspace', () => ({ usePeopleWorkspace: workspaceHook }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'lsm', name: 'LSM', generation: 1 }) }));
vi.mock('./PeopleRecordEditor', () => ({ default: () => <div>Editor autorizado</div> }));
vi.mock('./PeopleShared', () => ({
  PeopleScope: ({ component: Component }) => <Component />,
  PeoplePanel: ({ title, children, actions }) => <section><h2>{title}</h2>{actions}{children}</section>,
  PeopleTable: ({ rows, columns, empty }) => <table><tbody>{rows.length ? rows.map(row => <tr key={row.id}>{columns.map(column => <td key={column.key}>{column.render ? column.render(row) : row[column.key]}</td>)}</tr>) : <tr><td>{empty}</td></tr>}</tbody></table>,
  PeopleStatus: ({ status }) => <span>{status}</span>,
  Notice: ({ title, text, children }) => <aside>{title}{text}{children}</aside>,
}));
const data = { permissions: { manage_hr_records: true, manage_schedules: true }, employers: [
  { id: 'a', name: 'Indústria Matriz', establishment_name: 'Unidade A', corporate_registration: '00.000.000/0001-00' },
  { id: 'b', name: 'Oficina Secundária', establishment_name: 'Unidade B', corporate_registration: '00.000.000/0002-00' },
], calendars: [], skills: [], employee_skills: [] };
describe('people reference configuration', () => {
  it('filters the employer registry by document or accent-insensitive name and unit', () => {
    render(<PeopleConfiguration workspace={{ data }} />);
    fireEvent.change(screen.getByLabelText('Buscar referências de pessoas'), { target: { value: 'industria' } });
    expect(screen.getByText('Indústria Matriz')).toBeInTheDocument();
    expect(screen.queryByText('Oficina Secundária')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Buscar referências de pessoas'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Filtrar empregadores por unidade'), { target: { value: 'b' } });
    expect(screen.getByText('Oficina Secundária')).toBeInTheDocument();
    expect(screen.queryByText('Indústria Matriz')).not.toBeInTheDocument();
    expect(workspaceHook).toHaveBeenCalledWith(expect.objectContaining({ enabled: false, goals: false, capacity: false }));
  });
  it('preserves read-only access without exposing registration actions', () => {
    render(<PeopleConfiguration workspace={{ data: { ...data, permissions: {} } }} />);
    expect(screen.getByText('Indústria Matriz')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Novo empregador' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar empregador' })).not.toBeInTheDocument();
  });
});
