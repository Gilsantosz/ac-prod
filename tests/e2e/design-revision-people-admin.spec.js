import { test, expect } from 'playwright/test';
import { mkdir } from 'node:fs/promises';
import { peopleAdminDesignFixture, PEOPLE_DESIGN_RANGE } from './people-admin-design-fixture';

test.use({ serviceWorkers: 'block' });
const usersHeading = process.env.DESIGN_REVIEW_PHASE === 'before' ? 'Controle Operacional & Acessos' : 'Usuários';
const pages = [
  ['people-summary', `pessoas-capacidade?${PEOPLE_DESIGN_RANGE}`, 'Pessoas e capacidade'],
  ['people-team', `pessoas-capacidade?${PEOPLE_DESIGN_RANGE}&view=team`, 'Pessoas e capacidade'],
  ['people-analysis', `pessoas-capacidade?${PEOPLE_DESIGN_RANGE}&view=analysis`, 'Pessoas e capacidade'],
  ['people-references', `pessoas-capacidade?${PEOPLE_DESIGN_RANGE}&tab=references`, 'Referências de pessoas'],
  ['capacity-coverage', `capacidade-pessoas?${PEOPLE_DESIGN_RANGE}&tab=coverage`, 'Capacidade — horas, metas e modelos'],
  ['vacation-planning', `ferias?${PEOPLE_DESIGN_RANGE}&tab=planning`, 'Férias e planejamento'],
  ['vacation-approved', `ferias?${PEOPLE_DESIGN_RANGE}&tab=approved`, 'Férias e planejamento'],
  ['calendar', 'calendario-pessoas?year=2026', 'Calendário de pessoas'],
  ['absences', `ausencias?${PEOPLE_DESIGN_RANGE}`, 'Ausências'],
  ['capacity', `capacidade-pessoas?${PEOPLE_DESIGN_RANGE}`, 'Capacidade — horas, metas e modelos'],
  ['capacity-models', `capacidade-pessoas?${PEOPLE_DESIGN_RANGE}&tab=models`, 'Capacidade — horas, metas e modelos'],
  ['capacity-scenarios', `capacidade-pessoas?${PEOPLE_DESIGN_RANGE}&tab=scenarios`, 'Capacidade — horas, metas e modelos'],
  ['operators-list', 'operadores', 'Gestão de Operadores'],
  ['users-accounts', 'usuarios', usersHeading],
  ['users-scopes', 'usuarios?tab=scopes', usersHeading],
  ['sectors', 'setores', 'Setores'],
  ['cells', 'celulas-metas?tab=cells', 'Células, Máquinas e Metas'],
  ['cells-goals', 'celulas-metas?tab=goals', 'Células, Máquinas e Metas'],
  ['cells-links', 'celulas-metas?tab=links', 'Células, Máquinas e Metas'],
];
for (const config of [{ width: 1440, height: 1000, theme: 'light' }, { width: 390, height: 844, theme: 'dark' }]) {
  test(`people and admin composition ${config.width} ${config.theme}`, async ({ page }) => {
    test.setTimeout(180000);
    await page.setViewportSize({ width: config.width, height: config.height });
    const { writes } = await peopleAdminDesignFixture(page, config.theme);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const phase = process.env.DESIGN_REVIEW_PHASE || 'after';
    await mkdir(`docs/design-revision/evidence/${phase}`, { recursive: true });
    for (const [id, route, title] of pages) {
      await page.goto(route);
      await expect(page.getByRole('heading', { name: title, exact: true }).first()).toBeVisible();
      await expect(page.getByText('Carregando a base autorizada do setor...', { exact: true })).toHaveCount(0);
      if (id.startsWith('cells')) await expect(page.locator('.cells-kpi-card').first().locator('strong')).toHaveText('3');
      await page.waitForTimeout(350);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), id).toBe(true);
      await page.screenshot({ path: `docs/design-revision/evidence/${phase}/${id}-${config.width}-${config.theme}.png`, fullPage: true });
    }
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
  });
}

