import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
// Production counts only on production calendar days: use the latest weekday
// inside the default 7-day window, so the test does not depend on today.
const day = (() => {
  const date = new Date(`${new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })}T12:00:00Z`);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
})();
vi.mock('@/lib/dashboardData', () => ({ fetchDashboardProductionEntries: async () => [
  { id: 'e1', date: day, cell: 'Bordo', shift: '1º Turno', metric_unit: 'meters', produced: 600, edge_meters: 600, target: 0, scrap: 0, downtime: 0, machine_id: 'h1' }] }));
vi.mock('@/lib/cellsGoalsService', () => ({ getCells: async () => [{ id: 'c', name: 'Bordo', shift_hours: { shift1: 7.75, shift2: 7.75, shift3: 0, source: 'capacidade' } }], getWorkstations: async () => [{ id: 'h1', name: 'Homag 1', cell_name: 'Bordo' }, { id: 'n1', name: 'Nanxing', cell_name: 'Bordo' }] }));
vi.mock('@/lib/machineGoals', async (importOriginal) => ({ ...await importOriginal(), fetchMachineGoals: async () => [
  { id: 'g1', date: '2026-01-01', shift: '1º Turno', machine_id: 'h1', cell_name: 'Bordo', metric_unit: 'meters', target: 1000, capacity: 1200, nominal_capacity: 1500 },
  { id: 'g2', date: '2026-01-01', shift: '1º Turno', machine_id: 'n1', cell_name: 'Bordo', metric_unit: 'meters', target: 800, capacity: 900, nominal_capacity: 1000 }] }));
import MachineCapacityPanel from './MachineCapacityPanel';

describe('capacidade real por máquina', () => {
  it('compara produção, meta e capacidades e marca a máquina sem produção como inativa', async () => {
    render(<QueryClientProvider client={new QueryClient()}><MachineCapacityPanel scopeKey="lsm" /></QueryClientProvider>);
    const homag = (await screen.findByText('Homag 1')).closest('tr');
    expect(within(homag).getByText('Ativa')).toBeInTheDocument();
    expect(within(homag).getByText('600')).toBeInTheDocument();
    const nanxing = screen.getByText('Nanxing').closest('tr');
    expect(within(nanxing).getByText('Inativa')).toBeInTheDocument();
    expect(screen.getByText('1 de 2 máquinas com produção no período.')).toBeVisible();
  });
});
