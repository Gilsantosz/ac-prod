import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  ClientLotHierarchy,
  ProductionRouteFlow,
  StageProgressGrid,
} from '@/components/lot-tracking/LotTrackingCards';

const stages = [
  {
    stage_code: 'cut',
    stage_label: 'Corte',
    required_pieces: 10,
    completed_pieces: 10,
    progress_percent: 100,
    remaining_pieces: 0,
  },
  {
    stage_code: 'drill',
    stage_label: 'Furação',
    required_pieces: 10,
    completed_pieces: 4,
    progress_percent: 40,
    remaining_pieces: 6,
  },
];

const clientLots = [
  {
    lot_id: 'lot-1',
    lot_code: '940001',
    customer_name: 'Cliente Teste',
    total_pieces: 10,
    stages,
  },
  {
    lot_id: 'lot-2',
    lot_code: '940002',
    customer_name: 'Cliente Teste',
    total_pieces: 10,
    stages,
  },
];

function MultiLotHarness() {
  const [expandedLotIds, setExpandedLotIds] = useState([]);

  return (
    <ClientLotHierarchy
      clientLots={clientLots}
      selectedLotIds={expandedLotIds}
      onSelect={(lot) => setExpandedLotIds((current) =>
        current.includes(lot.lot_id)
          ? current.filter((id) => id !== lot.lot_id)
          : [...current, lot.lot_id]
      )}
      renderDetailPanel={(lot) => (
        <div data-testid={`detail-${lot.lot_id}`}>Detalhe {lot.lot_code}</div>
      )}
    />
  );
}

describe('LotTrackingCards', () => {
  it('mantém mais de um lote aberto e fecha somente o lote clicado', async () => {
    const user = userEvent.setup();
    render(<MultiLotHarness />);

    await user.click(screen.getByRole('button', { name: /940001/i }));
    expect(screen.getByTestId('detail-lot-1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /940002/i }));
    expect(screen.getByTestId('detail-lot-1')).toBeInTheDocument();
    expect(screen.getByTestId('detail-lot-2')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /940001/i }));
    expect(screen.queryByTestId('detail-lot-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('detail-lot-2')).toBeInTheDocument();
  });

  it('repete lote, quantidades e barras dentro de cada pedido antes de abrir detalhes', () => {
    render(<ClientLotHierarchy generalLotCode="16065" clientLots={clientLots.map(lot => ({ ...lot, progress_percent: 70 }))} />);
    for (const lot of clientLots) {
      const card = within(document.getElementById(`client-lot-card-${lot.lot_id}`));
      expect(card.getByText('Lote 16065')).toBeVisible();
      expect(card.getByText('4/10')).toBeVisible();
      expect(card.getByRole('progressbar', { name: 'Furação' })).toHaveAttribute('aria-valuenow', '40');
      expect(card.getByRole('progressbar', { name: `Produção do pedido ${lot.lot_code}` })).toHaveAttribute('aria-valuenow', '70');
    }
  });

  it('diferencia célula sem peças previstas de coleta opcional ainda sem baixas', () => {
    render(<StageProgressGrid compact stages={[
      { stage_code: 'cnc', stage_label: 'Usinagem CNC', required_pieces: 0, completed_pieces: 0, progress_percent: 100 },
      { stage_code: 'packaging', stage_label: 'Embalagem', required_pieces: 8, completed_pieces: 0, progress_percent: 0, traceable_collection_required: false },
    ]} />);
    expect(screen.getByText('Não se aplica')).toBeVisible();
    expect(screen.queryByRole('progressbar', { name: 'Usinagem CNC' })).toBeNull();
    expect(screen.getByText('Coleta opcional')).toBeVisible();
    expect(screen.getByRole('progressbar', { name: 'Embalagem' })).toHaveAttribute('aria-valuenow', '0');
  });

  it('exibe Furação como etapa produtiva rastreável', () => {
    render(<StageProgressGrid stages={stages} />);

    expect(screen.getByText('Furação')).toBeInTheDocument();
    expect(screen.getByText('4/10')).toBeInTheDocument();
    expect(screen.getByText('40.0%')).toBeInTheDocument();
  });

  it('identifica o total operacional como concluído sem atribuir baixas externas a coletas físicas', () => {
    render(<ProductionRouteFlow stages={[
      { stage_code: 'cut', stage_label: 'Corte', stage_order: 1, required_pieces: 2103, completed_pieces: 2096 },
      { stage_code: 'edge', stage_label: 'Borda', stage_order: 2, required_pieces: 2103, completed_pieces: 273 },
      { stage_code: 'joinery', stage_label: 'Marcenaria', stage_order: 3, required_pieces: 12, completed_pieces: 3, traceable_collection_required: false, manual_quantity: 3 },
    ]} />);
    expect(screen.getByText('2096/2103 concluídas')).toBeInTheDocument();
    expect(screen.getByText('273/2103 concluídas')).toBeInTheDocument();
    expect(screen.getByText(/coletas registradas, baixas externas confirmadas e volumes manuais permitidos/)).toBeInTheDocument();
    expect(screen.getByText('3 pçs informadas')).toBeInTheDocument();
    expect(screen.queryByText(/\d+\/\d+ coletadas/)).not.toBeInTheDocument();
  });
});
