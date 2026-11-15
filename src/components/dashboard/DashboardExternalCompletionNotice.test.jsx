import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import DashboardExternalCompletionNotice from './DashboardExternalCompletionNotice';

const period = { from: '2026-10-18', to: '2026-10-18' };
const entry = { date: period.from, cell: 'Bordo', metric_unit: 'meters', pieces_quantity: 1797, produced: 1623.94597, unmeasured_pieces: 892 };
const metrics = {
  entries: [entry], warnings: ['Crédito manual sem identidade da peça não foi somado.'],
  cutting: [{ date: period.from, cell: 'Corte', material: 'MDF Branco', thickness_mm: 18, sheet_width_mm: 2750, sheet_height_mm: 1850,
    pieces_quantity: 2096, area_m2: 206.75, area_known_pieces: 2096, sheet_equivalents: 40.63882, sheet_known_pieces: 2096 }],
};
describe('origem e medição das conclusões por CSV no painel', () => {
  it('começa compacto e permite expandir e recolher os detalhes', () => {
    render(<DashboardExternalCompletionNotice metrics={metrics} period={period} />);
    const summary = screen.getByText('Informações das baixas confirmadas');
    const disclosure = summary.closest('details');
    const explanation = screen.getByText(/Os cards e gráficos somam/);
    expect(disclosure).not.toHaveAttribute('open');
    expect(explanation).not.toBeVisible();
    fireEvent.click(summary);
    expect(disclosure).toHaveAttribute('open');
    expect(explanation).toBeVisible();
    fireEvent.click(summary);
    expect(disclosure).not.toHaveAttribute('open');
  });
  it('informa a cobertura B1, chapas equivalentes e sobra sem chamá-las de consumo real', () => {
    render(<DashboardExternalCompletionNotice metrics={metrics} period={period} filters={{ cell: 'all', shift: 'all' }} />);
    fireEvent.click(screen.getByText('Informações das baixas confirmadas'));
    expect(screen.getByText(/905 de 1.797 peças com desenho medido/)).toBeInTheDocument();
    expect(screen.getByText(/892 peças sem desenho ou sem B1 contam 0 m/)).toBeInTheDocument();
    fireEvent.click(screen.getByText(/Corte: área das peças/));
    expect(screen.getByText('206,75 m²')).toBeInTheDocument();
    expect(screen.getByText(/não é o consumo real/)).toBeInTheDocument();
    expect(screen.getByText(/2.750 × 1.850 mm quando o PCP não informa/)).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Chapas equivalentes' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Chapas inteiras e sobra' })).toBeInTheDocument();
    expect(screen.getAllByText(/Sobra: /).length).toBeGreaterThan(0);
  });
  it('respeita célula/período/turno nos detalhes sem expor volume fora do recorte', () => {
    render(<DashboardExternalCompletionNotice metrics={metrics} period={period} filters={{ cell: 'Bordo', shift: '1º Turno' }} />);
    expect(screen.getByText(/O turno selecionado exclui/)).toBeInTheDocument();
    expect(screen.queryByText('MDF Branco')).not.toBeInTheDocument();
    expect(screen.queryByText(/905 de 1.797/)).not.toBeInTheDocument();
  });
  it('não interpreta área ou formato ausente como zero chapas', () => {
    const absent = { entries: [{ ...entry, cell: 'Corte' }], warnings: [], cutting: [{ date: period.from, cell: 'Corte', pieces_quantity: 8, area_m2: null,
      area_known_pieces: 0, sheet_equivalents: null, sheet_known_pieces: 0 }] };
    render(<DashboardExternalCompletionNotice metrics={absent} period={period} />);
    expect(screen.getByText('Formato da chapa não identificado')).toBeInTheDocument();
    // Sem área conhecida: área, chapas equivalentes e sobra ficam "A medir", nunca zero.
    expect(screen.getAllByText('A medir')).toHaveLength(3);
    expect(screen.queryByText(/inteira\(s\)/)).not.toBeInTheDocument();
  });
  it('falha de consulta aparece como indisponibilidade explícita', () => {
    render(<DashboardExternalCompletionNotice period={period} error />);
    expect(screen.getByRole('alert')).toHaveTextContent('percentuais consolidados estão suspensos');
  });
  it('o denominador B1 inclui grupos sem qualquer desenho medido, mesmo sem linha de metros', () => {
    render(<DashboardExternalCompletionNotice metrics={{ entries: [
      { ...entry, metric_unit: 'pieces', process_step: 'edge', pieces_quantity: 10, edge_known_pieces: 10 },
      { ...entry, metric_unit: 'pieces', process_step: 'edge', pieces_quantity: 8, edge_known_pieces: 0 },
      { ...entry, pieces_quantity: 10, unmeasured_pieces: 0 },
    ], warnings: [], cutting: [] }} period={period} />);
    expect(screen.getByText(/10 de 18 peças com desenho medido/)).toBeInTheDocument();
    expect(screen.getByText(/8 peças sem desenho ou sem B1 contam 0 m/)).toBeInTheDocument();
  });
  it('sem linha de metros, a cobertura B1 mostra 0 de N e a regra de 0 m da peça sem B1', () => {
    render(<DashboardExternalCompletionNotice metrics={{ entries: [
      { ...entry, metric_unit: 'pieces', process_step: 'edge', pieces_quantity: 8, edge_known_pieces: 0 },
    ], warnings: [], cutting: [] }} period={period} />);
    expect(screen.getByText(/0 de 8 peças com desenho medido/)).toBeInTheDocument();
    expect(screen.getByText(/8 peças sem desenho ou sem B1 contam 0 m até o desenho com B1 ser conferido/)).toBeInTheDocument();
  });
});
