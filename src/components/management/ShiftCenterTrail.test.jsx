import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ShiftCenterTrail from './ShiftCenterTrail';
import { markShiftCenterTrail } from '@/lib/shiftCenterNavigation';

const auth = vi.hoisted(() => ({ user: { id: 'gestor', role: 'admin', active: true, permissions: {} } }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => auth }));

function renderAt(path) {
  return render(<MemoryRouter initialEntries={[path]}><ShiftCenterTrail /><Routes><Route path="*" element={<p>página</p>} /></Routes></MemoryRouter>);
}

describe('atalhos mantidos fora da Central do Turno', () => {
  beforeEach(() => sessionStorage.clear());
  it('não aparece sem ter saído da central', () => {
    renderAt('/oee');
    expect(screen.queryByRole('navigation', { name: 'Conferência da Central do Turno' })).toBeNull();
  });
  it('mostra Voltar à Central e os atalhos, destaca a página atual e pode ser fechado', async () => {
    const user = userEvent.setup();
    markShiftCenterTrail('gestor');
    renderAt('/qualidade/nao-conformidades');
    const trail = screen.getByRole('navigation', { name: 'Conferência da Central do Turno' });
    expect(within(trail).getByRole('link', { name: /Voltar à Central/ })).toHaveAttribute('href', '/central-turno');
    expect(within(trail).getByRole('link', { name: /Qualidade/ })).toHaveAttribute('aria-current', 'page');
    expect(within(trail).getByRole('link', { name: /Resumo diário/ })).toHaveAttribute('href', '/resumo-diario');
    await user.click(within(trail).getByRole('button', { name: 'Fechar atalhos da Central do Turno' }));
    expect(screen.queryByRole('navigation', { name: 'Conferência da Central do Turno' })).toBeNull();
    expect(sessionStorage.getItem('lf-shift-center-trail:v1')).toBeNull();
  });
  it('some na própria central e para outro usuário', () => {
    markShiftCenterTrail('outro');
    renderAt('/oee');
    expect(screen.queryByRole('navigation', { name: 'Conferência da Central do Turno' })).toBeNull();
  });
});
