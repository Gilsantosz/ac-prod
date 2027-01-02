import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import CollectionFullscreenKiosk from '../CollectionFullscreenKiosk';

// Mock dependencies that rely on router or external state
vi.mock('@/components/traceability/TraceabilityScannerPanel', () => ({
  default: () => <div data-testid="mock-scanner-panel">Painel de Bipagem</div>
}));

vi.mock('@/components/collection/CollectionRecentReadsPanel', () => ({
  default: ({ realtimeEnabled, periodicReconciliationEnabled, refetchOnMount }) => (
    <div
      data-testid="mock-recent-reads-panel"
      data-realtime-enabled={String(realtimeEnabled)}
      data-periodic-reconciliation-enabled={String(periodicReconciliationEnabled)}
      data-refetch-on-mount={String(refetchOnMount)}
    >
      Histórico Recente
    </div>
  ),
}));

vi.mock('@/components/collection/ActiveDowntimeBanner', () => ({
  default: () => <div data-testid="mock-active-downtime-banner">Parada Ativa Banner</div>
}));

describe('CollectionFullscreenKiosk Component', () => {
  beforeEach(() => localStorage.clear());
  const defaultProps = {
    open: true,
    onClose: vi.fn(),
    cellName: 'Bordo',
    machine: { id: 'm1', name: 'Coladeira SCM' },
    shift: '1º Turno',
    operator: 'Pedro',
    operatorId: 'op1',
    mode: 'scanner',
    setMode: vi.fn(),
    handleRead: vi.fn(),
    feedback: {
      order: { customer_name: 'Cliente Exemplo LTDA' }
    },
    cellStats: {
      expected: 120,
      approved: 85,
      rejected: 3,
      pending: 32,
      shiftProduced: 10,
      shiftApproved: 7,
      shiftRejected: 1,
      shiftBlocked: 2,
    },
    currentGeneralLot: {
      general_lot_code: '26072640',
      progress_percent: 70.83,
    },
    currentClientLotCode: 'LOTE-CLI-001',
    currentCustomerName: 'Cliente Exemplo LTDA',
    currentLoad: { code: '158204', text: null },
    currentClientLotProgress: 42.5,
    activeDowntime: null,
    refetchActiveDowntime: vi.fn(),
    refreshData: vi.fn(),
    onOpenDowntime: vi.fn(),
    selectedPiece: null,
    onSelectPiece: vi.fn(),
    handleOpenRejectModal: vi.fn(),
    handleOpenReadingOccurrence: vi.fn(),
    handleOpenTraceabilityDrawer: vi.fn(),
    refreshReadsSignal: 0,
  };

  it('não renderiza quando open é false', () => {
    render(<CollectionFullscreenKiosk {...defaultProps} open={false} />);
    expect(screen.queryByTestId('collection-fullscreen-kiosk')).not.toBeInTheDocument();
  });

  it('renderiza o modo kiosk em tela cheia com lotes e KPIs operacionais', () => {
    render(<CollectionFullscreenKiosk {...defaultProps} />);

    // Kiosk Container
    expect(screen.getByTestId('collection-fullscreen-kiosk')).toBeInTheDocument();

    // Durante a bipagem ficam expostos lote, pedido (com o cliente) e carga.
    const identity = screen.getByRole('region', { name: 'Lote, pedido e carga em coleta' });
    expect(within(identity).getByRole('group', { name: 'Lote geral' })).toHaveTextContent('26072640');
    expect(within(identity).getByRole('group', { name: 'Pedido' })).toHaveTextContent('LOTE-CLI-001Cliente Exemplo LTDA');
    expect(within(identity).getByRole('group', { name: 'Carga' })).toHaveTextContent('158204');
    expect(screen.queryByText('Previsto')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Indicadores' }));
    const banner = within(screen.getByTestId('collection-lot-banner'));
    expect(banner.getByText('Cliente Exemplo LTDA')).toBeInTheDocument();
    expect(banner.getByText('158204')).toBeInTheDocument();
    expect(screen.getByText('42,5%')).toBeInTheDocument();

    // Os mesmos KPIs estão disponíveis sob demanda.
    expect(screen.getByText('Lote em coleta')).toBeInTheDocument();
    expect(screen.getByText('Previsto')).toBeInTheDocument();
    expect(screen.getByText('Aprovado')).toBeInTheDocument();
    expect(screen.getByText('Reprovado')).toBeInTheDocument();
    expect(screen.getByText('Pendente')).toBeInTheDocument();
    expect(screen.getByText('120')).toBeInTheDocument();
    expect(screen.getByText('85')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('32')).toBeInTheDocument();

    // KPIs do turno entram como bloco adicional
    expect(screen.getByText('Turno da estação')).toBeInTheDocument();
    expect(screen.getByText('Produção no turno')).toBeInTheDocument();
    expect(screen.getByText('Aprovadas')).toBeInTheDocument();
    expect(screen.getByText('Reprovadas')).toBeInTheDocument();
    expect(screen.getByText('Bloqueadas')).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();

    // Painéis de coleta e histórico recente
    expect(screen.getByTestId('mock-scanner-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('mock-recent-reads-panel')).not.toBeInTheDocument();
  });

  it('renderiza como overlay no body e bloqueia a rolagem da página de trás', () => {
    document.body.style.overflow = 'auto';
    document.documentElement.style.overflow = 'auto';

    const { unmount } = render(<CollectionFullscreenKiosk {...defaultProps} />);
    const kiosk = screen.getByTestId('collection-fullscreen-kiosk');

    expect(kiosk.parentElement).toBe(document.body);
    expect(kiosk).toHaveClass('z-[9999]');
    expect(kiosk).toHaveClass('h-[100dvh]');
    expect(kiosk).toHaveClass('w-[100dvw]');
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.documentElement.style.overflow).toBe('hidden');

    unmount();

    expect(document.body.style.overflow).toBe('auto');
    expect(document.documentElement.style.overflow).toBe('auto');
  });

  it('calcula o atendimento do pedido no modo foco quando o progresso não veio pronto', () => {
    render(
      <CollectionFullscreenKiosk
        {...defaultProps}
        currentGeneralLot={{ general_lot_code: '15587' }}
        currentClientLotCode="143352"
        currentClientLotProgress={null}
        cellStats={{
          ...defaultProps.cellStats,
          expected: 2113,
          approved: 476,
        }}
      />
    );

    expect(screen.getByText('143352')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Indicadores' }));
    expect(within(screen.getByTestId('collection-lot-banner')).getByText('22,5%')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Lote nesta célula' })).toHaveAttribute('aria-valuenow', '23');
    expect(screen.getByText('476 de 2.113 peças aprovadas · faltam 32')).toBeInTheDocument();
  });

  it('permite abrir o modal de parada e fechar o modo kiosk', () => {
    render(<CollectionFullscreenKiosk {...defaultProps} />);

    // Registrar Parada
    const downtimeBtn = screen.getByRole('button', { name: /Parada/i });
    fireEvent.click(downtimeBtn);
    expect(defaultProps.onOpenDowntime).toHaveBeenCalledTimes(1);

    // Sair Tela Cheia
    const closeBtn = screen.getByRole('button', { name: /Sair do foco/i });
    fireEvent.click(closeBtn);
    expect(defaultProps.onClose).toHaveBeenCalledTimes(1);
  });

  it('mantém o histórico do modo foco sem assinatura realtime quando solicitado', () => {
    render(<CollectionFullscreenKiosk
      {...defaultProps}
      realtimeEnabled={false}
      periodicReconciliationEnabled={false}
    />);

    fireEvent.click(screen.getByRole('button', { name: 'Histórico' }));
    expect(screen.getByTestId('mock-recent-reads-panel'))
      .toHaveAttribute('data-realtime-enabled', 'false');
    expect(screen.getByTestId('mock-recent-reads-panel'))
      .toHaveAttribute('data-periodic-reconciliation-enabled', 'false');
    expect(screen.getByTestId('mock-recent-reads-panel'))
      .toHaveAttribute('data-refetch-on-mount', 'false');
  });

  it('não mistura o cliente da leitura anterior quando o contexto autoritativo não tem cliente', () => {
    render(<CollectionFullscreenKiosk
      {...defaultProps}
      currentClientLotCode="LOTE-CLI-NOVO"
      currentCustomerName={null}
      feedback={{ order: { customer_name: 'Cliente do lote anterior' } }}
    />);

    expect(screen.getByText('LOTE-CLI-NOVO')).toBeInTheDocument();
    expect(screen.queryByText('Cliente do lote anterior')).not.toBeInTheDocument();
  });

  it('mantém indicadores e leituras na tela só quando o usuário pede, e lembra a escolha no aparelho', () => {
    const { unmount } = render(<CollectionFullscreenKiosk {...defaultProps} />);
    const panel = () => screen.queryByRole('complementary', { name: 'Indicadores e últimas leituras' });
    expect(panel()).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Indicadores' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Indicadores da coleta' })).getByRole('button', { name: 'Manter na tela' }));
    expect(screen.queryByRole('dialog', { name: 'Indicadores da coleta' })).not.toBeInTheDocument();
    expect(within(panel()).getByText('Lote em coleta')).toBeInTheDocument();
    expect(within(panel()).getByText('Turno da estação')).toBeInTheDocument();
    expect(within(panel()).getByTestId('mock-recent-reads-panel')).toHaveAttribute('data-refetch-on-mount', 'false');
    unmount();

    render(<CollectionFullscreenKiosk {...defaultProps} />);
    expect(panel()).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tirar da tela' }));
    expect(panel()).not.toBeInTheDocument();
  });

  it('oferece a consulta de peças no topo somente a quem pode consultar', () => {
    const onOpenPieceSearch = vi.fn();
    const { rerender } = render(<CollectionFullscreenKiosk {...defaultProps} />);
    expect(screen.queryByRole('button', { name: 'Consultar peça' })).not.toBeInTheDocument();
    rerender(<CollectionFullscreenKiosk {...defaultProps} onOpenPieceSearch={onOpenPieceSearch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Consultar peça' }));
    expect(onOpenPieceSearch).toHaveBeenCalledTimes(1);
  });

  it('não inventa percentual quando o lote ainda não tem previsto nem turno confirmado', () => {
    render(<CollectionFullscreenKiosk {...defaultProps} currentClientLotProgress={null}
      cellStats={{ expected: '—', approved: 0, pending: '—', shiftApproved: '—' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Indicadores' }));
    expect(screen.queryByRole('progressbar', { name: 'Lote nesta célula' })).not.toBeInTheDocument();
    expect(screen.getByText('Indicadores do turno aguardando confirmação do servidor.')).toBeInTheDocument();
  });
});
