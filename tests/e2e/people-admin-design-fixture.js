import { pcpFixture, LSM, PCP_MACHINE } from './pcp-fixture';
export const PEOPLE_DESIGN_RANGE = 'from=2026-11-01&to=2026-12-31';
const ADMIN = '00000000-0000-4000-8000-000000000001';
const EMPLOYER = '00000000-0000-4000-8000-000000000900';
const ids = index => `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const cells = ['Corte LSM', 'Bordo LSM', 'Usinagem LSM'].map((name, i) => ({ id: ids(i + 1), name, active: true, description: 'Célula sintética para conferência visual', shift_hours: { shift1: 8, shift2: 8, shift3: 0 } }));
const permissions = { view_people_capacity: true, view_capacity: true, manage_hr_records: true, manage_schedules: true, manage_people_schedules: true, manage_vacations: true, approve_vacations: true, manage_supervisors: true, manage_configuration: true, manage_capacity_models: true, manage_scenarios: true };
const people = ['Ana Sintética', 'Bruno Sintético', 'Carla Sintética', 'Diego Sintético', 'Elisa Sintética', 'Felipe Sintético'].map((name, i) => ({ id: ids(i + 101), name, corporate_id: `QA-${101 + i}`, employer_id: EMPLOYER, operator_id: `operator-design-${i + 1}`, active: i !== 5, revision: 1, source_details: { cell_name: cells[i % 3].name, shift: i % 2 ? '2º Turno' : '1º Turno' }, supervisor_name: 'Supervisão sintética' }));
const employments = people.map((person, i) => ({ id: ids(i + 201), employee_id: person.id, employer_id: EMPLOYER, status: person.active ? 'active' : 'inactive', starts_on: '2026-01-01' }));
const allocations = people.map((person, i) => ({ id: ids(i + 301), employee_id: person.id, employment_id: employments[i].id, cell_id: cells[i % 3].id, cell_name: cells[i % 3].name, shift: person.source_details.shift, valid_from: '2026-01-01' }));
const vacations = [
  { id: ids(501), employee_id: people[0].id, employment_id: employments[0].id, start_date: '2026-11-15', end_date: '2026-11-29', status: 'requested', revision: 1 },
  { id: ids(502), employee_id: people[1].id, employment_id: employments[1].id, start_date: '2026-12-01', end_date: '2026-12-15', status: 'approved', revision: 1 },
  { id: ids(503), employee_id: people[2].id, employment_id: employments[2].id, start_date: '2026-11-03', end_date: '2026-11-17', status: 'draft', revision: 1 },
];
const snapshot = { sector_id: LSM, complete: true, revision: 1, updated_at: '2026-11-02T12:00:00Z', timezone: 'America/Sao_Paulo', config: { pilot_enabled: true, planning_controls_enabled: true }, permissions,
  employees: people, employments, employers: [{ id: EMPLOYER, name: 'Empresa sintética' }], allocations, calendars: [], skills: [], employee_skills: [],
  schedules: people.filter(p => p.active).flatMap((person, i) => [2, 3, 4, 5, 6].map(day => ({ id: ids(1000 + i * 10 + day), employee_id: person.id, employment_id: employments[i].id, cell_id: allocations[i].cell_id, cell_name: allocations[i].cell_name, shift: allocations[i].shift, starts_at: `2026-11-${String(day).padStart(2, '0')}T09:00:00Z`, ends_at: `2026-11-${String(day).padStart(2, '0')}T17:00:00Z`, break_minutes: 0 }))),
  vacations, vacation_periods: people.map((person, i) => ({ id: ids(i + 401), employee_id: person.id, employment_id: employments[i].id, acquisition_start: '2025-01-01', acquisition_end: '2025-12-31', concession_end: '2026-12-31', entitlement_days: 30, available_days: 30, validation_status: 'validated' })),
  absences: [{ id: ids(601), employee_id: people[3].id, employment_id: employments[3].id, type: 'afastamento', starts_at: '2026-11-04T09:00:00Z', ends_at: null, status: 'open' }],
  capacity_models: [{ id: ids(701), name: 'Modelo sintético de corte', cell_id: cells[0].id, cell_name: cells[0].name, shift: '1º Turno', unit: 'pieces', units_per_hour: 30, active: true, planning_active: true, revision: 1 }], scenarios: [{ id: ids(801), name: 'Cenário sintético de novembro', created_at: '2026-11-01T12:00:00Z', planning_active: true, revision: 1, results: { rows: [], totals: {} } }],
};

export async function peopleAdminDesignFixture(page, theme) {
  await page.addInitScript(value => localStorage.setItem('theme', value), theme);
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  await page.routeWebSocket(/ws:\/\/127\.0\.0\.1:4174\//, () => {});
  const state = await pcpFixture(page), writes = [];
  const admin = { id: ADMIN, name: 'Administrador sintético', email: 'admin.fixture@example.test', role: 'admin', active: true, permissions };
  const profiles = [admin, ...people.slice(0, 3).map((person, i) => ({ id: ids(i + 901), name: person.name, email: `qa${i + 1}@example.test`, role: i === 0 ? 'supervisor' : 'operator', active: true, managed_cells: [cells[i].name], access_scope: { cells: [cells[i].name] }, permissions: { view_dashboards: true, view_order_consultation: true, register_production: i > 0 } }))];
  const operators = people.map((person, i) => ({ ...person, id: person.operator_id, name: person.name, login_name: `operador.qa${i + 1}`, registration: person.corporate_id, shift: allocations[i].shift, primary_cell_id: allocations[i].cell_id, primary_cell: cells[i % 3], primary_machine_id: i === 0 ? PCP_MACHINE : null, shift_start_time: '06:00', shift_end_time: '14:00', replacement_enabled: i < 3, cell_assignments: [{ cell_id: allocations[i].cell_id, active: true }], machine_assignments: i === 0 ? [{ machine_id: PCP_MACHINE, active: true }] : [] }));
  const sectors = [{ id: LSM, name: 'LSM', active: true, description: 'Setor sintético de produção', cells, operators, operator_ids: operators.map(row => row.id), profile_ids: profiles.map(row => row.id), updated_at: '2026-11-01T12:00:00Z' }];
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), name = url.pathname.split('/').pop();
    const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname.includes('/rpc/') && /^(admin_|hr_command|save_|set_|activate_|delete_|create_|update_)/.test(name) || !url.pathname.includes('/rpc/') && ['POST', 'PATCH', 'DELETE', 'PUT'].includes(request.method())) {
      writes.push({ name, method: request.method() });
      return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'Design review is read only.' }) });
    }
    if (name === 'get_active_sector_context_v1') return json({ ...sectors[0], generation: 1, release: '20260927_dashboard_sectors_v1' });
    if (name === 'list_sectors_v1') return json(sectors);
    if (name === 'get_people_team_directory_v1') return json({ sector_id: LSM, employees: people, cells });
    if (name === 'get_sector_options_v1') return json({ cells, operators, profiles });
    if (name === 'profiles') return json(request.headers().accept?.includes('object+json') ? admin : url.searchParams.has('id') ? [admin] : profiles);
    if (name === 'cells') return json(cells);
    if (name === 'production_machines') return json([{ id: PCP_MACHINE, name: 'Máquina sintética de corte', cell_id: cells[0].id, cell_name: cells[0].name, active: true, metric_unit: 'pieces', shifts: ['1º Turno', '2º Turno'] }]);
    if (name === 'operators') return json(operators);
    if (['get_people_control_workspace_v1', 'get_hr_workspace_v1'].includes(name)) return json(snapshot);
    if (name === 'get_operator_employee_candidates_v1') return json({ sector_id: LSM, available: true, employers: snapshot.employers, candidates: people.map((person, i) => ({ ...person, cell_id: allocations[i].cell_id, source_shift: allocations[i].shift, job_title: 'Operação sintética' })) });
    if (name === 'production_daily_goals' && Number(url.searchParams.get('offset')) > 0) return json([]);
    if (name === 'production_daily_goals') return json(cells.map((cell, i) => ({ id: ids(i + 1501), date: '2026-01-01', cell_name: cell.name, shift: '1º Turno', metric_unit: 'pieces', target: 100 + i * 20, capacity: 150 + i * 20, updated_at: '2026-01-01T12:00:00Z' })));
    if (['workday_calendar', 'production_entries'].includes(name)) return json([]);
    return route.fallback();
  });
  // A hot reload may finish the sector transition before the selector is clicked.
  // Wait for either the enabled choice or the completed workspace, then inspect
  // the current DOM rather than keeping a locator on a detached choice card.
  await page.waitForFunction(() => document.querySelector('[aria-label="Trocar setor"]') || document.querySelector('[aria-label="Entrar no setor LSM"]:not(:disabled)'), null, { timeout: 15000 });
  const selector = page.getByLabel('Trocar setor', { exact: true });
  if (await selector.count()) {
    if (await selector.inputValue() !== LSM) await selector.selectOption(LSM);
  } else {
    await page.getByRole('button', { name: 'Entrar no setor LSM', exact: true }).click({ timeout: 15000 });
  }
  await page.waitForFunction(id => document.querySelector('[aria-label="Trocar setor"]')?.value === id && !document.querySelector('[aria-label="Trocar setor"]')?.disabled, LSM, { timeout: 15000 });
  return { state, writes, cells, profiles, operators };
}
