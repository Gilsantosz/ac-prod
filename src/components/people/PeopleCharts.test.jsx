import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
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
});
