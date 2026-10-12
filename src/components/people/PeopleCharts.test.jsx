import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import PeopleCharts from './PeopleCharts';
import { peopleOriginUrl } from '@/lib/peopleDashboardNavigation';
describe('accessible chart origins', () => {
  it('offers keyboard-accessible origins preserving sector, person and selected month', () => {
    const filters={from:'2026-10-05',to:'2026-11-05',employee:'p',cells:[],shifts:[]};
    const data={permissions:{manage_hr_records:true},employees:[{id:'p',active:true}],vacations:[{employee_id:'p',status:'draft',start_date:'2026-10-15',end_date:'2026-10-29'}]};
    const origin=(path,overrides)=>peopleOriginUrl(path,{query:'employee=p&shift=1&detail=outside',sectorId:'lsm',revision:9,overrides});
    render(<MemoryRouter><PeopleCharts data={data} filters={filters} buildOriginUrl={origin} /></MemoryRouter>);
    const month=new URL(screen.getByRole('link',{name:/10\/2026:/}).getAttribute('href'),'https://example.invalid');
    expect(month.searchParams.get('from')).toBe('2026-10-05');expect(month.searchParams.get('to')).toBe('2026-10-31');
    expect(month.searchParams.get('employee')).toBe('p');expect(month.searchParams.get('shift')).toBe('1');expect(month.searchParams.get('sector')).toBe('lsm');
    expect(screen.getByRole('link',{name:/Planejadas: 1/})).toHaveAttribute('href',expect.stringContaining('/ferias?'));
    expect(screen.getByRole('img',{name:/Gráfico de pizza/})).toBeInTheDocument();
  });
  it('switches dashboard chart types while keeping real counts and origin filters intact', async () => {
    const user = userEvent.setup();
    const filters = { from: '2026-10-05', to: '2026-11-05', cells: [], shifts: [] };
    const data = { permissions: { manage_hr_records: true }, employees: [{ id: 'p', active: true }],
      allocations: [{ employee_id: 'p', cell_id: 'cut', cell_name: 'Corte' }],
      vacations: [{ employee_id: 'p', status: 'draft', start_date: '2026-10-15', end_date: '2026-10-29' }] };
    const origin = (path, overrides) => peopleOriginUrl(path, { query: 'shift=1&shift=3', sectorId: 'lsm', revision: 9, overrides });
    render(<MemoryRouter><PeopleCharts dashboard data={data} filters={filters} buildOriginUrl={origin} /></MemoryRouter>);
    const cellOrigin = screen.getByRole('link', { name: 'Corte: 1' }).getAttribute('href');
    const monthOrigin = screen.getByRole('link', { name: /10\/2026:/ }).getAttribute('href');
    expect(screen.getByRole('group', { name: 'Gráfico de barras da equipe por célula' })).toBeInTheDocument();
    const modes = screen.getByRole('group', { name: 'Visual da equipe por célula' });
    await user.click(within(modes).getByRole('button', { name: 'Pizza' }));
    expect(screen.getByRole('img', { name: /Gráfico de pizza/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Corte: 1' })).toHaveAttribute('href', cellOrigin);
    await user.click(screen.getByRole('button', { name: 'Linha', exact: true }));
    expect(screen.getByRole('img', { name: /Gráfico de linha/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /10\/2026:/ })).toHaveAttribute('href', monthOrigin);
    const url = new URL(cellOrigin, 'https://example.invalid');
    expect(url.searchParams.get('cell')).toBe('cut');
    expect(url.searchParams.getAll('shift')).toEqual(['1', '3']);
    expect(url.searchParams.get('sector')).toBe('lsm');
  });
});
