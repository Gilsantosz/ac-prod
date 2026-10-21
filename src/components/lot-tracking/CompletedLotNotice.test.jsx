import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CompletedLotNotice from './CompletedLotNotice';

describe('acesso ao histórico de produção concluída', () => {
  it('direciona o lote exato ao histórico do PCP preservando caracteres do código', () => {
    render(<MemoryRouter><CompletedLotNotice code="15921 / A&1" /></MemoryRouter>);
    expect(screen.getByRole('status')).toHaveTextContent('Produção do lote 15921 / A&1 concluída');
    const url = new URL(screen.getByRole('link', { name: 'Abrir histórico do PCP' }).href);
    expect(url.pathname).toBe('/pcp');
    expect(url.searchParams.get('tab')).toBe('history');
    expect(url.searchParams.get('historySearch')).toBe('15921 / A&1');
  });
});
