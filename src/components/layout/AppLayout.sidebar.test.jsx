import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import AppLayout from './AppLayout';
import { sidebarPreferenceKey } from '@/lib/sidebarNavigation.mjs';

const state = vi.hoisted(() => ({ user: null, kiosk: false, logout: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: state.user, logout: state.logout }) }));
vi.mock('@/lib/KioskContext', () => ({ KioskProvider: ({ children }) => children, useKiosk: () => ({ kiosk: state.kiosk }) }));
vi.mock('@/components/ui/LeoLogo', () => ({ default: () => <span aria-hidden="true">Leo</span> }));
vi.mock('@/components/assistant/LeoAssistantChat', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpImportStatus', () => ({ default: () => null }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({
  SectorSwitcher: () => <button type="button" aria-label="Trocar setor">LSM</button>,
}));
vi.mock('@/components/layout/NotificationCenter', () => ({
  default: function MockNotificationCenter({ onNavigate }) {
    const navigate = useNavigate();
    return <button type="button" aria-label="Abrir Alertas MES" onClick={() => { onNavigate?.(); navigate('/alertas-mes'); }}>Notificações</button>;
  },
}));

function Page() {
  const location = useLocation();
  return <section><h1 data-testid="destination">{location.pathname}</h1><button type="button">Fora do menu</button></section>;
}
function app(path = '/') {
  return render(<MemoryRouter initialEntries={[path]}><Routes><Route element={<AppLayout />}><Route path="*" element={<Page />} /></Route></Routes></MemoryRouter>);
}
function setMedia(desktop = true) {
  vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
    matches: query.includes('prefers-color-scheme') ? false : desktop,
    media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
}
const desktopMenu = () => screen.getByRole('complementary', { name: 'Navegação principal' });
const group = name => within(desktopMenu()).getByRole('button', { name, exact: true });
const openDesktop = () => fireEvent.mouseEnter(desktopMenu());
const search = () => within(desktopMenu()).getByRole('searchbox', { name: 'Buscar no menu' });
const expanded = () => expect(screen.getByTestId('desktop-sidebar-slot')).toHaveClass('w-[296px]');
const collapsed = () => expect(screen.getByTestId('desktop-sidebar-slot')).toHaveClass('w-[64px]');

beforeEach(() => {
  state.user = { id: 'admin-1', role: 'admin', name: 'Pessoa de teste', permissions: {} };
  state.kiosk = false; state.logout.mockReset();
  setMedia();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Coleta ocupa a tela inteira', () => {
  it('esconde o menu lateral, deixa a logomarca e abre o menu por ela', async () => {
    const user = userEvent.setup(); app('/coleta');
    expect(screen.queryByTestId('desktop-sidebar-slot')).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Navegação principal' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Abrir menu', exact: true }));
    const menu = within(await screen.findByRole('dialog'));
    await user.type(menu.getByRole('searchbox', { name: 'Buscar no menu' }), 'lotes e pedidos');
    await user.click(menu.getByRole('link', { name: 'Consulta de Lotes e Pedidos', exact: true }));
    expect(screen.getByTestId('destination')).toHaveTextContent('/consulta-pedidos');
    expect(screen.getByTestId('desktop-sidebar-slot')).toBeInTheDocument();
  });
  it('mostra as setas de voltar e avançar em todas as telas', () => {
    for (const path of ['/', '/coleta', '/configuracoes']) {
      app(path);
      expect(screen.getByRole('group', { name: 'Navegar entre as telas visitadas' })).toBeInTheDocument();
      cleanup();
    }
  });
});

