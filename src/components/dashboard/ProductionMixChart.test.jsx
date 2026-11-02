import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import ProductionMixChart from './ProductionMixChart';

describe('participação no volume produzido', () => {
  it('informa a distribuição na unidade recebida e não inventa valores ausentes', () => {
    render(<ProductionMixChart grouped={[{ key: 'Célula A', produced: 75 }, { key: 'Célula B', produced: 25 }, { key: 'A medir', produced: null }]} unitLabel="peças" />);
    const legend = screen.getByRole('list', { name: 'Distribuição de 100 peças por célula' });
    expect(within(legend).getByText('Célula A')).toBeInTheDocument();
    expect(within(legend).getByText('75%')).toBeInTheDocument();
    expect(within(legend).getByText('25%')).toBeInTheDocument();
    expect(within(legend).queryByText('A medir')).not.toBeInTheDocument();
  });

  it('exibe estado vazio quando não há volume medido, sem desenhar participação artificial', () => {
    render(<ProductionMixChart grouped={[{ key: 'Célula A', produced: 0 }, { key: 'Célula B', produced: null }]} unitLabel="m²" />);
    expect(screen.getByText('Sem volume medido no recorte selecionado.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });
  it('permite a legenda percentual da referência sem alterar o total medido', () => {
    render(<ProductionMixChart percentLegend grouped={[{ key: 'Célula A', produced: 75 }, { key: 'Célula B', produced: 25 }]} unitLabel="peças" />);
    const legend = screen.getByRole('list', { name: 'Distribuição de 100 peças por célula' });
    expect(within(legend).getByText('75%')).toBeInTheDocument();
    expect(within(legend).getByText('25%')).toBeInTheDocument();
    expect(legend.querySelector('strong')).toBeNull();
    expect(screen.getByText('100')).toBeInTheDocument();
  });

});
