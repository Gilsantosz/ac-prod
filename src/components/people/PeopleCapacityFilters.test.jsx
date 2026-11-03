import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PeopleCapacityFilters from './PeopleCapacityFilters';
import capacityCss from './peopleCapacityReferences.css?raw';
import vacationCss from './peopleVacationReferences.css?raw';

const fixture = () => ({ from: '2026-11-01', to: '2026-11-30', cell: '', shift: '', setFilter: vi.fn(), setFilters: vi.fn() });

describe('PeopleCapacityFilters', () => {
  it.each([[capacityCss, vacationCss], [vacationCss, capacityCss]])('mantém as datas no cabeçalho mesmo após carregar o CSS de férias (%#)', (first, second) => {
    const style = document.createElement('style');
    style.textContent = [first, second].join('\n');
    document.head.appendChild(style);
    try {
      const { container } = render(<PeopleCapacityFilters filters={fixture()} capacity />);
      const dateRow = screen.getByLabelText('De').closest('.people-reference-date-field').parentElement;
      expect(getComputedStyle(dateRow).position).not.toBe('absolute');
      expect(getComputedStyle(dateRow).display).toBe('flex');
      expect(container.querySelector('details')).not.toHaveAttribute('open');
      expect(screen.getByLabelText('De')).toHaveValue('2026-11-01');
      expect(screen.getByLabelText('Até')).toHaveValue('2026-11-30');
    } finally { style.remove(); }
  });

  it('mantém a edição independente das datas e fecha os atalhos ao escolher ou clicar fora', async () => {
    const filters = fixture();
    const { container } = render(<><PeopleCapacityFilters filters={filters} /><button>Fora do período</button></>);
    fireEvent.change(screen.getByLabelText('De'), { target: { value: '2026-11-02' } });
    expect(filters.setFilter).toHaveBeenCalledWith('from', '2026-11-02');
    const menu = container.querySelector('details');
    menu.open = true;
    fireEvent.click(screen.getByRole('button', { name: 'Semana' }));
    expect(filters.setFilters).toHaveBeenCalledWith(expect.objectContaining({ window: 'week' }));
    expect(menu).not.toHaveAttribute('open');
    menu.open = true;
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Fora do período' }));
    await waitFor(() => expect(menu).not.toHaveAttribute('open'));
  });
});
