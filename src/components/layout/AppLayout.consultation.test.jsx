import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AppLayout from './AppLayout';

const auth = vi.hoisted(() => ({ user: { role: 'viewer', permissions: {} }, logout: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ['light', vi.fn()] }));
vi.mock('@/components/layout/NotificationCenter', () => ({ default: () => null }));
vi.mock('@/components/assistant/LeoAssistantChat', () => ({ default: () => null }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ SectorSwitcher: () => null }));

beforeEach(() => {
  vi.spyOn(window, 'matchMedia').mockImplementation(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});

describe('navegação da consulta', () => {
  it.each([
    [{ view_order_consultation: true, view_traceability: false }, true],
    [{ view_order_consultation: false, view_traceability: true }, false],
    [{ view_traceability: true }, true],
    [{ view_traceability: false }, false],
  ])('respeita a mesma autorização da rota para %j', (permissions, visible) => {
    auth.user = { role: 'viewer', permissions };
    const { container } = render(<MemoryRouter><AppLayout /></MemoryRouter>);
    fireEvent.mouseEnter(screen.getByRole('complementary', { name: 'Navegação principal' }));
    const consultations = screen.queryByRole('button', { name: 'Consultas', exact: true });
    if (consultations?.getAttribute('aria-expanded') === 'false') fireEvent.click(consultations);
    expect(Boolean(container.querySelector('a[href="/consulta-pedidos"]'))).toBe(visible);
    const content = screen.getByTestId('app-content');
    expect(content).toHaveAttribute('data-app-scroll');
    expect(content).toHaveClass('min-h-0', 'min-w-0', 'overflow-y-auto');
    expect(content.parentElement).toHaveClass('min-h-0');
  });
});
