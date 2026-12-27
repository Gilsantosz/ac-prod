import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import PeopleRecordEditor from './PeopleRecordEditor';

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'sector', cells: [] }) }));
vi.mock('./PeopleResourceSelector', () => ({ default: () => <span>Capacidade compartilhada da célula</span> }));
vi.mock('@/lib/capacityEngineService', () => ({
  // Corte tem máquina configurada no motor; ADM não tem máquinas.
  fetchCapacitySetupState: async () => ({ machines: [
    { cell_name: 'Corte ', configured: true, active: true },
    { cell_name: 'Bordo', configured: false, active: false },
  ] }),
}));

const data = {
  employees: [{ id: 'a', name: 'Ana' }],
  employments: [{ id: 'ea', employee_id: 'a', status: 'active' }],
  cells: [{ id: 'c', name: 'Corte' }, { id: 'adm', name: 'ADM' }, { id: 'b', name: 'Bordo' }],
};
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('alocação nas células da página Capacidade', () => {
  it('não cria alocação numa célula com máquinas no motor e leva à escala da Capacidade', async () => {
    const command = vi.fn().mockResolvedValue({});
    render(<PeopleRecordEditor entity="allocation" workspace={{ data, command }} onClose={vi.fn()} />);
    fill('Colaborador e vínculo *', 'ea'); fill('Célula *', 'c'); fill('Turno *', '1º Turno'); fill('Vigente desde *', '2026-12-14');
    const link = await screen.findByRole('link', { name: 'Abrir a escala na Capacidade' });
    expect(link).toHaveAttribute('href', '/capacidade-turno?aba=configurar&sector=sector');
    fireEvent.submit(screen.getByRole('button', { name: 'Salvar cadastro' }).closest('form'));
    expect(await screen.findByText('A escala da célula Corte é feita na página Capacidade.')).toBeInTheDocument();
    expect(command).not.toHaveBeenCalled();
  });

  it('continua criando alocação nas células sem máquinas no motor', async () => {
    const command = vi.fn().mockResolvedValue({}), close = vi.fn();
    render(<PeopleRecordEditor entity="allocation" workspace={{ data, command }} onClose={close} />);
    fill('Colaborador e vínculo *', 'ea'); fill('Célula *', 'adm'); fill('Turno *', '1º Turno'); fill('Vigente desde *', '2026-12-14');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Abrir a escala na Capacidade' })).toBeNull());
    fireEvent.submit(screen.getByRole('button', { name: 'Salvar cadastro' }).closest('form'));
    await waitFor(() => expect(command).toHaveBeenCalledOnce());
    expect(command.mock.calls[0][0]).toMatchObject({ entity: 'allocation', payload: { cell_id: 'adm' } });
  });

  it('deixa ajustar (por exemplo, encerrar) uma alocação antiga mesmo numa célula do motor', async () => {
    const command = vi.fn().mockResolvedValue({});
    render(<PeopleRecordEditor entity="allocation" record={{ id: 'old', employment_id: 'ea', cell_id: 'c', shift: '1º Turno', valid_from: '2026-01-01', allocation_fraction: 1, revision: 1 }} workspace={{ data, command }} onClose={vi.fn()} />);
    fill('Último dia de vigência', '2026-12-13');
    fireEvent.submit(screen.getByRole('button', { name: 'Salvar cadastro' }).closest('form'));
    await waitFor(() => expect(command).toHaveBeenCalledOnce());
  });
});
