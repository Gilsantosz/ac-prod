import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import CellForm from './CellForm';

const linked = { id: 'a', name: 'Bordo', hoursShift1: 7.75, hoursShift2: 7.75, hoursShift3: 0, shift_hours: { source: 'capacidade', shift1: 7.75, shift2: 7.75, shift3: 0 } };
const view = (props) => render(<MemoryRouter><CellForm onSubmit={vi.fn()} onCancel={vi.fn()} {...props} /></MemoryRouter>);

describe('horas dos turnos no cadastro da célula', () => {
  it('com a Capacidade configurada as horas são só leitura e o link leva a quem manda nelas', () => {
    view({ editing: linked });
    expect(screen.getByRole('group', { name: 'Horas dos turnos' })).toHaveTextContent('1º turno 7,75 h · 2º turno 7,75 h · 3º turno inativo');
    expect(screen.queryByLabelText('Horas 1º Turno')).toBeNull();
    expect(screen.getByRole('link', { name: 'Capacidade > Configurar > Turnos' })).toHaveAttribute('href', '/capacidade-turno?aba=configurar');
  });
  it('célula nova mostra as horas do setor; setor sem Capacidade continua digitando', () => {
    const { unmount } = view({ capacityCell: linked });
    expect(screen.getByRole('group', { name: 'Horas dos turnos' })).toBeInTheDocument();
    unmount();
    view({});
    expect(screen.getByLabelText('Horas 1º Turno')).toHaveValue(8);
  });
});
