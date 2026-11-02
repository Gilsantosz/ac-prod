import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Login from './Login';

const state = vi.hoisted(() => ({ login: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ login: state.login, authError: null, isAuthenticated: false, isLoadingAuth: false }) }));
vi.mock('@/components/auth/ForgotPasswordModal', () => ({ default: () => null }));
const rememberedKey = 'leoflow:remembered-login-email';
const app = () => render(<MemoryRouter initialEntries={['/login']}><Routes><Route path="/login" element={<Login />} /><Route path="/" element={<p>Entrada concluída</p>} /></Routes></MemoryRouter>);
const credentials = () => {
  fireEvent.change(screen.getByLabelText('E-mail Corporativo'), { target: { value: 'synthetic@example.test' } });
  fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'synthetic-secret' } });
};
beforeEach(() => { localStorage.clear(); state.login.mockReset(); document.documentElement.classList.remove('dark'); });
afterEach(cleanup);

describe('entrada com preferências explícitas', () => {
  it('só lembra o e-mail após uma entrada aceita e nunca armazena a senha', async () => {
    let finish;
    state.login.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    app(); credentials();
    fireEvent.click(screen.getByLabelText('Lembrar meu e-mail'));
    fireEvent.click(screen.getByRole('button', { name: 'Entrar no Leo Flow' }));
    expect(localStorage.getItem(rememberedKey)).toBeNull();
    await act(async () => { finish(); });
    expect(await screen.findByText('Entrada concluída')).toBeInTheDocument();
    expect(localStorage.getItem(rememberedKey)).toBe('synthetic@example.test');
    expect(Object.values(localStorage)).not.toContain('synthetic-secret');
  });
  it('não salva a preferência se a autenticação falhar e permite nova tentativa', async () => {
    state.login.mockRejectedValue(new Error('Credencial recusada'));
    app(); credentials();
    fireEvent.click(screen.getByLabelText('Lembrar meu e-mail'));
    fireEvent.click(screen.getByRole('button', { name: 'Entrar no Leo Flow' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Credencial recusada');
    expect(localStorage.getItem(rememberedKey)).toBeNull();
    expect(screen.getByRole('button', { name: 'Entrar no Leo Flow' })).toBeEnabled();
  });
  it('reabre com o e-mail lembrado e apaga a preferência ao desmarcar', () => {
    localStorage.setItem(rememberedKey, 'synthetic@example.test');
    app();
    expect(screen.getByLabelText('E-mail Corporativo')).toHaveValue('synthetic@example.test');
    expect(screen.getByLabelText('Senha')).toHaveValue('');
    fireEvent.click(screen.getByLabelText('Lembrar meu e-mail'));
    expect(localStorage.getItem(rememberedKey)).toBeNull();
  });
  it('protege a senha por padrão, alterna sua exibição e salva o tema escolhido', async () => {
    app();
    const password = screen.getByLabelText('Senha');
    expect(password).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar senha' }));
    expect(password).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar senha' }));
    expect(password).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Ativar modo escuro' }));
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'));
    expect(localStorage.getItem('theme')).toBe('dark');
    fireEvent.click(screen.getByRole('button', { name: 'Precisa de ajuda?' }));
    expect(screen.getByText(/procure o administrador do seu setor/)).toBeVisible();
  });
});
