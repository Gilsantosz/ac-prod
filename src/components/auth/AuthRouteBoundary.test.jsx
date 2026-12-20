import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AuthRouteBoundary from './AuthRouteBoundary';
import Login from '@/pages/Login';
import ProtectedRoute from '@/components/ProtectedRoute';
import { saveSessionNavigation } from '@/lib/sessionNavigation';

const mocks = vi.hoisted(() => ({ auth: {}, login: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/components/auth/ForgotPasswordModal', () => ({ default: () => null }));
vi.mock('@/components/UserNotRegisteredError', () => ({ default: () => <div>Perfil não autorizado</div> }));

function AppRoutes() {
  return <AuthRouteBoundary><Routes>
    <Route path="/login" element={<Login />} />
    <Route path="/forgot-password" element={<input aria-label="E-mail de recuperação" />} />
    <Route element={<ProtectedRoute unauthenticatedElement={<div>Credencial exigida</div>} />}>
      <Route path="/" element={<div>Área protegida</div>} />
      <Route path="/coleta" element={<div>Coleta liberada</div>} />
      <Route path="/relatorios" element={<div>Relatórios liberados</div>} />
    </Route>
  </Routes></AuthRouteBoundary>;
}
const tree = path => <MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>;

beforeEach(() => {
  mocks.login.mockReset();
  mocks.auth = { login: mocks.login, isLoadingAuth: false, authChecked: true, authError: null, isAuthenticated: false, checkUserAuth: vi.fn(), logout: vi.fn(), user: null };
});

describe('formulário de autenticação estável durante recuperação', () => {
  it('conserva uma página privada durante indisponibilidade e oferece nova validação', () => {
    mocks.auth.authError = { type: 'auth_unavailable' };
    const view = render(tree('/relatorios?tab=trend'));
    expect(screen.getByText('Reconectando sua sessão')).toBeInTheDocument();
    expect(screen.queryByText('Relatórios liberados')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Tentar novamente'));
    expect(mocks.auth.checkUserAuth).toHaveBeenCalledTimes(1);
    mocks.auth = { ...mocks.auth, authError: null, isAuthenticated: true, user: { id: 'user', role: 'admin' } };
    view.rerender(tree('/relatorios?tab=trend'));
    expect(screen.getByText('Relatórios liberados')).toBeInTheDocument();
  });

  it('sessão já ativa na entrada pública retorna à última página autorizada', async () => {
    const user = { id: 'user', role: 'admin' };
    saveSessionNavigation(user, '/relatorios?tab=trend');
    mocks.auth = { ...mocks.auth, isAuthenticated: true, user };
    render(tree('/login'));
    expect(await screen.findByText('Relatórios liberados')).toBeInTheDocument();
    expect(mocks.login).not.toHaveBeenCalled();
  });

  it('mantém os campos digitados durante repetidas validações de sessão', () => {
    const view = render(tree('/login'));
    const email = screen.getByLabelText('E-mail Corporativo');
    const password = screen.getByLabelText('Senha');
    fireEvent.change(email, { target: { value: 'embalagem@example.com' } });
    fireEvent.change(password, { target: { value: 'synthetic-password' } });
    email.focus();
    for (let attempt = 0; attempt < 4; attempt++) {
      mocks.auth = { ...mocks.auth, isLoadingAuth: true }; view.rerender(tree('/login'));
      expect(screen.getByLabelText('E-mail Corporativo')).toBe(email);
      expect(email).toHaveFocus();
      mocks.auth = { ...mocks.auth, isLoadingAuth: false, authError: { type: 'auth_unavailable', message: 'Conexão indisponível' } }; view.rerender(tree('/login'));
    }
    expect(email).toHaveValue('embalagem@example.com');
    expect(password).toHaveValue('synthetic-password');
  });

  it('não desmonta o submit em andamento e navega somente após login aceito', async () => {
    let finish;
    mocks.login.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const view = render(tree('/login'));
    const email = screen.getByLabelText('E-mail Corporativo');
    fireEvent.change(email, { target: { value: 'embalagem@example.com' } });
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'synthetic-password' } });
    const button = screen.getByRole('button', { name: 'Entrar no Leo Flow' });
    fireEvent.click(button);
    mocks.auth = { ...mocks.auth, isLoadingAuth: true }; view.rerender(tree('/login'));
    expect(screen.getByLabelText('E-mail Corporativo')).toBe(email);
    expect(button).toBeDisabled();
    expect(screen.queryByText('Área protegida')).not.toBeInTheDocument();
    mocks.auth = { ...mocks.auth, isLoadingAuth: false, isAuthenticated: true, user: { id: 'user', role: 'admin', permissions: {} } };
    await act(async () => { finish(); view.rerender(tree('/login')); });
    expect(await screen.findByText('Área protegida')).toBeInTheDocument();
    expect(mocks.login).toHaveBeenCalledTimes(1);
  });

  it.each(['auth_required', 'user_not_registered'])('permite tentar outra credencial quando o erro é %s', type => {
    mocks.auth.authError = { type, message: 'Acesso recusado' };
    render(tree('/login'));
    expect(screen.getByLabelText('E-mail Corporativo')).toBeInTheDocument();
    expect(screen.queryByText('Área protegida')).not.toBeInTheDocument();
  });

  it('mantém recuperação de senha disponível durante bootstrap', () => {
    mocks.auth.isLoadingAuth = true;
    render(tree('/forgot-password'));
    expect(screen.getByLabelText('E-mail de recuperação')).toBeInTheDocument();
  });

  it('conclui a entrada quando a sessão recupera após indisponibilidade transitória', async () => {
    mocks.auth.authError = { type: 'auth_unavailable', message: 'Conexão indisponível' };
    const view = render(tree('/login'));
    expect(screen.getByLabelText('E-mail Corporativo')).toBeInTheDocument();
    mocks.auth = { ...mocks.auth, authError: null, isAuthenticated: true, user: { id: 'user', role: 'admin', permissions: {} } };
    view.rerender(tree('/login'));
    expect(await screen.findByText('Área protegida')).toBeInTheDocument();
    expect(mocks.login).not.toHaveBeenCalled();
  });

  it('abre a página inicial escolhida em uma sessão validada', async () => {
    mocks.auth = { ...mocks.auth, isAuthenticated: true, user: {
      id: 'user', role: 'operator', default_page: '/relatorios', permissions: { view_reports: true },
    } };
    render(tree('/login'));
    expect(await screen.findByText('Relatórios liberados')).toBeInTheDocument();
    expect(screen.queryByText('Área protegida')).not.toBeInTheDocument();
  });

  it('abre uma página autorizada quando Painéis e a seleção anterior perderam o acesso', async () => {
    mocks.auth = { ...mocks.auth, isAuthenticated: true, user: {
      id: 'user', role: 'operator', default_page: '/relatorios',
      permissions: { view_dashboards: false, view_reports: false, view_collection: true },
    } };
    render(tree('/'));
    expect(await screen.findByText('Coleta liberada')).toBeInTheDocument();
    expect(screen.queryByText('Área protegida')).not.toBeInTheDocument();
  });

  it('continua aplicando a permissão da página ao abrir um link restrito na sessão validada', () => {
    mocks.auth = { ...mocks.auth, isAuthenticated: true, user: {
      id: 'user', role: 'operator', default_page: '/coleta', permissions: { view_collection: true, view_reports: false },
    } };
    render(tree('/relatorios'));
    expect(screen.getByText('Acesso Restrito')).toBeInTheDocument();
    expect(screen.queryByText('Relatórios liberados')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Ir para a página inicial' }));
    expect(screen.getByText('Coleta liberada')).toBeInTheDocument();
  });

  it('validação demorada explica a espera e oferece tentar de novo ou sair', () => {
    vi.useFakeTimers();
    try {
      mocks.auth.isLoadingAuth = true;
      render(tree('/relatorios'));
      expect(screen.getByRole('status', { name: 'Validando acesso' })).toBeInTheDocument();
      expect(screen.queryByText('Ainda validando seu acesso…')).not.toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(10_000); });
      expect(screen.getByText('Ainda validando seu acesso…')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
      expect(mocks.auth.checkUserAuth).toHaveBeenCalledOnce();
      fireEvent.click(screen.getByRole('button', { name: 'Sair do sistema' }));
      expect(mocks.auth.logout).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it('não libera página privada durante validação nem para perfil recusado', () => {
    mocks.auth.isLoadingAuth = true;
    const view = render(tree('/'));
    expect(screen.getByLabelText('Validando acesso')).toBeInTheDocument();
    expect(screen.queryByText('Área protegida')).not.toBeInTheDocument();
    mocks.auth = { ...mocks.auth, isLoadingAuth: false, authError: { type: 'user_not_registered' } }; view.rerender(tree('/'));
    expect(screen.getByText('Perfil não autorizado')).toBeInTheDocument();
    expect(screen.queryByText('Área protegida')).not.toBeInTheDocument();
  });
});
