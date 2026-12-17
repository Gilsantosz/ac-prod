import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const notices = vi.hoisted(() => ({ items: [], calls: [] }));
vi.mock('@/lib/collectionNotices', async (original) => ({
  ...(await original()),
  fetchCollectionNotices: vi.fn(async (token) => { notices.calls.push(token); return notices.items; }),
}));

import CollectionAbsenceNotice from '../CollectionAbsenceNotice';

const session = (extra = {}) => ({ session_id: 'sessao-1', token: 'token-1', name: 'Ana Teste', ...extra });
const renderNotice = (value) => render(<QueryClientProvider client={new QueryClient()}><CollectionAbsenceNotice session={value} /></QueryClientProvider>);

describe('CollectionAbsenceNotice', () => {
  beforeEach(() => { notices.items = []; notices.calls = []; window.sessionStorage.clear(); });

  it('mostra as férias e ausências do operador e some depois de "Entendi"', async () => {
    const user = userEvent.setup();
    notices.items = [
      { id: '1', operator_id: 'o1', operator_name: 'Ana Teste', kind: 'falta_parcial', status: 'confirmada', all_day: false, starts_on: '2026-12-17', ends_on: '2026-12-17', starts_time: '14:30', ends_time: '16:00', current: true, today: '2026-12-17' },
      { id: '2', operator_id: 'o1', operator_name: 'Ana Teste', kind: 'ferias', status: 'previa', all_day: true, starts_on: '2026-12-28', ends_on: '2027-01-08', current: false, today: '2026-12-17' },
    ];
    renderNotice(session());
    expect(await screen.findByRole('region', { name: 'Seus avisos de férias e ausências' })).toBeInTheDocument();
    expect(screen.getByText('Avisos do RH para você')).toBeInTheDocument();
    expect(screen.getByText('17/12, 14:30 às 16:00')).toBeInTheDocument();
    expect(screen.getByText('hoje')).toBeInTheDocument();
    expect(screen.getByText('28/12 a 08/01 (12 dias)')).toBeInTheDocument();
    expect(screen.getByText('começa em 11 dias')).toBeInTheDocument();
    expect(screen.getByText('Em análise')).toBeInTheDocument();
    expect(notices.calls).toEqual(['token-1']);
    await user.click(screen.getByRole('button', { name: 'Entendi' }));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem('lf-collection-notice-seen:sessao-1')).toBe('1');
  });

  it('na coleta em equipe identifica de quem é cada aviso', async () => {
    notices.items = [
      { id: '1', operator_id: 'o1', operator_name: 'Ana Teste', kind: 'folga', status: 'confirmada', all_day: true, starts_on: '2026-12-19', ends_on: '2026-12-19', current: false, today: '2026-12-17' },
      { id: '2', operator_id: 'o2', operator_name: 'Bruno Exemplo', kind: 'ferias', status: 'confirmada', all_day: true, starts_on: '2027-01-05', ends_on: '2027-01-14', current: false, today: '2026-12-17' },
    ];
    renderNotice(session({ team: { id: 'equipe' } }));
    expect(await screen.findByText('Avisos do RH para a equipe')).toBeInTheDocument();
    expect(screen.getByText('· Bruno')).toBeInTheDocument();
  });

  it('não aparece sem avisos nem depois de dispensado na mesma sessão', async () => {
    renderNotice(session());
    await vi.waitFor(() => expect(notices.calls).toHaveLength(1));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    window.sessionStorage.setItem('lf-collection-notice-seen:sessao-2', '1');
    notices.items = [{ id: '1', operator_id: 'o1', kind: 'ferias', status: 'confirmada', all_day: true, starts_on: '2026-12-28', ends_on: '2026-12-30', today: '2026-12-17' }];
    renderNotice(session({ session_id: 'sessao-2' }));
    expect(notices.calls).toHaveLength(1);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });
});
