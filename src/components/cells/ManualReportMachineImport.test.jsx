import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import ManualReportMachineImport from './ManualReportMachineImport';

const cells = [{ id: 'bordo', name: 'Bordo' }, { id: 'usi', name: 'Usinagem CNC' }];
describe('máquinas do relatório manual na tela de células', () => {
  it('cadastra só as máquinas que faltam e escolhidas, cada uma na sua célula', async () => {
    const createMachine = vi.fn(async () => ({})), onCreated = vi.fn();
    render(<ManualReportMachineImport cells={cells} machines={[{ id: 'h1', name: 'Homag 1', cell_name: 'Bordo' }]} canEdit createMachine={createMachine} onCreated={onCreated} />);
    expect(screen.getByLabelText('Cadastrar Homag 1 em Bordo')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Cadastrar Rover A em Usinagem CNC'));
    const total = 13 - 1 - 1;
    fireEvent.click(screen.getByRole('button', { name: `Cadastrar ${total} selecionadas` }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(createMachine).toHaveBeenCalledTimes(total);
    expect(createMachine).toHaveBeenCalledWith({ name: 'Stefani', cell_name: 'Bordo', metric_unit: 'metros', active: true });
    expect(createMachine).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'Rover A' }));
    expect(createMachine).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'Homag 1' }));
  });

  it('sem permissão mostra a lista sem botão de cadastro', () => {
    render(<ManualReportMachineImport cells={cells} machines={[{ id: 'h1', name: 'Homag 1', cell_name: 'Bordo' }]} canEdit={false} createMachine={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /Cadastrar/ })).toBeNull();
    expect(screen.getByText(/ainda não estão no cadastro/)).toBeVisible();
  });

  it('setor que não tem as máquinas do LSM não recebe a sugestão', () => {
    const { container } = render(<ManualReportMachineImport cells={[{ id: 'c', name: 'Coladeira' }]} machines={[{ id: 'x', name: 'Coladeira 01', cell_name: 'Coladeira' }]} canEdit createMachine={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
