import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u', role: 'admin', active: true, permissions: {} } }) }));
vi.mock('@/components/people/PeopleCoverageSummary', () => ({ default: () => null }));
import LotKanban from '../LotKanban';

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const make = (id, stage, extra = {}) => ({ id, lot_code: id, current_stage: stage, status: 'in_progress', production_orders: { customer_name: extra.customer || 'Cliente A' }, pcp_order_load_code: extra.load || '', created_at: new Date().toISOString(), ...extra });
const lots = [
  make('L1', 'imported', { customer: 'Casa Azul', load: '4001' }),
  make('L2', 'imported', { customer: 'Casa Azul', load: '4001' }),
  make('L3', 'cut', { customer: 'Studio Reto', status: 'blocked', blocked_reason: 'Falta de chapa' }),
  make('L4', 'completed', { customer: 'Casa Azul', status: 'completed' }),
];
const byStage = (code) => lots.filter((lot) => lot.current_stage === code);
function renderBoard(overrides = {}) {
  const trace = {
    lots: { data: lots, dataUpdatedAt: 1 },
    lotsByStage: Object.fromEntries(['imported', 'released', 'cut', 'edge', 'drill', 'cnc', 'joinery', 'separation', 'packaging', 'waiting_shipping', 'shipping', 'completed'].map((code) => [code, byStage(code)])),
    advanceLot: { mutate: vi.fn() }, blockLot: { mutate: vi.fn() }, unblockLot: { mutate: vi.fn() },
    ...overrides,
  };
  render(<MemoryRouter><LotKanban trace={trace} /></MemoryRouter>);
  return trace;
}

describe('quadro do Kanban', () => {
  it('mantém as 12 etapas, recolhe as vazias e agrupa por cliente', () => {
    renderBoard();
    const board = screen.getByRole('region', { name: 'Colunas das etapas de produção' });
    expect(board.querySelectorAll('[data-stage]')).toHaveLength(12);
    expect(screen.getByRole('button', { name: 'Liberado: nenhum lote. Mostrar etapas vazias' })).toBeInTheDocument();
    const imported = within(board.querySelector('[data-stage="imported"]'));
    expect(imported.getByRole('button', { name: /Casa Azul/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('4 de 4 lotes')).toBeInTheDocument();
  });

  it('filtra por busca e por bloqueados', async () => {
    const user = userEvent.setup();
    renderBoard();
    await user.type(screen.getByRole('searchbox', { name: 'Buscar no quadro' }), 'studio');
    expect(screen.getByText('1 de 4 lotes')).toBeInTheDocument();
    await user.clear(screen.getByRole('searchbox', { name: 'Buscar no quadro' }));
    await user.click(within(screen.getByRole('group', { name: 'Filtrar lotes' })).getByRole('button', { name: /Bloqueados/ }));
    expect(screen.getByText('1 de 4 lotes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abrir lote L3' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Abrir lote L1' })).not.toBeInTheDocument();
  });

  it('recolhe um grupo e troca o agrupamento', async () => {
    const user = userEvent.setup();
    renderBoard();
    const board = screen.getByRole('region', { name: 'Colunas das etapas de produção' });
    const group = within(board.querySelector('[data-stage="imported"]')).getByRole('button', { name: /Casa Azul/ });
    await user.click(group);
    expect(group).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Abrir lote L1' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Carga' }));
    expect(screen.getByRole('button', { name: /Carga 4001/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sem grupo' }));
    expect(screen.getByRole('button', { name: 'Abrir lote L1' })).toBeInTheDocument();
  });

  it('confirma antes de mover o lote para a próxima etapa', async () => {
    const user = userEvent.setup();
    const trace = renderBoard();
    await user.click(screen.getByRole('button', { name: 'Abrir lote L1' }));
    await user.click(screen.getByRole('button', { name: /Mover para Liberado/ }));
    expect(trace.advanceLot.mutate).not.toHaveBeenCalled();
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText('Mover o lote L1?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Mover para Liberado' }));
    expect(trace.advanceLot.mutate).toHaveBeenCalledWith({ lot: lots[0], targetStage: 'released' });
  });
});
