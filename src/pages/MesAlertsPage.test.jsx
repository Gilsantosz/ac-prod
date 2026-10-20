import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
const mock = vi.hoisted(() => ({ panel: vi.fn() }));
vi.mock('@/components/traceability/OperationalAlertsPanel', () => ({ default: props => { mock.panel(props); return <p>Lista contextual</p>; } }));
import MesAlertsPage from './MesAlertsPage';
afterEach(() => { cleanup(); mock.panel.mockClear(); });
const view = search => render(<MemoryRouter initialEntries={['/alertas-mes' + search]}><MesAlertsPage /></MemoryRouter>);
describe('rota dos alertas de um pedido', () => {
  it.each(['?clientLot=', '?generalLot=15921&order=146390', '?clientLot=invalid'])('não abre central geral se o endereço de origem estiver incompleto (%s)', search => {
    view(search);
    expect(screen.getByRole('alert')).toHaveTextContent('pedido informado no endereço é inválido');
    expect(mock.panel).not.toHaveBeenCalled();
  });
  it('abre a central normal somente quando nenhum contexto foi solicitado', () => {
    view(''); expect(mock.panel.mock.calls[0][0].contextScope).toBe(null);
  });
  it('passa a identidade exata do pedido desde a montagem', () => {
    view('?clientLot=10000000-0000-4000-8000-000000000001&generalLot=15921&order=146390');
    expect(mock.panel.mock.calls[0][0].contextScope).toMatchObject({ clientLot:'10000000-0000-4000-8000-000000000001',generalLot:'15921',order:'146390' });
  });
});
