import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import PeopleCharts from './PeopleCharts';
import { peopleOriginUrl } from '@/lib/peopleDashboardNavigation';
describe('accessible chart origins', () => {
  it('mostra somente os três grupos da referência e conserva as cinco situações e origens no disclosure', async () => {
    const user=userEvent.setup();
    const filters={from:'2026-10-05',to:'2026-10-05',cells:[],shifts:[]};
    const data={permissions:{manage_hr_records:true},employees:[{id:'p'}],vacations:[{employee_id:'p',status:'requested',control_confirmed:true,start_date:filters.from,end_date:filters.to}],absences:[]};
    const origin=(path,overrides)=>peopleOriginUrl(path,{query:'from=2026-10-05&to=2026-10-05&shift=1',sectorId:'lsm',overrides});
    render(<MemoryRouter><PeopleCharts dashboard reference data={data} filters={filters} buildOriginUrl={origin} /></MemoryRouter>);
    const panel=screen.getByText('Férias por situação',{exact:true}).closest('section');
    const legend=panel.querySelector('.people-status-legend');
    expect(within(legend).getAllByRole('link')).toHaveLength(3);
    expect(within(legend).getByRole('link',{name:'Confirmadas: 0'})).toBeInTheDocument();
    expect(within(legend).getByRole('link',{name:'Em análise: 1'})).toHaveAttribute('title',expect.stringContaining('não são férias confirmadas'));
    expect(within(legend).getByRole('link',{name:'Indisponíveis: 0'})).toBeInTheDocument();
    await user.click(within(panel).getByText('Conferir origem e situações'));
    const originDetails=panel.querySelector('.people-reference-status-origins');
    expect(within(originDetails).getByRole('link',{name:'Em análise: 1'})).toHaveAttribute('href',expect.stringContaining('tab=requests'));
    expect(within(originDetails).getByRole('link',{name:'Concluídas: 0'})).toHaveAttribute('href',expect.stringContaining('tab=history'));
    expect(within(originDetails).getByRole('link',{name:/Consultar ausências/})).toHaveAttribute('href',expect.stringContaining('/ausencias?'));
    const url=new URL(within(legend).getByRole('link',{name:'Indisponíveis: 0'}).getAttribute('href'),'https://example.invalid');
    expect(url.searchParams.get('sector')).toBe('lsm');expect(url.searchParams.get('from')).toBe(filters.from);expect(url.searchParams.get('shift')).toBe('1');
    const monthPanel=screen.getByText('Férias ao longo dos meses',{exact:true}).closest('section');
    const monthOrigin=within(monthPanel).getByRole('link',{name:'10/2026: 0 confirmadas · 1 em análise · 0 indisponíveis'});
    expect(monthOrigin).toHaveAttribute('href',expect.stringContaining('from=2026-10-05'));
    await user.click(within(monthPanel).getByText('Conferir contagem mensal e origem'));
    expect(within(monthPanel).getByText(/os meses não devem ser somados/)).toBeInTheDocument();
    expect(within(monthPanel).getByText('Série detalhada anterior, por pessoas distintas em cada mês:')).toBeInTheDocument();
  });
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