for (const config of [{ width: 1440, height: 1000, theme: 'light' }, { width: 390, height: 844, theme: 'dark' }]) {
  test(`people and admin preserved controls ${config.width} ${config.theme}`, async ({ page }) => {
    test.skip(process.env.DESIGN_REVIEW_PHASE === 'before', 'A base anterior não contém a composição revisada; comparação visual usa os casos composition.');
    test.setTimeout(180000);
    await page.setViewportSize({ width: config.width, height: config.height });
    const { writes } = await peopleAdminDesignFixture(page, config.theme);
    const screenshot = async id => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), id).toBe(true);
      await page.screenshot({ path: `docs/design-revision/evidence/after/${id}-${config.width}-${config.theme}.png`, fullPage: true });
    };
    await page.goto(`pessoas-capacidade?${PEOPLE_DESIGN_RANGE}`);
    await expect(page.getByRole('heading', { name: 'Impacto das férias na equipe por dia', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Férias no período', exact: true })).toBeVisible();
    const left = await page.getByRole('heading', { name: 'Impacto das férias na equipe por dia', exact: true }).boundingBox();
    const right = await page.getByRole('heading', { name: 'Férias no período', exact: true }).boundingBox();
    if (config.width > 1000) expect(Math.abs(left.y - right.y)).toBeLessThan(3);
    await page.locator('.people-workspace-navigation > summary').click();
    await expect(page.getByRole('navigation', { name: 'Pessoas e capacidade', exact: true }).getByRole('link', { name: 'Férias', exact: true })).toBeVisible();

    await page.goto(`pessoas-capacidade?${PEOPLE_DESIGN_RANGE}&view=analysis`);
    await expect(page.getByRole('img', { name: 'Gráfico de rosca das situações de férias' })).toBeVisible();
    await expect(page.locator('.people-charts-grid > section')).toHaveCount(3);

    await page.goto('operadores');
    await expect(page.getByRole('table', { name: 'Lista de operadores', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Cartões', exact: true }).click();
    await expect(page.getByRole('table', { name: 'Lista de operadores', exact: true })).toHaveCount(0);
    await screenshot('operators-cards');
    await page.getByRole('button', { name: 'Lista', exact: true }).click();
    await page.getByRole('button', { name: 'Editar Ana Sintética', exact: true }).click();
    const operatorEditor = page.getByRole('dialog', { name: 'Editar Operador', exact: true });
    await expect(operatorEditor.getByText('Acesso à coleta e jornada')).toBeVisible();
    await expect(operatorEditor.getByLabel('Máquina Principal', { exact: true })).toBeVisible();
    await screenshot('operator-editor');
    await operatorEditor.getByRole('button', { name: 'Cancelar', exact: true }).click();

    await page.goto('usuarios');
    await page.getByRole('button', { name: /Ana Sintética qa1@example.test/ }).click();
    const userDetail = page.getByRole('region', { name: 'Detalhes e permissões do usuário selecionado' });
    await expect(userDetail).toContainText('qa1@example.test');
    await expect(userDetail.getByRole('button', { name: 'Visualizar Painéis', exact: true })).toBeDisabled();
    await userDetail.getByRole('tab', { name: 'Escopo pessoas', exact: true }).click();
    await expect(userDetail.getByRole('heading', { name: 'Equipe de Pessoas e Capacidade', exact: true })).toBeVisible();
    await userDetail.getByRole('tab', { name: 'Escopo setor', exact: true }).click();
    await expect(userDetail).toContainText('Corte LSM');
    await userDetail.getByTitle('Editar colaborador', { exact: true }).click();
    await expect(page.getByRole('region', { name: 'Permissões por página', exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Buscar contas', exact: true })).toBeDisabled();
    await page.getByLabel('Celular de contato / Telegram (opcional)', { exact: true }).fill('11966666666');
    await screenshot('user-permissions-editor');
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Buscar contas', exact: true })).toBeEnabled();

    await page.goto('celulas-metas?tab=cells');
    const collapse = page.getByRole('button', { name: 'Recolher máquinas de Corte LSM', exact: true });
    await expect(collapse).toHaveAttribute('aria-expanded', 'true');
    await page.getByLabel('Ações da máquina Máquina sintética de corte', { exact: true }).click();
    await expect(page.getByRole('button', { name: 'Editar máquina Máquina sintética de corte em Corte LSM', exact: true })).toBeVisible();
    await page.getByLabel('Ações da máquina Máquina sintética de corte', { exact: true }).click();
    await collapse.click();
    const expand = page.getByRole('button', { name: 'Expandir máquinas de Corte LSM', exact: true });
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await expand.click();
    await page.getByRole('tab', { name: /Vínculos/, exact: false }).click();
    await expect(page.getByRole('region', { name: 'Vínculos de operadores por célula', exact: true })).toContainText('Ana Sintética');

    await page.goto(`ferias?${PEOPLE_DESIGN_RANGE}&tab=planning`);
    await page.getByText('Gerador automático de férias', { exact: true }).click();
    await page.getByLabel('Dias por colaborador', { exact: true }).fill('15');
    await page.getByRole('button', { name: 'Gerar melhores datas', exact: true }).click();
    await expect(page.getByText(/sugestões geradas/, { exact: false })).toBeVisible();
    await page.getByText(/sugestões geradas/, { exact: false }).scrollIntoViewIfNeeded();
    await screenshot('vacation-auto-planner');
    expect(writes).toEqual([]);
  });
}
