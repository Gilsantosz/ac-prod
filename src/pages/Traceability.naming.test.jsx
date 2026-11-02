import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Traceability from './Traceability';
import { activeAppRoutes, getRouteAccess } from '@/config/appRoutes';
import { NAVIGATION_TOPICS } from '@/lib/assistant/assistantEngine';

vi.mock('@/hooks/useTraceability', () => ({
  useTraceability: () => ({
    stats: { total: 0, blocked: 0, late: 0, completed: 0 },
    lots: { data: [], isFetching: false, isError: false, dataUpdatedAt: 0 },
    refetch: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@/components/traceability/LotKanban', () => ({ default: () => <div>Quadro de lotes</div> }));
vi.mock('@/components/traceability/LotSearch', () => ({ default: () => <div>Consulta de lotes</div> }));
vi.mock('@/components/traceability/LotTimeline', () => ({ default: () => <div>Histórico de lotes</div> }));
vi.mock('@/components/traceability/UpdateKpiModal', () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove('dark');
});

describe('Nome Kanban com rotas e acesso preservados', () => {
  it('usa Kanban no menu, hub e catálogo de navegação sem mudar a permissão', () => {
    const route = activeAppRoutes.find(item => item.path === '/rastreabilidade');
    expect(route).toMatchObject({ label: 'Kanban', permission: 'view_traceability', showInSidebar: true, showInDashboardHub: true });
    expect(getRouteAccess('/rastreabilidade')).toMatchObject({ viewPermission: 'view_traceability' });
    expect(NAVIGATION_TOPICS.find(item => item.path === '/rastreabilidade')).toMatchObject({ label: 'Kanban' });
  });

  it.each(['light', 'dark'])('mostra o título Kanban no tema %s e mantém a aba inicial', theme => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    render(<MemoryRouter initialEntries={['/rastreabilidade']}><Traceability /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Kanban', exact: true })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Kanban', exact: true })).toHaveAttribute('data-state', 'active');
    expect(screen.queryByText('Rastreabilidade Geral')).not.toBeInTheDocument();
    expect(screen.getByText('Fim do Kanban')).toBeInTheDocument();
    expect(document.documentElement.classList.contains('dark')).toBe(theme === 'dark');
  });

  it.each([['search', 'Buscar'], ['timeline', 'Histórico']])('preserva o favorito com tab=%s', (tab, label) => {
    render(<MemoryRouter initialEntries={[`/rastreabilidade?tab=${tab}`]}><Traceability /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: tab === 'search' ? 'Buscar' : 'Kanban', exact: true })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: label, exact: true })).toHaveAttribute('data-state', 'active');
  });
});
