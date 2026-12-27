import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Link, MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import SessionNavigation from './SessionNavigation';
import { readSessionNavigation, saveSessionNavigation } from '@/lib/sessionNavigation';

const state = vi.hoisted(() => ({ auth: {} }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => state.auth }));
const user = { id: 'one', role: 'admin' };
function Surface() {
  const location = useLocation(), navigate = useNavigate();
  return <><output>{location.pathname}{location.search}{location.hash}</output>
    <Link to="/">Início</Link><Link to="/relatorios">Relatórios</Link>
    <button onClick={() => navigate(-1)}>Voltar</button><input aria-label="Consulta em andamento" /></>;
}
const tree = (path = '/') => <MemoryRouter initialEntries={[path]}><SessionNavigation><Surface /></SessionNavigation></MemoryRouter>;

beforeEach(() => {
  state.auth = { user, isAuthenticated: true, isLoadingAuth: false, authChecked: true, authError: null };
  saveSessionNavigation(user, '/pcp/historico?consulta=16001#arquivos');
});

describe('restauração somente na entrada da sessão', () => {
  it('restaura a página ao reabrir pela raiz', () => {
    render(tree());
    expect(screen.getByRole('status')).toHaveTextContent('/pcp/historico?consulta=16001#arquivos');
  });

  it('mantém destino explícito e permite voltar ao início e usar o histórico', () => {
    render(tree('/consulta-mobile?q=123'));
    expect(screen.getByRole('status')).toHaveTextContent('/consulta-mobile?q=123');
    fireEvent.click(screen.getByText('Relatórios'));
    fireEvent.click(screen.getByText('Voltar'));
    expect(screen.getByRole('status')).toHaveTextContent('/consulta-mobile?q=123');
    fireEvent.click(screen.getByText('Início'));
    expect(screen.getByRole('status')).toHaveTextContent(/^\/$/);
    expect(readSessionNavigation(user)).toBe('/');
  });

  it('não substitui a consulta explícita na raiz', () => {
    render(tree('/?sector=lsm'));
    expect(screen.getByRole('status')).toHaveTextContent('/?sector=lsm');
  });

  it('aguarda validação e recuperação transitória sem perder o destino', () => {
    state.auth = { ...state.auth, isLoadingAuth: true, isAuthenticated: false, user: null };
    const view = render(tree());
    expect(readSessionNavigation(user)).toMatch(/^\/pcp/);
    state.auth = { ...state.auth, isLoadingAuth: false, authError: { type: 'auth_unavailable' } };
    view.rerender(tree());
    expect(readSessionNavigation(user)).toMatch(/^\/pcp/);
    state.auth = { ...state.auth, authError: null, isAuthenticated: true, user };
    view.rerender(tree());
    expect(screen.getByRole('status')).toHaveTextContent('/pcp/historico?consulta=16001#arquivos');
  });

  it('preserva o DOM e o texto digitado durante foco e revalidação da mesma conta', () => {
    const view = render(tree('/consulta-mobile'));
    const input = screen.getByLabelText('Consulta em andamento');
    fireEvent.change(input, { target: { value: 'Lateral 123' } });
    act(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
    state.auth = { ...state.auth, user: { ...user } };
    view.rerender(tree('/consulta-mobile'));
    expect(screen.getByLabelText('Consulta em andamento')).toBe(input);
    expect(input).toHaveValue('Lateral 123');
    expect(screen.getByRole('status')).toHaveTextContent('/consulta-mobile');
  });

  it('outra conta não herda a página anterior', () => {
    state.auth.user = { ...user, id: 'two' };
    render(tree());
    expect(screen.getByRole('status')).toHaveTextContent(/^\/$/);
  });

  it('revalidação em uma aba não sobrescreve a navegação mais recente de outra', () => {
    const view = render(tree('/consulta-mobile'));
    saveSessionNavigation(user, '/relatorios?tab=trend');
    state.auth = { ...state.auth, user: { ...user } };
    view.rerender(tree('/consulta-mobile'));
    expect(screen.getByRole('status')).toHaveTextContent('/consulta-mobile');
    expect(readSessionNavigation(user)).toBe('/relatorios?tab=trend');
  });
});
