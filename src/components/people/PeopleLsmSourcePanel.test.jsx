import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PeopleLsmSourcePanel from './PeopleLsmSourcePanel';

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'lsm', cells: [
  { id: 'cut-id', name: 'Corte' }, { id: 'cnc-id', name: 'Usinagem CNC' }, { id: 'edge-id', name: 'Bordo' },
] }) }));
vi.mock('@/hooks/usePeopleLsmSource', () => ({ usePeopleLsmSource: () => ({ data: {
  available: true, metadata: { sheet_count: 1, workbook_revision: 6 }, confirmed_at: '2026-10-12T12:00:00Z',
  data: { capacity: [{ celula: 'Corte', turno: 'Turno 1', equipeminima: 3 },
    { celula: 'Usinagem', turno: 'Turno 2', equipeminima: 4 }, { celula: 'Borda', turno: 'Turno 1', equipeminima: 2 }] },
} }), fetchPeopleLsmSource: vi.fn() }));

describe('original LSM references keep the native cell filter', () => {
  it.each([['Corte', 'Corte'], ['cut-id', 'Corte'], ['Usinagem CNC', 'Usinagem CNC'],
    ['cnc-id', 'Usinagem CNC'], ['Bordo', 'Bordo'], ['edge-id', 'Bordo']])('filters %s through name, UUID and canonical source aliases', (cell, expected) => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><PeopleLsmSourcePanel enabled filters={{ cells: [cell], shifts: [], from: '2026-10-12', to: '2027-01-11' }} /></MemoryRouter></QueryClientProvider>);
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByRole('cell', { name: expected })).toBeInTheDocument();
  });
  it('keeps the original private records hidden when RH access is not enabled', () => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><PeopleLsmSourcePanel enabled={false} filters={{ cells: [], shifts: [] }} /></MemoryRouter></QueryClientProvider>);
    expect(screen.queryByRole('heading', { name: /Base LSM/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
