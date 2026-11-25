import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AttentionPanel } from './ShiftCenterLive';

afterEach(cleanup);
const renderPanel = props => render(<MemoryRouter><AttentionPanel items={[]} loading={false} {...props} /></MemoryRouter>);

describe('Atenção agora', () => {
  it('só mostra "Tudo em ordem" depois de conferir todas as fontes', () => {
    renderPanel({ loading: true });
    expect(screen.queryByText(/Tudo em ordem/)).not.toBeInTheDocument();
    cleanup();
    renderPanel();
    expect(screen.getByText(/Tudo em ordem/)).toBeInTheDocument();
  });
  it('fonte com falha aparece como não conferida, nunca como ausência de problema', () => {
    renderPanel({ unchecked: ['máquinas', 'peças paradas'] });
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível conferir agora: máquinas, peças paradas');
    expect(screen.queryByText(/Tudo em ordem/)).not.toBeInTheDocument();
  });
});
