import { test, expect } from 'playwright/test';
import { mkdir } from 'node:fs/promises';
import { vacationReferencesFixture } from './block3-vacation-references-fixture';
// Lançar falta de quem está sem vínculo, de outra equipe ou fora do cadastro, e o comparativo com a folha.
// Todos os nomes são fictícios. As imagens só são gravadas com ABSENCE_SHOTS=<pasta>.
test.use({ serviceWorkers: 'block' });
const shots = process.env.ABSENCE_SHOTS;
const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png` }); } };
const NAMES = ['Ana Beatriz Ramos', 'Bruno Lima Castro', 'Carla Menezes', 'Diego Farias', 'Elisa Prado', 'Fábio Nunes', 'Gisele Torres', 'Heitor Campos'];
const schedules = { '0241': ['14:30', '19:30', '20:00', '22:30'] };
const work = (date, extra = {}) => ({ date, day: date.slice(8), weekday: '', code: '0241', punches: ['14:30', '19:30', '20:00', '22:30'], values: { worked: 450 }, note: '', ...extra });
const absent = date => work(date, { punches: [], values: { absence_late: 450 }, note: 'Falta' });
const card = (code, name, days) => ({ id: `${code}|2026-12-01|2026-12-15`, source: 'folha.pdf', period: { from: '2026-12-01', to: '2026-12-15' }, employee: { code, name, role: 'OPERADOR', team: 'EQUIPE TESTE', location: '', category: '' }, schedules, days,
  totals: { worked: 4500, night: 0, bank_balance: 0, bank_credit: 0, bank_debit: 0 }, layout: {} });

async function prepare(page) {
  const base = await vacationReferencesFixture(page, 'light');
  const { data, cells } = base;
  data.employees.length = NAMES.length;
  NAMES.forEach((name, index) => Object.assign(data.employees[index], { name, corporate_id: String(4101 + index), source_details: { cell_name: cells[index % 3].name, shift: '2º Turno' } }));
  data.permissions.manage_supervisors = true;
  const ids = new Set(data.employees.map(row => row.id));
  for (const key of ['employments', 'allocations', 'schedules', 'vacations', 'absences']) data[key] = data[key].filter(row => ids.has(row.employee_id));
  data.schedules = []; data.vacations = [];
  // Cadastrado em Operadores, ainda sem vínculo: o caso que não aparecia na lista.
  const missing = { id: '30000000-0000-4000-8000-000000000777', name: 'Mateus Vinhal Correia', corporate_id: '4180', active: true, revision: 1, source: 'operator_directory', operator_id: 'op-777', source_details: { cell_name: 'Embalagem', shift: '2º Turno' } };
  data.employees.push(missing);
  const row = (index, type, starts_at, ends_at, extra = {}) => ({ id: `40000000-0000-4000-8000-00000000000${index}`, employee_id: data.employees[index].id, employment_id: data.employments[index].id, type, status: 'confirmed', source: 'declared', starts_at, ends_at, revision: 1, ...extra });
  data.absences = [
    row(0, 'falta', '2026-12-02T03:00:00Z', '2026-12-03T03:00:00Z'), row(1, 'falta_parcial', '2026-12-03T17:30:00Z', '2026-12-03T19:00:00Z'),
    row(2, 'falta', '2026-12-04T03:00:00Z', '2026-12-05T03:00:00Z')];
  const cards = [
    card('4101', NAMES[0].toUpperCase(), [work('2026-12-01'), absent('2026-12-02'), work('2026-12-03')]),
    card('4102', NAMES[1].toUpperCase(), [work('2026-12-03', { punches: ['15:00', '19:30', '20:00', '22:30'], values: { worked: 420, bank_debit: 30 } })]),
    card('4103', NAMES[2].toUpperCase(), [work('2026-12-04')]),
    card('4104', NAMES[3].toUpperCase(), [work('2026-12-08'), absent('2026-12-09')])];
  const saved = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/rest/v1/rpc/get_timecard_imports_v1', route => {
    const item = { id: 'imp-1', kind: 'cartao', status: 'current', employees: cards.length, period_from: '2026-12-01', period_to: '2026-12-15', created_at: '2026-12-16T12:00:00Z', created_by_name: 'Gestora Exemplo' };
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ imports: [item], selected: { ...item, payload: { cards, files: [{ name: 'folha.pdf', status: 'ok' }], duplicates: [] }, state: {} } }) });
  });
  await page.route('**/rest/v1/rpc/get_people_team_directory_v1', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ sector_id: data.sector_id, cells: [], employees: [
    ...data.employees.map(person => ({ id: person.id, name: person.name, registration: person.corporate_id })), { id: '30000000-0000-4000-8000-000000000888', name: 'Marina Outro Turno', registration: '4250', shift: '3º Turno', cell_name: 'Corte' }] }) }));
  await page.route('**/rest/v1/rpc/register_absence_anyone_v1', route => {
    const body = route.request().postDataJSON(); saved.push(body);
    const person = body.p_person.employee_id ? data.employees.find(item => item.id === body.p_person.employee_id) || { id: body.p_person.employee_id, name: 'Marina Outro Turno' } : { id: 'novo', name: body.p_person.name, corporate_id: body.p_person.corporate_id };
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ entity: 'absence', revision: 2, request_id: body.p_request_id, record: { id: 'nova', employee_id: person.id, ...body.p_absence }, person: { ...person, created: !body.p_person.employee_id } }) });
  });
  return { data, saved, errors };
}

for (const width of [390, 1280]) {
  test(`lança qualquer pessoa e compara com a folha ${width}`, async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const { saved, errors } = await prepare(page);
    await page.goto('ausencias?from=2026-12-01&to=2026-12-28');
    await page.getByRole('button', { name: 'Registrar ausência', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const search = dialog.getByRole('combobox', { name: 'Colaborador *' });
    await expect(dialog.getByRole('option')).toHaveCount(9);
    await search.fill('mateus');
    await expect(dialog.getByRole('option')).toHaveCount(1);
    // Alvo de toque e nada para fora da janela no celular.
    const option = await dialog.getByRole('option', { name: /Mateus Vinhal Correia/ }).boundingBox();
    expect(option.height).toBeGreaterThanOrEqual(44);
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await shot(page, `1-busca-${width}`);
    await dialog.getByRole('option', { name: /Mateus Vinhal Correia/ }).click();
    await dialog.getByText('Falta parcial', { exact: true }).click();
    await dialog.getByLabel('Início da ausência *').fill('2026-12-28T14:30');
    await dialog.getByLabel('Fim da ausência *').fill('2026-12-28T15:10');
    await expect(dialog.getByText('0h40')).toBeVisible();
    await shot(page, `2-escolhido-${width}`);
    await dialog.getByRole('button', { name: 'Salvar e registrar outra' }).click();
    await expect(dialog.getByText('Ausência salva. Preencha a próxima.')).toBeVisible();
    expect(saved[0]).toMatchObject({ p_person: { employee_id: '30000000-0000-4000-8000-000000000777' }, p_absence: { type: 'falta_parcial', starts_at: '2026-12-28T17:30:00.000Z' } });
    await search.fill('marina');
    await expect(dialog.getByText('Outros cadastrados no setor')).toBeVisible();
    await search.fill('Joel Temporário Silva');
    await expect(dialog.getByText('Ninguém cadastrado com esse nome ou matrícula.')).toBeVisible();
    await dialog.getByRole('button', { name: /Lançar “Joel Temporário Silva”/ }).click();
    await dialog.getByLabel('Turno', { exact: true }).selectOption('2º Turno');
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15000 });
    await dialog.evaluate(node => node.scrollTo(0, 0));
    await shot(page, `3-fora-da-lista-${width}`);
    await dialog.getByLabel('Início da ausência *').fill('2026-12-28T14:30');
    await dialog.getByLabel('Fim da ausência *').fill('2026-12-28T22:30');
    await dialog.getByRole('button', { name: 'Salvar ausência' }).click();
    await expect(dialog).toHaveCount(0);
    expect(saved[1]).toMatchObject({ p_person: { name: 'Joel Temporário Silva', corporate_id: null, shift: '2º Turno' } });

    await page.getByRole('tab', { name: /Cartão de ponto/ }).click();
    const panel = page.locator('section.people-panel').filter({ has: page.getByRole('heading', { name: 'Lançamentos × folha de ponto' }) });
    await expect(panel.getByText(/1 confere · 3 para conferir/)).toBeVisible();
    for (const text of ['Lançado 1:30 h; a folha mostra 0:30 h', 'A folha mostra o dia trabalhado', 'Só na folha']) await expect(panel.getByText(text).filter({ visible: true }).first()).toBeVisible();
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15000 });
    await panel.evaluate(node => node.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await page.mouse.wheel(0, -90);
    await page.waitForTimeout(400);
    await shot(page, `4-comparativo-${width}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await panel.getByRole('button', { name: 'Corrigir' }).filter({ visible: true }).first().click();
    await expect(dialog.getByText('Na folha de ponto: Atraso')).toBeVisible();
    await dialog.getByRole('button', { name: 'Usar o da folha' }).click();
    await expect(dialog.getByLabel('Fim da ausência *')).toHaveValue('2026-12-03T15:00');
    await shot(page, `5-corrigir-${width}`);
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    // Uma falta que só a folha mostra vira lançamento em um toque, já preenchido.
    await panel.getByRole('button', { name: 'Lançar', exact: true }).filter({ visible: true }).click();
    await expect(dialog.getByText('Diego Farias')).toBeVisible();
    await expect(dialog.getByLabel('Início da ausência *')).toHaveValue('2026-12-09T14:30');
    await expect(dialog.getByLabel('Fim da ausência *')).toHaveValue('2026-12-09T22:30');
    await dialog.getByRole('button', { name: 'Salvar ausência' }).click();
    await expect(dialog).toHaveCount(0);
    expect(saved[2]).toMatchObject({ p_person: { employee_id: '30000000-0000-4000-8000-000000000004' }, p_absence: { type: 'falta', status: 'confirmed' } });
    expect(errors).toEqual([]);
  });
}
