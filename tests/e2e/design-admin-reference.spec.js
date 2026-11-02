import { expect, test } from 'playwright/test';
import { mkdir } from 'node:fs/promises';
import { pcpFixture, choosePcpSector, LSM, PCP_MACHINE } from './pcp-fixture';

const ADMIN = '00000000-0000-4000-8000-000000000001';
const CELL = '10000000-0000-4000-8000-000000000001';
const EMPLOYER = '00000000-0000-4000-8000-000000000900';
const PERSON = '00000000-0000-4000-8000-000000000301';
const JOB = '00000000-0000-4000-8000-000000000401';
const PLAN = '00000000-0000-4000-8000-000000003001';
const FROM = '2026-11-01', TO = '2026-12-31';
const permissions = { view_capacity: true, manage_hr_records: true, manage_schedules: true, manage_vacations: true, approve_vacations: true };

async function fixture(page, theme) {
  await page.addInitScript(() => localStorage.setItem('leoflow:operators-view', 'list'));
  await page.routeWebSocket(/ws:\/\/127\.0\.0\.1:4174\//, () => {});
  await page.addInitScript(value => localStorage.setItem('theme', value), theme);
  const state = await pcpFixture(page);
  const writes = [];
  await page.routeWebSocket('**://*.supabase.co/**', () => {});
  const respond = (route, body) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  const person = { id: PERSON, name: 'Pessoa sintética de design', corporate_id: 'DESIGN-001', employer_id: EMPLOYER, operator_id: `operator-${LSM}`, active: true, revision: 1, source_details: { cell_name: 'Corte LSM', shift: '2º Turno' } };
  const profile = { id: ADMIN, email: 'admin.fixture@example.test', name: 'Administrador de teste', role: 'admin', active: true, permissions: { manage_hr_records: true, approve_vacations: true, manage_people_schedules: true } };
  await page.route('**/rest/v1/profiles?*', route => respond(route, route.request().headers().accept?.includes('object+json') ? profile : [profile]));
  await page.route('**/rest/v1/production_machines?*', route => respond(route, [{ id: PCP_MACHINE, name: 'Máquina sintética', cell_id: CELL, cell_name: 'Corte LSM', active: true }]));
  await page.route('**/rest/v1/operators?*', route => respond(route, [{ id: `operator-${LSM}`, name: person.name, login_name: 'pessoa.sintetica', corporate_id: person.corporate_id, active: true, shift: '2º Turno', shift_start_time: '14:00', shift_end_time: '22:00', replacement_enabled: true, primary_cell_id: CELL, primary_cell: { id: CELL, name: 'Corte LSM' }, primary_machine_id: null, cell_assignments: [{ cell_id: CELL, active: true }], machine_assignments: [{ machine_id: PCP_MACHINE, active: true }] }]));
  await page.route('**/rest/v1/rpc/get_operator_employee_candidates_v1', route => respond(route, { sector_id: LSM, available: true, employers: [{ id: EMPLOYER, name: 'Empresa sintética' }], candidates: [{ ...person, cell_id: CELL, source_shift: '2º Turno', job_title: 'Operação sintética' }] }));
  const snapshot = {
    sector_id: LSM, complete: true, config: {}, permissions,
    employees: [person, { id: 'person-2', name: 'Outra pessoa sintética', active: true, source_details: { cell_name: 'Corte LSM', shift: '2º Turno' } }],
    employments: [{ id: JOB, employee_id: PERSON, employer_id: EMPLOYER, status: 'active' }],
    employers: [{ id: EMPLOYER, name: 'Empresa sintética' }], calendars: [], skills: [], employee_skills: [], capacity_models: [], scenarios: [], schedules: [],
    allocations: [{ id: 'allocation', employee_id: PERSON, employment_id: JOB, cell_id: CELL, cell_name: 'Corte LSM', shift: '2º Turno', valid_from: '2026-01-01' }],
    vacation_periods: [],
    vacations: [{ id: PLAN, employee_id: PERSON, employment_id: JOB, start_date: '2026-11-15', end_date: '2026-11-29', status: 'requested', revision: 1 }],
    absences: [{ id: 'absence-1', employee_id: PERSON, employment_id: JOB, type: 'afastamento', starts_at: '2026-11-04T09:00:00Z', ends_at: null, status: 'open' }, { id: 'absence-2', employee_id: 'person-2', type: 'falta', starts_at: '2026-11-05T09:00:00Z', ends_at: '2026-11-05T17:00:00Z', status: 'confirmed' }],
  };
  await page.route(/\/rest\/v1\/rpc\/(get_people_control_workspace_v1|get_hr_workspace_v1)$/, route => respond(route, snapshot));
  // Every mutation is caught locally and fails closed; screenshots and local
  // filters cannot create records, approve vacations or update permissions.
  await page.route(/\/rest\/v1\/rpc\/(admin_.*|hr_command_v1|save_people_control_vacation_v1)$/, route => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'Design fixture is read only.' }) });
  });
  await choosePcpSector(page, LSM);
  return { state, writes };
}

