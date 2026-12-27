import { expect, test } from 'playwright/test';

// Synthetic users and records only; all Supabase HTTP traffic is intercepted.
const ADMIN = '00000000-0000-4000-8000-000000000001';
const LSM = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const CS = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const seedCells = [
  {
    id: 'cell-bordo',
    name: 'Bordo',
    active: true,
    shift_hours: { shift1: 8, shift2: 7, shift3: 6 },
    notes: 'Linha de borda',
  },
  {
    id: 'cell-corte',
    name: 'Corte',
    active: true,
    shift_hours: { shift1: 8, shift2: 7, shift3: 6 },
  },
  { id: 'cell-capas', name: 'Capas Fechadas', active: false },
];
const seedMachines = [
  {
    id: 'machine-bordo',
    cell_name: 'Bordo',
    name: 'Homag',
    station_name: '01',
    metric_unit: 'meters',
    active: true,
  },
  {
    id: 'machine-corte',
    cell_name: 'Corte',
    name: 'Serra',
    station_name: '02',
    metric_unit: 'pieces',
    active: true,
  },
];
const seedGoals = [
  {
    id: 'goal-bordo',
    date: '2026-09-28',
    shift: '1º Turno',
    cell_name: 'Bordo',
    metric_unit: 'meters',
    metric_unit_label: 'metros',
    target: 3000,
    capacity: 4000,
  },
  {
    id: 'goal-corte',
    date: '2026-09-28',
    shift: '2º Turno',
    cell_name: 'Corte',
    metric_unit: 'sheets',
    metric_unit_label: 'chapas',
    target: 150,
    capacity: 150,
  },
];
const seedOperators = [
  {
    id: 'op-bordo',
    name: 'Operadora sintética',
    login_name: 'teste.bordo',
    registration_normalized: '12345',
    registration: '12345',
    active: true,
    cells: ['Bordo'],
    primary_cell_id: 'cell-bordo',
    primary_machine_id: 'machine-bordo',
    primary_cell: { id: 'cell-bordo', name: 'Bordo' },
    primary_machine: { id: 'machine-bordo', name: 'Homag' },
    cell_assignments: [{ cell_id: 'cell-bordo', active: true }],
    machine_assignments: [{ machine_id: 'machine-bordo', active: true }],
    shift: '1º Turno',
    shift_start_time: '06:00:00',
    shift_end_time: '14:00:00',
    replacement_enabled: true,
  },
  {
    id: 'op-corte',
    name: 'Operador de corte',
    login_name: 'teste.corte',
    registration_normalized: '98765',
    registration: '98765',
    active: false,
    cells: ['Corte'],
    primary_cell_id: 'cell-corte',
    primary_cell: { id: 'cell-corte', name: 'Corte' },
    cell_assignments: [{ cell_id: 'cell-corte', active: true }],
    machine_assignments: [],
    shift: '3º Turno',
  },
];
async function fixture(page) {
  const state = {
    cells: structuredClone(seedCells),
    machines: structuredClone(seedMachines),
    goals: structuredClone(seedGoals),
    operators: structuredClone(seedOperators),
    writes: [],
    requests: [],
    failGoals: false,
  };
  const user = {
    id: ADMIN,
    email: 'admin.fixture@example.test',
    aud: 'authenticated',
    role: 'authenticated',
    app_metadata: { provider: 'email' },
    user_metadata: {},
    created_at: new Date().toISOString(),
  };
  const profile = {
    ...user,
    name: 'Administrador sintético',
    role: 'admin',
    active: true,
    permissions: {},
  };
  const encode = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: ADMIN, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.fixture-only`;
  const sectors = [
    { id: LSM, name: 'LSM', cells: seedCells },
    { id: CS, name: 'CS', cells: [] },
  ].map((s) => ({
    ...s,
    active: true,
    updated_at: 'fixture-1',
    operators: [],
    operator_ids: [],
    profile_ids: [ADMIN],
  }));
  await page.route('**://*.supabase.co/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    const name = url.pathname
      .split('/')
      .pop()
      .replace(/^ws_data_/, '');
    const header = req.headers()['x-client-info'];
    const sector = header?.startsWith('acprod-workspace/1/')
      ? header.slice(19)
      : null;
    state.requests.push({ name, sector, method: req.method() });
    const respond = (data, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: { 'content-range': '0-0/1' },
        body: status === 204 ? '' : JSON.stringify(data),
      });
    if (url.pathname.includes('/auth/v1/')) {
      if (name === 'token')
        return respond({
          access_token: token,
          refresh_token: 'synthetic-refresh',
          token_type: 'bearer',
          expires_in: 3600,
          user,
        });
      if (name === 'user') return respond(user);
      return respond({}, 204);
    }
    if (name === 'profiles')
      return respond(
        req.headers().accept?.includes('object+json') ? profile : [profile],
      );
    if (name === 'list_sectors_v1') return respond(sectors);
    if (name === 'get_sector_access_status_v1')
      return respond({ enforced: true, can_manage: true });
    if (name === 'get_workspace_release_v1')
      return respond({ version: 1, scoped_relations: [] });
    if (name === 'get_active_sector_context_v1')
      return respond(
        sectors.find((s) => s.id === req.postDataJSON()?.p_sector_id),
      );
    // These fixtures contain legacy operators without linked People records.
    // The editor still requires a valid directory response for the chosen sector.
    if (name === 'get_operator_employee_candidates_v1')
      return respond({ sector_id: sector, available: false, candidates: [] });
    if (name === 'logout_operator_session') return respond({ success: true });
    if (url.pathname.includes('/functions/v1/'))
      return respond({ success: true });
    if (name === 'admin_upsert_operator_v2') {
      const body = req.postDataJSON();
      state.writes.push({ name, body, sector });
      const op = state.operators.find((o) => o.id === body.p_operator_id);
      if (op)
        Object.assign(op, body.p_data, {
          primary_cell: state.cells.find(
            (c) => c.id === body.p_data.primary_cell_id,
          ),
          primary_machine: state.machines.find(
            (m) => m.id === body.p_data.primary_machine_id,
          ),
        });
      return respond({ success: true, operator: op });
    }
    const arrays = {
      cells: 'cells',
      production_machines: 'machines',
      production_daily_goals: 'goals',
      operators: 'operators',
    };
    const key = arrays[name];
    if (key) {
      const id = url.searchParams.get('id')?.slice(3);
      const one = req.headers().accept?.includes('object+json');
      if (req.method() !== 'GET') {
        const raw = req.postDataJSON();
        const body = Array.isArray(raw) ? raw : [raw];
        state.writes.push({ name, method: req.method(), body, sector });
        if (req.method() === 'PATCH')
          state[key] = state[key].map((row) =>
            row.id === id ? { ...row, ...body[0] } : row,
          );
        if (req.method() === 'POST')
          for (const row of body) {
            const existing =
              key === 'goals' &&
              state.goals.find((g) =>
                ['date', 'shift', 'cell_name', 'metric_unit'].every(
                  (k) => g[k] === row[k],
                ),
              );
            if (existing) Object.assign(existing, row);
            else
              state[key].push({
                id: `${key}-${state[key].length + 1}`,
                ...row,
              });
          }
        return respond(
          one
            ? state[key].find((row) => row.id === id) || state[key].at(-1)
            : state[key],
        );
      }
      if (key === 'goals' && state.failGoals)
        return respond(
          { message: 'synthetic read failure', code: 'XX000' },
          500,
        );
      let rows = sector === CS ? [] : state[key];
      if (key === 'operators') {
        const detailed = url.searchParams
          .get('select')
          ?.includes('cell_assignments:');
        if (detailed && state.detailGate) await state.detailGate;
        // The links page reads raw rows. It must not seed the assignment editor's cache.
        if (!detailed)
          rows = rows.map(
            ({
              primary_cell,
              primary_machine,
              cell_assignments,
              machine_assignments,
              ...raw
            }) => raw,
          );
      }
      if (key === 'machines' && state.machineGate) await state.machineGate;
      if (id) rows = rows.filter((row) => row.id === id);
      if (url.searchParams.get('active') === 'eq.true')
        rows = rows.filter((row) => row.active !== false);
      if (key === 'goals') {
        const date = url.searchParams.get('date')?.slice(4);
        if (date) rows = rows.filter((row) => row.date <= date);
        const rangeStart = Number(
          req.headers().range?.split('-')[0] ||
            url.searchParams.get('offset') ||
            0,
        );
        rows = rows.slice(rangeStart);
      }
      return respond(one ? rows[0] || {} : rows);
    }
    if (url.pathname.includes('/rest/v1/'))
      return respond(req.headers().accept?.includes('object+json') ? {} : []);
    return respond({});
  });
  await page.goto('login');
  await page.getByLabel(/E-mail Corporativo/i).fill(user.email);
  await page.getByLabel('Senha', { exact: true }).fill('SyntheticFixture123!');
  await page.getByRole('button', { name: /Entrar no Leo Flow/i }).click();
  await page
    .getByRole('button', { name: 'Entrar no setor LSM', exact: true })
    .click();
  await expect(page.getByLabel('Trocar setor')).toHaveValue(LSM);
  await page.goto('celulas-metas');
  await showCellCards(page);
  await expect(page.getByTestId('cell-card')).toHaveCount(3);
  return state;
}
async function showCellCards(page) {
  const cards = page.getByRole('group', { name: 'Visualização das células', exact: true }).getByRole('button', { name: 'Cards', exact: true });
  await cards.click();
  await expect(cards).toHaveAttribute('aria-pressed', 'true');
}
async function showOperatorCards(page) {
  const cards = page.getByRole('group', { name: 'Visualização de operadores', exact: true }).getByRole('button', { name: 'Cartões', exact: true });
  await cards.click();
  await expect(cards).toHaveAttribute('aria-pressed', 'true');
}
async function select(page, label, option) {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}
async function goals(page) {
  await page.getByRole('tab', { name: 'Metas Produtivas' }).click();
  await page.getByLabel('Data das metas').fill('2026-10-11');
  await expect(page.getByLabel('Valor da meta')).toHaveValue('3000');
}

test('filtros combinados, detalhes e cadastro/edição de posto mantêm dados reais da seleção', async ({
  page,
}) => {
  const state = await fixture(page);
  await page.getByLabel('Filtrar por máquina', { exact: true }).selectOption('Serra');
  await expect(page.getByTestId('cell-card')).toHaveCount(1);
  await expect(
    page.getByRole('heading', { name: 'Corte', exact: true }),
  ).toBeVisible();
  await page.getByLabel('Filtrar por máquina', { exact: true }).selectOption('');
  await page.getByLabel('Pesquisar células', { exact: true }).fill('Bordo');
  await page.getByRole('button', { name: 'Detalhes de Bordo' }).click();
  await expect(page.getByRole('dialog')).toContainText('Linha de borda');
  await page.getByRole('button', { name: 'Editar esta célula' }).click();
  await page.getByLabel('Horas 2º Turno').fill('7.5');
  await page.getByRole('button', { name: 'Atualizar célula' }).click();
  await expect(page.getByTestId('cell-card')).toContainText('2º · 7,5h');
  await page.getByRole('button', { name: 'Adicionar máquina em Bordo' }).click();
  await page.getByLabel('Máquina/Posto', { exact: true }).fill('Posto de teste');
  await page.getByRole('button', { name: 'Cadastrar', exact: true }).click();
  await expect(page.getByTestId('cell-card')).toContainText('Posto de teste');
  await page
    .getByRole('switch', {
      name: 'Máquina Posto de teste ativa em Bordo',
      exact: true,
    })
    .click();
  await expect(
    page.getByRole('switch', {
      name: 'Máquina Posto de teste ativa em Bordo',
      exact: true,
    }),
  ).toHaveAttribute('aria-checked', 'false');
  await expect
    .poll(() => state.machines.find((m) => m.name === 'Posto de teste')?.active)
    .toBe(false);
  await page
    .getByRole('button', { name: 'Editar máquina Posto de teste em Bordo' })
    .click();
  await page.getByLabel('Código da máquina ou do posto').fill('03');
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByTestId('cell-card')).toContainText('03 · peças');
  await page
    .getByRole('switch', { name: 'Célula Bordo ativa', exact: true })
    .click();
  await expect(
    page.getByRole('switch', { name: 'Célula Bordo ativa', exact: true }),
  ).toHaveAttribute('aria-checked', 'false');
  await page.getByLabel('Situação das células', { exact: true }).selectOption('active');
  await expect(
    page.getByText('Nenhuma célula encontrada', { exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Limpar filtros', exact: true })
    .click();
  await expect(page.getByTestId('cell-card')).toHaveCount(3);
  expect(state.writes.every((w) => w.sector === LSM)).toBe(true);
});

test('metas herdadas, revisão de unidade e navegação de data não recuperam uma unidade antiga', async ({
  page,
}) => {
  const state = await fixture(page);
  await goals(page);
  await expect(page.getByText(/Meta herdada de 28\/09\/2026/)).toBeVisible();
  const row = page.getByRole('row').filter({
    has: page.getByRole('rowheader', { name: 'Bordo', exact: true }),
  });
  await expect(row).toContainText('75% da cap.');
  await expect(row).toContainText('28/09/2026');
  await select(page, 'Unidade da meta', 'peças');
  await page.getByLabel('Valor da meta').fill('3200');
  await page.getByRole('button', { name: 'Salvar meta', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Atualizar meta', exact: true }),
  ).toBeVisible();
  await expect(row).toContainText('peças');
  await expect(row).not.toContainText('metros');
  expect(state.goals.filter((g) => g.cell_name === 'Bordo')).toHaveLength(2);
  await page.getByRole('button', { name: 'Próximo dia', exact: true }).click();
  await expect(page.getByLabel('Data das metas')).toHaveValue('2026-10-12');
  await expect(page.getByLabel('Valor da meta')).toHaveValue('3200');
  await expect(page.getByText(/Meta herdada de 11\/10\/2026/)).toBeVisible();
  await page.getByRole('button', { name: 'Dia anterior', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Atualizar meta', exact: true }),
  ).toBeVisible();
});

test('duplicação e importação continuam conectadas ao formulário e à tabela', async ({
  page,
}) => {
  const state = await fixture(page);
  await goals(page);
  await page.getByRole('button', { name: 'Duplicar dia anterior' }).click();
  await expect(
    page.getByRole('button', { name: 'Atualizar meta', exact: true }),
  ).toBeVisible();
  expect(state.goals.filter((g) => g.date === '2026-10-11')).toHaveLength(2);
  await expect(
    page.getByRole('button', { name: 'Importar planilha', exact: true }),
  ).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'metas.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'celula,turno,unidade,capacidade,meta,data\nCorte,1º Turno,peças,400,300,2026-10-11\n',
    ),
  });
  await expect(
    page.getByRole('heading', { name: 'Metas vigentes na data (3)' }),
  ).toBeVisible();
  expect(
    state.goals.find((g) => g.cell_name === 'Corte' && g.shift === '1º Turno')
      ?.target,
  ).toBe(300);
});

test('vínculos, filtros de operadores, edição e ações continuam no setor escolhido', async ({
  page,
}) => {
  const state = await fixture(page);
  await page.getByRole('tab', { name: 'Vínculos', exact: true }).click();
  await expect(
    page.getByText('Operadora sintética', { exact: true }),
  ).toBeVisible();
  await page
    .getByRole('link', { name: 'Acessar Operadores', exact: true })
    .click();
  await expect(page).toHaveURL(/\/operadores$/);
  await showOperatorCards(page);
  await expect(page.getByTestId('operator-card')).toHaveCount(2);
  await page
    .getByLabel('Filtrar operadores por turno')
    .selectOption('3º Turno');
  await expect(page.getByTestId('operator-card')).toHaveCount(1);
  await page.getByLabel('Filtrar operadores por turno').selectOption('all');
  await page
    .getByLabel('Filtrar operadores por célula')
    .selectOption('cell-bordo');
  await expect(page.getByTestId('operator-card')).toHaveCount(1);
  await expect(page.getByTestId('operator-card')).toContainText('Homag');
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  await page.getByLabel('Horário Fim').fill('15:00');
  await page
    .getByRole('button', { name: 'Salvar Alterações', exact: true })
    .click();
  await expect(page.getByTestId('operator-card')).toContainText(
    '06:00 – 15:00',
  );
  expect(
    state.writes.find((w) => w.name === 'admin_upsert_operator_v2')?.body
      .p_data,
  ).toMatchObject({
    cell_ids: ['cell-bordo'],
    machine_ids: ['machine-bordo'],
  });
  await page
    .getByRole('button', { name: 'Mais ações para Operadora sintética' })
    .click();
  await page
    .getByRole('menuitem', { name: 'Desativar operador', exact: true })
    .click();
  await expect(page.getByTestId('operator-card')).toContainText('Inativo');
  await expect(page.getByTestId('operator-card')).not.toContainText('12345');
  await page.getByRole('button', { name: 'Acessos', exact: true }).click();
  await expect(
    page.getByText(
      'Nenhuma tentativa de acesso registrada para este operador.',
      { exact: true },
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Fechar', exact: true }).click();
  await page.getByLabel('Trocar setor').selectOption(CS);
  await expect(
    page.getByText('Nenhum operador encontrado', { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId('operator-card')).toHaveCount(0);
  await expect(page.getByLabel('Filtrar operadores por célula')).toHaveValue(
    'all',
  );
  await page.goto('celulas-metas');
  await showCellCards(page);
  await expect(page.getByRole('heading', { name: 'Nenhuma célula encontrada', exact: true })).toBeVisible();
  await expect(page.getByTestId('cell-card')).toHaveCount(0);
  expect(
    state.requests
      .filter((r) =>
        [
          'cells',
          'operators',
          'production_machines',
          'production_daily_goals',
          'get_operator_employee_candidates_v1',
        ].includes(r.name),
      )
      .every((r) => [LSM, CS].includes(r.sector)),
  ).toBe(true);
});

for (const width of [390, 1586])
  test(`três abas e operadores funcionam em ${width}px sem transbordar a página`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1050 });
    await fixture(page);
    for (const tab of ['Células e Máquinas', 'Metas Produtivas', 'Vínculos']) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      await expect(page.getByRole('tabpanel', { name: tab, exact: true })).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `tmp/management-${width}-${tab.startsWith('Células') ? 'cells' : tab.startsWith('Metas') ? 'goals' : 'links'}.png`,
        fullPage: true,
      });
    }
    await page.getByRole('link', { name: 'Acessar Operadores' }).click();
    await showOperatorCards(page);
    await expect(page.getByTestId('operator-card')).toHaveCount(2);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `tmp/management-${width}-operators.png`,
      fullPage: true,
    });
    await page
      .getByRole('button', { name: 'Novo Operador', exact: true })
      .click();
    await expect(page.getByLabel('Nome Completo')).toBeVisible();
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  });

test('atalho de vínculos aguarda cadastros completos antes de permitir edição', async ({
  page,
}) => {
  const state = await fixture(page);
  await page.getByRole('tab', { name: 'Vínculos', exact: true }).click();
  await expect(
    page.getByText('Operadora sintética', { exact: true }),
  ).toBeVisible();
  let releaseDetails, releaseMachines;
  state.detailGate = new Promise((resolve) => {
    releaseDetails = resolve;
  });
  state.machineGate = new Promise((resolve) => {
    releaseMachines = resolve;
  });
  await page
    .getByRole('link', { name: 'Acessar Operadores', exact: true })
    .click();
  await showOperatorCards(page);
  await expect(
    page.getByText('Carregando operadores e vínculos...', { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId('operator-card')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Novo Operador', exact: true }),
  ).toBeDisabled();
  releaseDetails();
  await expect(page.getByTestId('operator-card')).toHaveCount(0);
  releaseMachines();
  await expect(page.getByTestId('operator-card')).toHaveCount(2);
  await expect(page.getByText(/Sem célula vinculada/)).toHaveCount(0);
  const card = page
    .getByTestId('operator-card')
    .filter({ hasText: 'Operadora sintética' });
  await expect(card).toContainText('Homag');
  await card.getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(page.getByLabel('Célula Principal')).toHaveValue('cell-bordo');
  await expect(page.getByLabel('Máquina Principal')).toHaveValue(
    'machine-bordo',
  );
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  expect(state.writes).toHaveLength(0);
});

for (const width of [390, 1280, 1586])
  test(`operadores compactos: nomes longos, paginação e formulário em ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1050 });
    const state = await fixture(page);
    state.operators = Array.from({ length: 27 }, (_, i) => ({
      ...structuredClone(seedOperators[0]),
      id: `op-list-${i}`,
      name:
        i === 26
          ? 'Pessoa exclusiva da última página'
          : `Adriana/usinagem de produção ${i + 1}`,
      login_name: `teste.operador.${i + 1}`,
    }));
    await page.getByRole('tab', { name: 'Vínculos', exact: true }).click();
    await page
      .getByRole('link', { name: 'Acessar Operadores', exact: true })
      .click();
    await showOperatorCards(page);
    await expect(page.getByTestId('operator-card')).toHaveCount(12);
    await expect(
      page.getByRole('navigation', { name: 'Paginação de operadores' }),
    ).toContainText('1–12 de 27 operadores');
    const sizes = await page.getByTestId('operator-card').evaluateAll((cards) =>
      cards.map((card) => {
        const box = card.getBoundingClientRect(),
          name = card.querySelector('h2').getBoundingClientRect();
        return {
          height: box.height,
          width: box.width,
          x: box.x,
          nameWidth: name.width,
        };
      }),
    );
    expect(new Set(sizes.map((s) => Math.round(s.x))).size).toBe(
      width === 390 ? 1 : width === 1280 ? 3 : 4,
    );
    expect(Math.max(...sizes.map((s) => s.height))).toBeLessThan(300);
    expect(
      Math.max(...sizes.map((s) => s.height)) -
        Math.min(...sizes.map((s) => s.height)),
    ).toBeLessThan(2);
    expect(sizes.every((s) => s.nameWidth > s.width - 90)).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `tmp/operators-compact-${width}.png`,
      fullPage: true,
    });
    await page
      .getByRole('button', { name: 'Próxima página de operadores' })
      .click();
    await expect(
      page.getByRole('navigation', { name: 'Paginação de operadores' }),
    ).toContainText('13–24 de 27 operadores');
    await page
      .getByRole('button', { name: 'Próxima página de operadores' })
      .click();
    await expect(page.getByTestId('operator-card')).toHaveCount(3);
    await page.getByLabel('Buscar operadores').fill('exclusiva');
    await expect(page.getByTestId('operator-card')).toHaveCount(1);
    await expect(
      page.getByRole('navigation', { name: 'Paginação de operadores' }),
    ).toContainText('1–1 de 1 operadores');
    await page.getByLabel('Buscar operadores').fill('');
    await page.getByLabel('Por página', { exact: true }).selectOption('24');
    await expect(page.getByTestId('operator-card')).toHaveCount(24);
    await page
      .getByRole('button', { name: 'Novo Operador', exact: true })
      .click();
    await expect(page.getByLabel('Nome Completo')).toBeVisible();
    const editor = page.getByTestId('operator-form');
    const form = await editor.boundingBox();
    // The reference layout intentionally groups the form in two desktop
    // columns. Keep its 1024px cap and viewport clearance instead of restoring
    // the former 580px single-column presentation.
    expect(form.width).toBeLessThanOrEqual(Math.min(1024, width - 32));
    expect(form.x).toBeGreaterThanOrEqual(16);
    expect(form.x + form.width).toBeLessThanOrEqual(width - 16);
    expect(form.height).toBeLessThanOrEqual(
      (width === 390 ? 844 : 1050) * 0.88 + 1,
    );
    const fields = [
      'Nome Completo', 'Matrícula', 'Login (gerado)', 'Turno Padrão',
      'Horário Início', 'Horário Fim', 'Célula Principal', 'Máquina Principal',
    ];
    for (const name of fields) {
      const field = editor.getByLabel(name, { exact: true });
      await field.scrollIntoViewIfNeeded();
      await expect(field).toBeInViewport();
    }
    const permission = editor.getByRole('checkbox', { name: /Liberação para reposição/ });
    await permission.scrollIntoViewIfNeeded();
    await expect(permission).toBeInViewport();
    for (const name of ['Cancelar', 'Salvar Alterações']) {
      await expect(editor.getByRole('button', { name, exact: true })).toBeInViewport();
    }
    expect(await editor.locator('form').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.getByLabel('Célula Principal').selectOption('cell-bordo');
    await page.getByLabel('Máquina Principal').selectOption('machine-bordo');
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    expect(state.writes).toHaveLength(0);
    if (width === 1586) {
      await page.getByRole('switch', { name: 'Modo escuro', exact: true }).click();
      await expect(page.locator('html')).toHaveClass(/dark/);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: 'tmp/operators-compact-dark.png',
        fullPage: true,
      });
    }
  });
