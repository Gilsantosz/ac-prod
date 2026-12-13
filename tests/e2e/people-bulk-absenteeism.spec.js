import { test, expect } from 'playwright/test';
import { mkdir } from 'node:fs/promises';
import { vacationReferencesFixture } from './block3-vacation-references-fixture';
test.use({ serviceWorkers: 'block' });
const output = 'docs/validation/people-bulk-20261122';
// Alocação e jornada em grupo abrem no vínculo do colaborador, na análise de pessoas
// (a antiga "Capacidade e cobertura" virou a página Capacidade, com a escala do motor).
async function openRecordEditor(page, query, person, action) {
  await page.goto(`pessoas-analise?${query}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Análise de pessoas', exact: true })).toBeVisible();
  const section = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Cadastro, jornadas, vínculos e indicadores complementares' }) });
  if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click();
  const links = page.locator('section.people-panel').filter({ has: page.getByRole('heading', { name: 'Vínculos e escala', exact: true }) });
  // Tabela no computador e cartões no celular: a linha (ou o cartão) visível do colaborador.
  const record = links.locator('tr, div.space-y-2.p-4').filter({ visible: true }).filter({ has: page.getByText(person, { exact: true }) }).first();
  await record.getByRole('button', { name: action, exact: true }).click();
  const dialog = page.getByRole('dialog'); await expect(dialog).toBeVisible();
  return dialog;
}
for (const width of [1440, 390]) {
  test(`group allocations, schedules, vacations and absence indicators ${width}`, async ({ page }) => {
    test.setTimeout(150000);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.clock.setFixedTime(new Date('2026-11-22T15:00:00Z'));
    const { data, cells } = await vacationReferencesFixture(page, width === 390 ? 'dark' : 'light');
    const requests = [], errors = []; let failOnce = true;
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/rest/v1/rpc/save_people_bulk_v1', async route => {
      const body = route.request().postDataJSON(); requests.push(body);
      if (failOnce) { failOnce = false; return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'Falha temporária de teste. Tente novamente.' }) }); }
      const records = body.p_records.map((row, index) => ({ ...row, id: `bulk-${requests.length}-${index}`, revision: 1, ...(body.p_entity === 'vacation' ? { status: body.p_approve ? 'approved' : 'draft', control_confirmed: body.p_approve } : {}) }));
      if (body.p_entity === 'vacation') data.vacations.push(...records);
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ request_id: body.p_request_id, sector_id: data.sector_id, entity: body.p_entity, records }) });
    });
    const people = async dialog => {
      await dialog.getByLabel('Selecionar vários colaboradores', { exact: true }).check();
      await dialog.getByRole('checkbox', { name: /^Colaborador sintético 01/ }).check();
      await dialog.getByRole('checkbox', { name: /^Colaborador sintético 07/ }).check();
    };
    const capture = async name => {
      await mkdir(output, { recursive: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
      await page.screenshot({ path: `${output}/${name}-${width}.png`, fullPage: false, animations: 'disabled' });
    };
    // O endereço antigo do editor leva à configuração da página Capacidade, sem abrir diálogo.
    await page.goto('capacidade-pessoas?from=2026-11-01&to=2026-12-31&editor=allocation');
    await expect(page).toHaveURL(/\/capacidade-turno\?aba=configurar$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Capacidade', exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    let dialog = await openRecordEditor(page, 'from=2026-11-01&to=2026-12-31', 'Colaborador sintético 01', 'Alocação');
    await people(dialog); await dialog.getByLabel('Célula *', { exact: true }).selectOption(cells[0].id);
    await dialog.getByLabel('Turno *', { exact: true }).selectOption('1º Turno');
    await dialog.getByLabel('Vigente desde *', { exact: true }).fill('2027-01-01');
    await capture('alocacao');
    await dialog.getByRole('button', { name: 'Salvar cadastro', exact: true }).click();
    await expect(dialog.getByText('Falha temporária de teste. Tente novamente.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Salvar cadastro', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(requests[0].p_request_id).toBe(requests[1].p_request_id);
    expect(requests[1].p_records).toHaveLength(2);
    dialog = await openRecordEditor(page, 'from=2026-11-01&to=2026-12-31', 'Colaborador sintético 01', 'Jornada'); await people(dialog);
    await dialog.getByLabel('Célula *', { exact: true }).selectOption(cells[0].id);
    await dialog.getByLabel('Turno *', { exact: true }).selectOption('1º Turno');
    await dialog.getByLabel('Data operacional *', { exact: true }).fill('2027-01-02');
    await dialog.getByLabel('Início da jornada *', { exact: true }).fill('2027-01-02T06:00');
    await dialog.getByLabel('Fim da jornada *', { exact: true }).fill('2027-01-02T14:00');
    await dialog.getByRole('button', { name: 'Salvar cadastro', exact: true }).click(); await expect(dialog).toHaveCount(0);
    expect(requests.at(-1).p_records.map(row => row.allocation_id)).toEqual([data.allocations[0].id, data.allocations[6].id]);
    await page.goto('ferias?from=2026-11-01&to=2026-12-31&tab=planning');
    await page.getByRole('button', { name: 'Planejar férias', exact: true }).click();
    await page.getByRole('button', { name: 'Selecionar vários colaboradores', exact: true }).click();
    dialog = page.getByRole('dialog', { name: 'Planejar férias da equipe' });
    await dialog.getByRole('checkbox', { name: /^Colaborador sintético 01/ }).check();
    await dialog.getByRole('checkbox', { name: /^Colaborador sintético 07/ }).check();
    await dialog.getByLabel('Primeiro dia de férias', { exact: true }).fill('2027-02-01');
    await dialog.getByLabel('Quantidade de dias corridos', { exact: true }).fill('10');
    await capture('ferias-coletivas');
    await dialog.getByRole('button', { name: 'Salvar planejamentos', exact: true }).click(); await expect(dialog).toHaveCount(0);
    expect(requests.at(-1).p_records.map(row => row.end_date)).toEqual(['2027-02-10', '2027-02-10']);
    await page.getByRole('button', { name: 'Planejar férias', exact: true }).click();
    await page.getByRole('button', { name: 'Selecionar vários colaboradores', exact: true }).click();
    dialog = page.getByRole('dialog', { name: 'Planejar férias da equipe' });
    await dialog.getByRole('checkbox', { name: /^Colaborador sintético 01/ }).check();
    await dialog.getByRole('checkbox', { name: /^Colaborador sintético 07/ }).check();
    await dialog.getByLabel('Datas por colaborador', { exact: true }).check();
    for (const [name, date] of [['Colaborador sintético 01', '2027-03-01'], ['Colaborador sintético 07', '2027-03-15']]) {
      const person = dialog.getByRole('group', { name, exact: true });
      await person.getByLabel('Primeiro dia de férias', { exact: true }).fill(date);
      await person.getByLabel('Quantidade de dias corridos', { exact: true }).fill('10');
    }
    await dialog.getByRole('button', { name: 'Aprovar férias selecionadas', exact: true }).click(); await expect(dialog).toHaveCount(0);
    expect(requests.at(-1).p_records.map(row => row.start_date)).toEqual(['2027-03-01', '2027-03-15']);
    expect(requests.at(-1).p_approve).toBe(true);
    await expect(page.locator('[data-vacation-status="approved"]:visible').first()).toHaveText('Aprovada');
    await page.goto('ausencias?from=2026-11-02&to=2026-11-03');
    await expect(page.getByRole('heading', { name: 'Indicadores de absenteísmo', exact: true })).toBeVisible();
    await expect(page.locator('.people-kpi').filter({ has: page.getByText('Taxa de absenteísmo', { exact: true }) }).locator('strong')).toHaveText('3,13%');
    await expect(page.locator('.people-kpi').filter({ has: page.getByText('Horas de faltas', { exact: true }) }).locator('strong')).toHaveText('12h');
    await page.getByRole('heading', { name: 'Indicadores de absenteísmo', exact: true }).scrollIntoViewIfNeeded();
    await capture('absenteismo');
    await page.getByText('Buscar colaborador e orientações', { exact: true }).click();
    await page.getByLabel('Buscar colaborador', { exact: true }).fill('QA-0009');
    await expect(page.locator('.people-kpi').filter({ has: page.getByText('Taxa de absenteísmo', { exact: true }) }).locator('strong')).toHaveText('25%');
    await expect(page.locator('.people-kpi').filter({ has: page.getByText('Horas de faltas', { exact: true }) }).locator('strong')).toHaveText('4h');
    await page.getByLabel('Buscar colaborador', { exact: true }).fill('');
    await page.getByLabel('Célula', { exact: true }).selectOption(cells[0].name);
    await page.getByLabel('Turno', { exact: true }).selectOption('1º Turno');
    await expect(page).toHaveURL(/cell=/);
    await expect(page.getByRole('region', { name: 'Absenteísmo por célula e turno' })).toContainText(`${cells[0].name} · 1º Turno`);
    data.allocations = []; data.vacations = [];
    data.schedules = [{ id: 'night-shift', employee_id: data.employees[0].id, employment_id: data.employments[0].id, cell_id: cells[0].id, cell_name: cells[0].name, shift: '3º Turno', work_date: '2026-11-06', starts_at: '2026-11-07T00:00:00Z', ends_at: '2026-11-07T08:00:00Z', break_minutes: 0 }];
    data.absences = [{ id: 'night-absence', employee_id: data.employees[0].id, employment_id: data.employments[0].id, starts_at: '2026-11-07T04:00:00Z', ends_at: '2026-11-07T06:00:00Z', type: 'falta_parcial', status: 'confirmed' }];
    await page.goto('ausencias?from=2026-11-06&to=2026-11-06&shift=3%C2%BA+Turno&absence=night-absence');
    await expect(page.getByRole('region', { name: 'Ausência selecionada' })).toContainText(data.employees[0].name);
    await expect(page.locator('.people-kpi').filter({ has: page.getByText('Taxa de absenteísmo', { exact: true }) }).locator('strong')).toHaveText('25%');
    await expect(page.locator('.people-kpi').filter({ has: page.getByText('Horas de faltas', { exact: true }) }).locator('strong')).toHaveText('2h');
    expect(errors).toEqual([]);
  });
}

for (const width of [1440, 390]) {
  test(`advisory allocation supports a team without schedules ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    const { data, cells } = await vacationReferencesFixture(page, 'light');
    data.schedules = []; data.capacity_models = [];
    data.allocations[0].shift = '1';
    data.allocations[0].allocation_fraction = 0.4;
    const requests = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/rest/v1/rpc/save_people_bulk_v1', async route => {
      const body = route.request().postDataJSON(); requests.push(body);
      const records = body.p_records.map((row, index) => ({ ...row,
        id: `advisory-${index}`, revision: 1,
        employee_id: data.employments.find(employment => employment.id === row.employment_id).employee_id,
        planning_warnings: [{ code: 'HR_ALLOCATION_OVERLAP' }],
      }));
      data.allocations.push(...records);
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ request_id: body.p_request_id, sector_id: data.sector_id, entity: body.p_entity, records }) });
    });
    const dialog = await openRecordEditor(page, 'from=2026-11-23&to=2026-11-23', 'Colaborador sintético 01', 'Alocação');
    await dialog.getByLabel('Selecionar vários colaboradores', { exact: true }).check();
    for (const name of [/^Colaborador sintético 01/, /^Colaborador sintético 07/]) await dialog.getByRole('checkbox', { name }).check();
    await dialog.getByLabel('Célula *', { exact: true }).selectOption(cells[0].id);
    await dialog.getByLabel('Turno *', { exact: true }).selectOption('1º Turno');
    await dialog.getByLabel('Vigente desde *', { exact: true }).fill('2026-11-23');
    await dialog.getByLabel('Último dia de vigência', { exact: true }).fill('2026-11-23');
    await expect(dialog.getByText('Sobreposição no planejamento · pode salvar')).toBeVisible();
    await expect(dialog.getByText(/Colaborador sintético 01: 140%/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Salvar cadastro', exact: true }).click();
    await expect(dialog.getByText('Cadastro salvo com aviso de planejamento')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Salvar cadastro', exact: true })).toHaveCount(0);
    await expect(dialog.getByText('Sobreposição no planejamento · pode salvar')).toHaveCount(0);
    expect(requests).toHaveLength(1);
    expect(requests[0].p_records.every(row => row.allocation_fraction === 1)).toBe(true);
    await mkdir('docs/validation/people-support-20261123', { recursive: true });
    await page.screenshot({ path: `docs/validation/people-support-20261123/alocacao-salva-${width}.png`, animations: 'disabled' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    await dialog.getByRole('button', { name: 'Concluir', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    // A lista "Alocações no período" saiu com a página antiga; editar uma alocação existente
    // (participação no turno) segue coberto em PeopleBulkEditing.test.jsx.
    expect(data.allocations.filter(row => row.id.startsWith('advisory-'))).toHaveLength(2);
    expect(errors).toEqual([]);
  });
}
