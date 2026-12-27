import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ reads: [], sources: vi.fn(), engine: vi.fn(), machinePanel: vi.fn(), failure: null }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ SectorSwitcher: () => null }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'lsm', name: 'LSM', generation: 1, cells: [] }) }));
vi.mock('@/hooks/usePeopleWorkspace', () => ({ usePeopleWorkspace: options => { mocks.reads.push(options); if (mocks.failure) return {data:undefined,error:mocks.failure,refetch:vi.fn()}; return { data: { sector_id: 'lsm', control_mode: true, from: options.from, to: options.to, permissions: { manage_hr_records: true, manage_schedules: true, view_capacity: true }, config: { pilot_enabled: true }, employees: [], employments: [], allocations: [], schedules: [], vacations: [], absences: [], capacity_models: [], scenarios: [], vacation_periods: [] }, refetch: vi.fn() }; } }));
vi.mock('@/lib/capacityEngineService', async importOriginal => ({ ...(await importOriginal()), fetchCapacityRelease: vi.fn(async () => { mocks.engine('release'); return { ready: false, calendarReady: false, version: null }; }), fetchCapacitySetupState: vi.fn(async () => { mocks.engine('setup'); return null; }), fetchCapacityBoard: vi.fn(async () => { mocks.engine('board'); return null; }) }));
vi.mock('@/components/people/MachineCapacityPanel', () => ({ default: props => { mocks.machinePanel(props); return <section aria-label="Capacidade por máquina" />; } }));
vi.mock('@/hooks/usePeopleDashboardSources', () => ({ usePeopleDashboardSources: options => { mocks.sources(options); return { sources: { production: { state: 'unavailable' }, pcp: { state: 'unavailable' } }, refetch: vi.fn() }; } }));
vi.mock('@/hooks/usePeopleLsmSource', () => ({ usePeopleLsmSource: () => ({ data: { available: false } }), fetchPeopleLsmSource: vi.fn() }));
vi.mock('@/components/people/PeopleCapacityExport', () => ({ default: () => null }));
import Overview from '@/pages/people/PeopleOverview';
import Planning from '@/pages/people/VacationPlanning';
import Calendar from '@/pages/people/PeopleCalendar';
import Absences from '@/pages/people/Absences';
import Capacity from '@/pages/people/CapacityEngine';
const open = Component => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/pessoas-capacidade?from=2026-10-01&to=2026-10-31']}><Component /></MemoryRouter></QueryClientProvider>);
beforeEach(() => { mocks.reads = []; mocks.sources.mockClear(); mocks.engine.mockClear(); mocks.machinePanel.mockClear(); mocks.failure = null; });
afterEach(cleanup);
describe('five control pages use lightweight loading', () => {
  it.each([Overview, Planning, Calendar])('does not calculate annual capacity or request goals on initial opening', Component => {
    open(Component);
    const enabled = mocks.reads.filter(read => read.enabled);
    expect(enabled.length).toBeGreaterThan(0);
    expect(enabled.every(read => read.capacity === false && read.goals === false && read.detail === false)).toBe(true);
    expect(mocks.sources.mock.calls.every(([options]) => options.enabled === false)).toBe(true);
    expect(screen.getByRole('navigation', { name: 'Pessoas e capacidade' })).toBeInTheDocument();
  });
  it('loads the registered schedules for absence indicators without querying production goals', () => {
    open(Absences);
    expect(mocks.reads.at(-1)).toMatchObject({ capacity: true, detail: true, goals: false });
    expect(screen.getByText('Indicadores de absenteísmo')).toBeInTheDocument();
  });
  it('blocks an unavailable or denied initial snapshot instead of presenting an empty confirmed team', () => {
    mocks.failure = Object.assign(new Error('HR_ACCESS_DENIED'), {code:'42501'});
    open(Overview);
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível carregar pessoas e capacidade');
    expect(screen.queryByText('Equipe cadastrada')).not.toBeInTheDocument();
    expect(screen.queryByText('Os dados exibidos são da última consulta deste setor.')).not.toBeInTheDocument();
  });
  // A página Capacidade lê só o motor (cap_*): não abre o cadastro de RH nem as fontes do painel de pessoas.
  it('Capacidade reads only the capacity engine, never the HR workspace or dashboard sources', async () => {
    open(Capacity);
    expect(await screen.findByText('Em preparação')).toBeInTheDocument();
    expect(mocks.engine.mock.calls.map(([call]) => call)).toEqual(['release']);
    expect(mocks.reads).toHaveLength(0);
    expect(mocks.sources).not.toHaveBeenCalled();
    expect(mocks.machinePanel).toHaveBeenLastCalledWith(expect.objectContaining({ scopeKey: 'lsm' }));
    expect(screen.getByRole('navigation', { name: 'Pessoas e capacidade' })).toBeInTheDocument();
  });
});