for (const config of [{ theme: 'light', width: 1440, height: 1000 }, { theme: 'dark', width: 390, height: 844 }]) {
  test(`admin and people reference behavior ${config.theme} ${config.width}`, async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize(config);
    const { writes } = await fixture(page, config.theme);
    const evidenceDirectory = process.env.DESIGN_ADMIN_EVIDENCE_DIR || 'docs/design/evidence';
    await mkdir(evidenceDirectory, { recursive: true });
    await page.goto('operadores');
    await page.getByRole('button', { name: 'Editar Pessoa sintética de design', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Editar Operador' });
    await expect(editor.getByText('Dados de acesso e jornada')).toBeVisible();
    await expect(editor.getByLabel('Empresa', { exact: true })).toHaveValue(EMPLOYER);
    await expect(editor.getByLabel('Máquina Principal', { exact: true })).toHaveValue('');
    await expect(editor.getByRole('checkbox', { name: 'Máquina sintética', exact: true })).toBeChecked();
    await expect(editor.getByLabel('Liberação para reposição', { exact: false })).toBeChecked();
    const pin = editor.getByLabel(/PIN de acesso/);
    await expect(pin).toHaveValue('');
    await pin.fill('123456');
    await editor.getByRole('button', { name: 'Mostrar PIN', exact: true }).click();
    await expect(pin).toHaveAttribute('type', 'text');
    await editor.getByRole('button', { name: 'Ocultar PIN', exact: true }).click();
    await expect(pin).toHaveValue('123456');
    await expect(pin).toHaveAttribute('type', 'password');
    await editor.locator('form').evaluate(element => { element.scrollTop = 0; });
    const bounds = await editor.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.width).toBeLessThanOrEqual(config.width);
    await page.screenshot({ path: `${evidenceDirectory}/operator-${config.theme}-${config.width}.png`, fullPage: true });
    await editor.getByRole('button', { name: 'Cancelar', exact: true }).click();

    await page.goto(`ferias?from=${FROM}&to=${TO}&tab=planning`);
    await expect(page.getByRole('heading', { name: 'Férias e planejamento', exact: true })).toBeVisible();
    await expect(page.getByText('DESIGN-001', { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(page.locator('.people-kpi').filter({ hasText: 'Aguardando aprovação' }).locator('strong')).toHaveText('1');
    await page.getByRole('button', { name: 'Aprovar e lançar', exact: true }).click();
    const vacation = page.getByRole('dialog', { name: 'Aprovar e lançar férias', exact: true });
    await expect(vacation.getByRole('region', { name: 'Simulação de férias' })).toContainText('1 antes → 1 com esta proposta');
    await expect(vacation.getByRole('button', { name: 'Continuar para confirmação', exact: true })).toBeEnabled();
    await page.screenshot({ path: `${evidenceDirectory}/vacation-approval-${config.theme}-${config.width}.png`, fullPage: true });
    await vacation.getByRole('button', { name: 'Fechar', exact: true }).click();

    await page.goto(`ausencias?from=${FROM}&to=${TO}`);
    await expect(page.locator('.people-kpi').filter({ hasText: 'Ocorrências cadastradas' }).locator('strong')).toHaveText('2');
    await page.getByLabel('Colaborador da ausência', { exact: true }).selectOption(PERSON);
    await expect(page).toHaveURL(new RegExp(`employee=${PERSON}`));
    await expect(page.locator('.people-kpi').filter({ hasText: 'Ocorrências cadastradas' }).locator('strong')).toHaveText('1');
    await expect(page.getByText('Outra pessoa sintética', { exact: true }).filter({ visible: true })).toHaveCount(0);
    await page.screenshot({ path: `${evidenceDirectory}/absence-${config.theme}-${config.width}.png`, fullPage: true });

    await page.goto('setores');
    await page.getByRole('textbox', { name: 'Buscar setores', exact: true }).fill('Corte LSM');
    await expect(page.getByRole('button', { name: 'Editar setor LSM', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Editar setor CS', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Lista', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Lista de setores' })).toContainText('LSM');
    await page.screenshot({ path: `${evidenceDirectory}/sectors-${config.theme}-${config.width}.png`, fullPage: true });
    expect(writes).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
