import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import LotCard from '@/components/traceability/LotCard';
import LotDetailsSheet from '@/components/traceability/LotDetailsSheet';
import { summarizeLot } from '@/components/traceability/kanbanModel';
import { renderWithProviders } from '@/test/utils/renderWithProviders';

const routeProgress = [
  { id: 'cut', step_name: 'cut', total: 30, collected: 0, pending: 30 },
  { id: 'edge', step_name: 'edge', total: 30, collected: 0, pending: 30 },
  { id: 'drill', step_name: 'drill', total: 30, collected: 0, pending: 30 },
  { id: 'cnc', step_name: 'cnc', total: 30, collected: 0, pending: 30 },
  { id: 'joinery', step_name: 'joinery', total: 2, collected: 1, pending: 1 },
];
const baseLot = (overrides = {}) => ({
  id: 'lot-1', lot_code: '143357', current_stage: 'cut', current_step: 'cut', current_cell: 'Corte', status: 'in_progress',
  production_orders: { customer_name: 'Cliente Teste' },
  traceability_progress: { total: 30, completed: 0, pending: 30, percent: 0.82 },
  route_progress: routeProgress,
  ...overrides,
});

function renderSheet(overrides = {}, props = {}) {
  const lot = baseLot(overrides);
  const handlers = { onRequestMove: vi.fn(), onBlock: vi.fn(), onUnblock: vi.fn() };
  renderWithProviders(<LotDetailsSheet lot={lot} summary={summarizeLot(lot)} open onOpenChange={vi.fn()} {...handlers} {...props} />);
  return { lot, ...handlers };
}

describe('LotCard', () => {
  it('mostra o lote compacto com rota em segmentos e abre o painel ao clicar', async () => {
    const onOpen = vi.fn();
    renderWithProviders(<LotCard lot={baseLot({ pcp_order_load_code: '00424614' })} onOpen={onOpen} />);
    expect(screen.getByText('143357')).toBeInTheDocument();
    expect(screen.getByText('Cliente Teste')).toBeInTheDocument();
    expect(screen.getByText('00424614')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Rota: Corte 0 de 30.*Marcenaria 1 de 2/ })).toBeInTheDocument();
    expect(screen.getByText('CNC')).toBeInTheDocument();
    expect(screen.getByText('MARC')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Abrir lote 143357' }));
    expect(onOpen).toHaveBeenCalled();
  });

  it('destaca bloqueio e mostra as etapas no modo detalhado', () => {
    renderWithProviders(<LotCard lot={baseLot({ status: 'blocked' })} detailed showCustomer={false} />);
    expect(screen.getByText('Bloqueado')).toBeInTheDocument();
    expect(screen.queryByText('Cliente Teste')).not.toBeInTheDocument();
    expect(screen.getAllByText('0/30')).toHaveLength(4);
    expect(screen.getByText('1/2')).toBeInTheDocument();
  });
});

describe('LotDetailsSheet', () => {
  it('comunica a base real do percentual e todas as etapas', () => {
    renderSheet();
    expect(screen.getByText(/Etapa atual real: Corte/)).toBeInTheDocument();
    expect(screen.getByText('Base: 1/122 operações confirmadas')).toBeInTheDocument();
    expect(screen.getByText('Conclusões por etapa')).toBeInTheDocument();
    expect(screen.getAllByText('0/30')).toHaveLength(4);
    expect(screen.getByText('Marcenaria')).toBeInTheDocument();
  });

  it('pede a confirmação do movimento e bloqueia com motivo', async () => {
    const user = userEvent.setup();
    const { lot, onRequestMove, onBlock } = renderSheet();
    await user.click(screen.getByRole('button', { name: /Mover para Bordo/ }));
    expect(onRequestMove).toHaveBeenCalledWith(lot, 'edge');
    await user.click(screen.getByRole('button', { name: 'Bloquear lote' }));
    expect(screen.getByRole('button', { name: 'Bloquear' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Falta de material' }));
    await user.click(screen.getByRole('button', { name: 'Bloquear' }));
    expect(onBlock).toHaveBeenCalledWith('Falta de material');
  });

  it('oferece desbloquear e não deixa mover um lote bloqueado', async () => {
    const { onUnblock } = renderSheet({ status: 'blocked', blocked_reason: 'Peça faltando' });
    expect(screen.getByText('Peça faltando')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mover para/ })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Desbloquear lote' }));
    expect(onUnblock).toHaveBeenCalled();
  });

  it('opens the individual order detail with its batch and preserves leading zeroes', () => {
    renderSheet({ lot_code: '00146389', pcp_import_batch_id: 'batch-real', pcp_import_batch: { id: 'batch-real', general_lot_code: '0015921' } }, { canReadOrderDetails: true });
    const href = new URL(screen.getByRole('link', { name: 'Detalhes do pedido' }).getAttribute('href'), 'https://leoflow.net');
    expect(href.pathname).toBe('/integridade-lote');
    expect(href.searchParams.get('batchId')).toBe('batch-real');
    expect(href.searchParams.get('generalLot')).toBe('0015921');
    expect(href.searchParams.get('clientLot')).toBe('00146389');
  });

  it('does not offer order details without permission or guess a missing batch identity', () => {
    renderSheet({ pcp_import_batch_id: 'batch-real' }, { canReadOrderDetails: false });
    expect(screen.queryByRole('link', { name: 'Detalhes do pedido' })).not.toBeInTheDocument();
  });

  it('does not guess a batch that is missing', () => {
    renderSheet({}, { canReadOrderDetails: true });
    expect(screen.queryByRole('link', { name: 'Detalhes do pedido' })).not.toBeInTheDocument();
  });
});

describe('tempo sem leitura no cartão', () => {
  it('só mostra o tempo quando há leitura de coleta', () => {
    const { unmount } = renderWithProviders(<LotCard lot={baseLot({ created_at: '2026-01-01T00:00:00Z' })} />);
    expect(screen.queryByTitle('Tempo desde a última leitura')).not.toBeInTheDocument();
    unmount();
    renderWithProviders(<LotCard lot={baseLot({ latest_reading: { created_at: new Date(Date.now() - 3 * 36e5).toISOString() } })} />);
    expect(screen.getByTitle('Tempo desde a última leitura')).toHaveTextContent('3h');
  });
});
