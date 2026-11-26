import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PeopleDayOutlook, { PeopleEmployeeProfile } from './PeopleDayOutlook';

const data = {
  sector_id: 'lsm', from: '2026-01-01', to: '2026-12-31', cells: [{ id: 'cut', name: 'Corte' }],
  permissions: { manage_hr_records: true },
  employees: [{ id: 'a', name: 'Ana', corporate_id: '001', source_details: { cell_name: 'Corte', shift: '1º Turno' } }, { id: 'b', name: 'Bruno', source_details: { cell_name: 'Corte', shift: '1º Turno' } }],
  vacations: [{ id: 'v1', employee_id: 'a', start_date: '2026-11-20', end_date: '2026-11-30', status: 'approved' }],
  vacation_periods: [{ id: 'p1', employee_id: 'b', acquisition_end: '2025-12-31', concession_end: '2026-12-20', available_days: 30 }],
};

describe('Hoje e amanhã na Visão geral', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-25T15:00:00Z')); });
  afterEach(() => vi.useRealTimers());

  it('mostra quem está fora hoje e amanhã e as férias perto do limite, com atalho para planejar', () => {
    const onPerson = vi.fn();
    render(<MemoryRouter><PeopleDayOutlook data={data} filters={{ cells: [], shifts: [] }} onPerson={onPerson} /></MemoryRouter>);
    const today = screen.getByRole('region', { name: 'Hoje: quem está fora' });
    expect(today).toHaveTextContent('1 fora · 1 de 2 disponíveis');
    fireEvent.click(within(today).getByRole('button', { name: /Ana/ }));
    expect(onPerson).toHaveBeenCalledWith('a');
    const deadlines = screen.getByRole('region', { name: 'Férias perto do limite' });
    expect(deadlines).toHaveTextContent('Bruno');
    expect(within(deadlines).getByRole('link', { name: /Planejar/ })).toHaveAttribute('href', expect.stringContaining('novo=ferias'));
  });

  it('na leitura leve, consulta os períodos só quando pedido', () => {
    const onCheck = vi.fn();
    const light = { ...data, control_mode: true, vacation_periods: [] };
    const { rerender } = render(<MemoryRouter><PeopleDayOutlook data={light} deadlines={{ requested: false, onCheck }} filters={{ cells: [], shifts: [] }} /></MemoryRouter>);
    const panel = screen.getByRole('region', { name: 'Férias perto do limite' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Verificar prazos de férias' }));
    expect(onCheck).toHaveBeenCalled();
    rerender(<MemoryRouter><PeopleDayOutlook data={light} deadlines={{ requested: true, data: { ...data, control_mode: false }, onCheck }} filters={{ cells: [], shifts: [] }} /></MemoryRouter>);
    expect(screen.getByRole('region', { name: 'Férias perto do limite' })).toHaveTextContent('Bruno');
  });

  it('abre a ficha do colaborador com atalhos de ausência e férias', () => {
    render(<MemoryRouter><PeopleEmployeeProfile data={data} employeeId="a" onClose={() => {}} onEdit={() => {}} /></MemoryRouter>);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Ana');
    expect(dialog).toHaveTextContent('20/11/2026 a 30/11/2026');
    expect(within(dialog).getByRole('link', { name: /Registrar ausência/ })).toHaveAttribute('href', expect.stringMatching(/\/ausencias\?.*novo=ausencia.*employee=a|employee=a.*novo=ausencia/));
    expect(within(dialog).getByRole('button', { name: 'Editar cadastro' })).toBeInTheDocument();
  });
});