describe('menu lateral com grupos, busca e abertura automática', () => {
  it('destaca Alertas MES quando o Dashboard MES está aberto', async () => {
    const user = userEvent.setup(); app('/alertas-mes/dashboard'); openDesktop();
    const menu = within(desktopMenu());
    expect(menu.queryByRole('link', { name: 'Dashboard MES', exact: true })).not.toBeInTheDocument();
    const central = menu.getByRole('link', { name: 'Alertas MES', exact: true });
    expect(central).toHaveAttribute('aria-current', 'page');
    await user.click(central);
    expect(screen.getByTestId('destination')).toHaveTextContent('/alertas-mes');
  });
  it('abre por hover e fecha imediatamente ao navegar, inclusive mantendo o cursor dentro', async () => {
    app(); collapsed(); openDesktop(); expanded();
    fireEvent.click(group('Consultas'));
    expect(group('Consultas')).toHaveAttribute('aria-expanded', 'true'); expanded();
    const link = within(desktopMenu()).getByRole('link', { name: 'Consulta de Lotes e Pedidos', exact: true });
    expect(link).toHaveTextContent('Lotes e pedidos');
    fireEvent.click(link);
    expect(screen.getByTestId('destination')).toHaveTextContent('/consulta-pedidos');
    collapsed();
    expect(group('Consultas')).toHaveAttribute('aria-expanded', 'true');
    fireEvent.mouseEnter(desktopMenu()); collapsed();
    fireEvent.mouseLeave(desktopMenu()); fireEvent.mouseEnter(desktopMenu()); expanded();
    fireEvent.click(within(desktopMenu()).getByRole('link', { name: 'Consulta de Lotes e Pedidos', exact: true }));
    collapsed();
    expect(screen.getByTestId('destination')).toHaveTextContent('/consulta-pedidos');
  });

  it('abre o grupo atual, permite recolhê-lo explicitamente e lembra outros grupos do usuário', () => {
    localStorage.setItem(sidebarPreferenceKey(state.user.id), JSON.stringify({ management: true, operation: false }));
    const view = app('/operadores'); openDesktop();
    expect(group('Pessoas e capacidade')).toHaveAttribute('aria-expanded', 'true');
    expect(group('Gestão')).toHaveAttribute('aria-expanded', 'true');
    expect(group('Operação')).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(group('Pessoas e capacidade'));
    expect(group('Pessoas e capacidade')).toHaveAttribute('aria-expanded', 'false'); expanded();
    fireEvent.click(group('Administração'));
    expect(group('Administração')).toHaveAttribute('aria-expanded', 'true');
    view.unmount(); app('/operadores'); openDesktop();
    expect(group('Pessoas e capacidade')).toHaveAttribute('aria-expanded', 'true');
    expect(group('Administração')).toHaveAttribute('aria-expanded', 'true');
    expect(group('Gestão')).toHaveAttribute('aria-expanded', 'true');
  });

  it('preserva foco e menu aberto quando o filtro da página muda somente a query', async () => {
    function FilterPage() {
      const location = useLocation();
      const navigate = useNavigate();
      const params = new URLSearchParams(location.search);
      return <section><label>Filtrar operadores<input value={params.get('filtro') || ''} onChange={event => {
        const next = new URLSearchParams(location.search);
        next.set('filtro', event.target.value);
        navigate({ pathname: location.pathname, search: next.toString() }, { replace: true });
      }} /></label><output data-testid="page-query">{location.search}</output></section>;
    }
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/operadores?turno=1']}><Routes><Route element={<AppLayout />}><Route path="*" element={<FilterPage />} /></Route></Routes></MemoryRouter>);
    const input = screen.getByRole('textbox', { name: 'Filtrar operadores' });
    await user.click(input);
    openDesktop(); expanded();
    const mainFocus = vi.spyOn(screen.getByTestId('app-content'), 'focus');
    await user.type(input, 'pessoa', { skipClick: true });
    expect(screen.getByTestId('page-query')).toHaveTextContent('?turno=1&filtro=pessoa');
    expect(input).toHaveValue('pessoa');
    expect(input).toHaveFocus();
    expect(mainFocus).not.toHaveBeenCalled();
    expanded();
  });

  it('filtra sem acentos e abre os resultados sem substituir as preferências dos grupos', () => {
    localStorage.setItem(sidebarPreferenceKey(state.user.id), JSON.stringify({ consultation: false, people: false }));
    app(); openDesktop();
    const saved = localStorage.getItem(sidebarPreferenceKey(state.user.id));
    fireEvent.change(search(), { target: { value: 'celulas maquinas metas' } });
    expect(within(desktopMenu()).getByRole('link', { name: 'Capacidade', exact: true })).toBeInTheDocument();
    expect(group('Pessoas e capacidade')).toHaveAttribute('aria-expanded', 'true');
    expect(within(desktopMenu()).queryByRole('link', { name: 'Painéis', exact: true })).toBeNull();
    expect(localStorage.getItem(sidebarPreferenceKey(state.user.id))).toBe(saved);
    fireEvent.mouseLeave(desktopMenu()); expanded();
    fireEvent.click(within(desktopMenu()).getByRole('button', { name: 'Limpar busca do menu' }));
    expect(search()).toHaveValue('');
    expect(group('Pessoas e capacidade')).toHaveAttribute('aria-expanded', 'false');
    expect(localStorage.getItem(sidebarPreferenceKey(state.user.id))).toBe(saved);
  });

  it('mantém a busca autorizada, informa resultado vazio e limpa o texto ao escolher uma página', () => {
    state.user = { id: 'operator-1', role: 'operator', permissions: { view_traceability: true, view_order_consultation: false, view_mes_alerts: false } };
    app(); openDesktop();
    fireEvent.change(search(), { target: { value: 'Consulta de Lotes e Pedidos' } });
    expect(within(desktopMenu()).queryByRole('link', { name: 'Consulta de Lotes e Pedidos', exact: true })).toBeNull();
    expect(within(desktopMenu()).getByText(/nenhum/i)).toBeInTheDocument();
    fireEvent.change(search(), { target: { value: 'Kanban' } });
    fireEvent.click(within(desktopMenu()).getByRole('link', { name: 'Kanban', exact: true }));
    expect(screen.getByTestId('destination')).toHaveTextContent('/rastreabilidade'); collapsed();
    fireEvent.mouseLeave(desktopMenu()); fireEvent.mouseEnter(desktopMenu());
    expect(search()).toHaveValue('');
  });

  it('não aplica preferências ou busca de outra conta após a troca de identidade', () => {
    localStorage.setItem(sidebarPreferenceKey('admin-1'), JSON.stringify({ consultation: true, management: true }));
    localStorage.setItem(sidebarPreferenceKey('admin-2'), JSON.stringify({ consultation: false, management: false }));
    const view = app(); openDesktop();
    fireEvent.change(search(), { target: { value: 'relatorios' } });
    state.user = { ...state.user, id: 'admin-2' };
    view.rerender(<MemoryRouter><Routes><Route element={<AppLayout />}><Route path="*" element={<Page />} /></Route></Routes></MemoryRouter>);
    openDesktop();
    expect(search()).toHaveValue('');
    expect(group('Consultas')).toHaveAttribute('aria-expanded', 'false');
    expect(group('Gestão')).toHaveAttribute('aria-expanded', 'false');
    expect(JSON.parse(localStorage.getItem(sidebarPreferenceKey('admin-1')))).toEqual({ consultation: true, management: true });
  });

  it('fecha ao escolher notificações e mantém o rodapé fora da lista rolável', () => {
    app(); openDesktop();
    const footer = within(desktopMenu()).getByTestId('sidebar-footer');
    expect(footer.closest('nav')).toBeNull();
    fireEvent.click(within(footer).getByRole('button', { name: 'Abrir Alertas MES' }));
    expect(screen.getByTestId('destination')).toHaveTextContent('/alertas-mes'); collapsed();
  });

  it('oferece o tema como switch e permite entrada por teclado no menu', async () => {
    const user = userEvent.setup(); app();
    await user.tab(); expanded();
    const toggle = within(desktopMenu()).getByRole('switch', { name: 'Modo escuro', exact: true });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement).toHaveClass('dark');
  });

  it('usa drawer acessível no celular e fecha após escolher uma página', async () => {
    setMedia(false); app('/operadores');
    expect(screen.queryByRole('complementary', { name: 'Navegação principal' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir menu', exact: true }));
    const dialog = await screen.findByRole('dialog', { name: 'Menu móvel' });
    const operation = within(dialog).getByRole('button', { name: 'Operação', exact: true });
    fireEvent.click(operation);
    fireEvent.click(within(dialog).getByRole('link', { name: 'Reposição', exact: true }));
    expect(screen.getByTestId('destination')).toHaveTextContent('/reposicao');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Menu móvel' })).toBeNull());
  });

  it('limpa a busca com Escape antes de fechar o drawer e devolve o foco ao botão de abertura', async () => {
    const user = userEvent.setup(); setMedia(false); app('/operadores');
    const trigger = screen.getByRole('button', { name: 'Abrir menu', exact: true });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Menu móvel' });
    const input = within(dialog).getByRole('searchbox', { name: 'Buscar no menu' });
    await user.click(input); await user.type(input, 'reposicao');
    await user.keyboard('{Escape}');
    expect(input).toHaveValue('');
    expect(dialog).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Menu móvel' })).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it('mantém o modo TV sem menu ou cabeçalho operacional', () => {
    state.kiosk = true; app();
    expect(screen.queryByRole('complementary', { name: 'Navegação principal' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Abrir menu' })).toBeNull();
    expect(screen.getByTestId('app-content')).toHaveAttribute('data-app-scroll');
  });
});
