import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render as renderUi, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const typed = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/manualDailyReportService', () => ({ fetchTypedReportMachines: typed }));
import ManualReportMachineImport from './ManualReportMachineImport';

const render = (ui) => renderUi(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
beforeEach(() => { typed.mockReset(); typed.mockResolvedValue([]); });
const cells = [{ id: 'bordo', name: 'Bordo' }, { id: 'usi', name: 'Usinagem CNC' }];
describe('máquinas do relatório manual na tela de células', () => {
  it('cadastra só as máquinas que faltam e escolhidas, cada uma na sua célula', async () => {
    const createMachine = vi.fn(async () => ({})), onCreated = vi.fn();
    render(<ManualReportMachineImport cells={cells} machines={[{ id: 'h1', name: 'Homag 1', cell_name: 'Bordo' }]} canEdit createMachine={createMachine} onCreated={onCreated} />);
    // A que já está no cadastro não fica misturada com as que faltam.
    expect(screen.queryByLabelText('Cadastrar Homag 1 em Bordo')).not.toBeInTheDocument();
    expect(screen.getByText('1 do relatório já está cadastrada')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Cadastrar Rover A em Usinagem CNC'));
    const total = 13 - 1 - 1;
    fireEvent.click(screen.getByRole('button', { name: `Registrar ${total} no cadastro` }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(createMachine).toHaveBeenCalledTimes(total);
    expect(createMachine).toHaveBeenCalledWith({ name: 'Stefani', cell_name: 'Bordo', metric_unit: 'metros', active: true });
    expect(createMachine).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'Rover A' }));
    expect(createMachine).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'Homag 1' }));
  });

  it('sem permissão mostra a lista sem botão de cadastro', () => {
    render(<ManualReportMachineImport cells={cells} machines={[{ id: 'h1', name: 'Homag 1', cell_name: 'Bordo' }]} canEdit={false} createMachine={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /Registrar/ })).toBeNull();
    expect(screen.getByText(/ainda não estão no cadastro/)).toBeVisible();
  });

  it('oferece o posto digitado no relatório manual, também em setor sem a lista fixa', async () => {
    typed.mockResolvedValue([{ cell_name: 'Coladeira', name: 'Coladeira 14', unit: 'meters' }]);
    const createMachine = vi.fn(async () => ({}));
    render(<ManualReportMachineImport cells={[{ id: 'c', name: 'Coladeira' }]} machines={[{ id: 'x', name: 'Coladeira 01', cell_name: 'Coladeira' }]} canEdit createMachine={createMachine} />);
    expect(await screen.findByText(/1 máquina ou posto do relatório manual ainda não está no cadastro/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Registrar 1 no cadastro', hidden: true }));
    await waitFor(() => expect(createMachine).toHaveBeenCalledWith({ name: 'Coladeira 14', cell_name: 'Coladeira', metric_unit: 'metros', active: true }));
  });

  it('setor que não tem as máquinas do LSM não recebe a sugestão', () => {
    const { container } = render(<ManualReportMachineImport cells={[{ id: 'c', name: 'Coladeira' }]} machines={[{ id: 'x', name: 'Coladeira 01', cell_name: 'Coladeira' }]} canEdit createMachine={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
