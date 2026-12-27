import { expect, test } from 'playwright/test';
const ADMIN = '00000000-0000-4000-8000-000000000001';
const LSM = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  CS = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
async function fixture(page) {
  await page.routeWebSocket('**://*.supabase.co/**', (socket) =>
    socket.close(),
  );
  await page.clock.setFixedTime(new Date('2026-10-11T15:00:00Z'));
  const state = { denied: false, requests: [], boardDenied: false };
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
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const token = `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ sub: ADMIN, role: 'authenticated', exp: 2100000000 })}.fixture-only`;
  const sectors = [
    {
      id: LSM,
      name: 'LSM',
      cells: [
        { id: 'cell-corte', name: 'Corte', active: true },
        { id: 'cell-bordo', name: 'Bordo', active: true },
      ],
    },
    { id: CS, name: 'CS', cells: [] },
  ].map((s) => ({
    ...s,
    active: true,
    updated_at: 'fixture-1',
    operators: [],
    operator_ids: [],
    profile_ids: [ADMIN],
  }));
  const group = (ids, quantity, cell = 'Corte', unit = 'pieces') => ({
    cell,
    cell_key: cell.toLowerCase(),
    unit,
    quantity,
    entry_count: 1,
    member_ids: ids,
    members: ids.map((id) => ({
      operator_id: id,
      name: `Pessoa ${id.toUpperCase()}`,
    })),
  });
  const groups = [
    group(['a'], 30),
    group(['a', 'b'], 100),
    group(['b', 'a'], 40),
    group(['a', 'b', 'c'], 60),
    group([], 20),
    group(['a'], 12.75, 'Bordo', 'meters'),
  ];
  const lots = [
    'imported',
    'released',
    'cut',
    'edge',
    'drill',
    'cnc',
    'joinery',
    'separation',
    'packaging',
    'waiting_shipping',
    'shipping',
    'completed',
  ].map((stage, i) => ({
    id: `lot-${i}`,
    lot_code: `TESTE-${i}`,
    customer_name: 'Cliente sintético',
    current_stage: stage,
    planned_quantity: 10,
    status: stage === 'completed' ? 'completed' : 'active',
    created_at: '2026-10-01T12:00:00Z',
  }));
  await page.route('**://*.supabase.co/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      name = url.pathname
        .split('/')
        .pop()
        .replace(/^ws_data_/, '');
    const sector = req.headers()['x-client-info']?.slice(19);
    state.requests.push({
      name,
      sector,
      body: req.method() === 'POST' ? req.postDataJSON() : null,
    });
    const respond = (data, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: {
          'access-control-expose-headers': 'content-range',
          'content-range': Array.isArray(data)
            ? `0-${Math.max(0, data.length - 1)}/${data.length}`
            : '0-0/1',
        },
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
    if (url.pathname.includes('/functions/v1/'))
      return respond({ success: true });
    if (name === 'get_gamification_production_v1') {
      if (state.denied)
        return respond(
          {
            message: 'Sem autorização sintética para o ranking.',
            code: '42501',
          },
          403,
        );
      const month = req.postDataJSON()?.p_from?.slice(0, 7);
      return respond({
        groups:
          sector === CS ? [] : month === '2026-10' ? groups : [group(['a'], 7)],
        active_teams: [],
        attribution_policy: 'equal_share_v1',
        generated_at: '2026-10-11T15:00:00Z',
      });
    }
    if (name === 'get_traceability_piece_groups_v1')
      return respond({
        version: 1,
        groups: [],
        rejected: [],
        latest_approved: [],
        piece_count: 0,
      });
    if (['production_lots', 'active_traceability_lots'].includes(name))
      return state.boardDenied
        ? respond({ message: 'Falha sintética do quadro', code: 'XX000' }, 500)
        : respond(sector === CS ? [] : lots);
    if (name === 'production_entries')
      return respond(
        sector === CS
          ? []
          : [
              {
                id: 'entry',
                date: '2026-10-01',
                cell: 'Corte',
                shift: '1º Turno',
                metric_unit: 'pieces',
                pieces_quantity: 100,
                produced: 100,
                scrap: 0,
              },
            ],
      );
    if (name === 'production_daily_goals')
      return respond(
        sector === CS
          ? []
          : [
              {
                id: 'goal',
                date: '2026-09-01',
                cell_name: 'Corte',
                shift: '1º Turno',
                metric_unit: 'pieces',
                target: 100,
              },
            ],
      );
    if (name === 'workday_calendar')
      return respond(
        Array.from({ length: 31 }, (_, i) => ({
          id: `d${i}`,
          date: `2026-10-${String(i + 1).padStart(2, '0')}`,
          is_workday: i === 0,
        })),
      );
    if (name === 'cells') return respond(sector === CS ? [] : sectors[0].cells);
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
  return state;
}
async function month(page, label) {
  await page.getByRole('combobox', { name: 'Mês', exact: true }).click();
  await page.getByRole('option', { name: label, exact: true }).click();
}
async function noOverflow(page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
}
async function enableDarkMode(page) {
  const open = page.getByRole('button', { name: 'Abrir menu', exact: true });
  const mobile = await open.isVisible();
  if (mobile) await open.click();
  const theme = page.getByRole('switch', { name: 'Modo escuro', exact: true });
  if (await theme.getAttribute('aria-checked') !== 'true') await theme.click();
  await expect(theme).toHaveAttribute('aria-checked', 'true');
  if (mobile) await page.getByRole('button', { name: 'Fechar menu', exact: true }).click();
}
for (const width of [390, 1280, 1586]) {
  test(`Kanban navega com cliques, atalhos e teclado em ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 920 });
    await page.emulateMedia({
      reducedMotion: width === 390 ? 'reduce' : 'no-preference',
    });
    const state = await fixture(page);
    await page.goto('rastreabilidade');
    const board = page.getByRole('region', {
      name: 'Colunas das etapas de produção',
    });
    await expect(board.locator('[data-stage]')).toHaveCount(12);
    await expect(board.locator('[data-stage="drill"]')).toContainText('Furação');
    expect(state.requests.some(request => request.name === 'active_traceability_lots')).toBe(true);
    await page.screenshot({
      path: test.info().outputPath(`kanban-${width}.png`),
      fullPage: true,
    });
    await page
      .getByRole('navigation', { name: 'Fluxo das etapas' })
      .getByRole('button', { name: 'Ir para Finalizado: 1 lote', exact: true })
      .click();
    await expect
      .poll(() =>
        board.evaluate(
          (e) => e.scrollLeft + e.clientWidth >= e.scrollWidth - 1,
        ),
      )
      .toBe(true);
    await expect(board.locator('[data-stage="completed"]')).toBeInViewport();
    await board.focus();
    await page.keyboard.press('Home');
    await expect.poll(() => board.evaluate((e) => e.scrollLeft)).toBe(0);
    await page.keyboard.press('ArrowRight');
    await expect
      .poll(() => board.evaluate((e) => e.scrollLeft))
      .toBeGreaterThan(0);
    const cutGroup = board
      .locator('[data-stage="cut"]')
      .getByRole('button', { name: /Cliente sintético/ });
    await cutGroup.click();
    await expect(cutGroup).toHaveAttribute('aria-expanded', 'false');
    await cutGroup.click();
    await expect(cutGroup).toHaveAttribute('aria-expanded', 'true');
    for (const mode of ['Sem grupo', 'Lote geral', 'Carga']) {
      const button = page
        .getByRole('group', { name: 'Agrupar lotes por' })
        .getByRole('button', { name: mode, exact: true });
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
    }
    await page
      .getByRole('searchbox', { name: 'Buscar no quadro' })
      .fill('TESTE-2');
    await expect(page.getByText('1 de 12 lotes')).toBeVisible();
    await page.getByRole('button', { name: 'Limpar busca' }).click();
    await board.getByRole('button', { name: 'Abrir lote TESTE-2', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Lote TESTE-2' });
    await expect(sheet.getByRole('button', { name: /Mover para Bordo/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await page.getByRole('button', { name: 'Modo TV', exact: true }).click();
    const tv = page.getByRole('dialog', { name: 'Kanban em modo TV' });
    await expect(tv).toBeVisible();
    await expect(page).toHaveURL(/tv=1/);
    await page.screenshot({
      path: test.info().outputPath(`kanban-tv-${width}.png`),
    });
    await tv.getByRole('button', { name: 'Sair do modo TV' }).click();
    await expect(tv).toBeHidden();
    await page
      .getByRole('button', { name: 'Atualizar KPIs', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Buscar', exact: true }).click();
    await expect(page).toHaveURL(/tab=search/);
    const history = page.locator('[role=tab][aria-controls$="-content-timeline"]');
    await expect(history).toHaveAccessibleName('Lotes');
    await history.click();
    await expect(page).toHaveURL(/tab=timeline/);
    await expect(history).toHaveAccessibleName('Histórico');
    await page.getByRole('tab', { name: 'Kanban', exact: true }).click();
    await noOverflow(page);
    await enableDarkMode(page);
    await expect(page.locator('html')).toHaveClass(/dark/);
    await noOverflow(page);
  });
}
test('Gamificação muda filtros, modo e mês sem misturar unidades e pessoas', async ({
  page,
}) => {
  const state = await fixture(page);
  await page.goto('gamificacao');
  const ranking = page.getByTestId('production-people-ranking');
  await expect(
    ranking.getByRole('table', { name: 'Ranking de produção' }),
  ).toContainText('250');
  await page.screenshot({
    path: test.info().outputPath('gamification-desktop.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Operadores', exact: true }).click();
  await expect(ranking.getByRole('table')).toContainText('120');
  await page.getByLabel('Ordenar operadores por').selectOption('total');
  await page.getByRole('button', { name: 'Duplas', exact: true }).click();
  await expect(ranking.getByRole('table')).toContainText('140');
  await page
    .getByRole('button', { name: 'Equipes (3 ou mais)', exact: true })
    .click();
  await expect(ranking.getByRole('table')).toContainText('60');
  await page.getByLabel('Célula do ranking').selectOption('bordo');
  await expect(page.getByLabel('Unidade de produção')).toHaveValue('meters');
  await page.getByRole('button', { name: 'Células', exact: true }).click();
  await expect(ranking.getByRole('table')).toContainText('12,75');
  await month(page, 'Setembro 2026');
  await expect(ranking.getByRole('table')).toContainText('7');
  expect(
    state.requests.some(
      (r) =>
        r.name === 'get_gamification_production_v1' &&
        r.body.p_from === '2026-09-01' &&
        r.body.p_to === '2026-10-01',
    ),
  ).toBe(true);
  await page
    .getByText('Como as metas e os pontos são calculados', { exact: true })
    .click();
  await expect(page.getByText(/Pontos: 100 por dia na meta/)).toBeVisible();
  await noOverflow(page);
});
test('erro de autorização oculta dados anteriores e nova tentativa recupera', async ({
  page,
}) => {
  const state = await fixture(page);
  await page.goto('gamificacao');
  const ranking = page.getByTestId('production-people-ranking');
  await expect(ranking.getByRole('table')).toBeVisible();
  state.denied = true;
  await ranking.getByRole('button', { name: 'Atualizar ranking' }).click();
  await expect(ranking.getByRole('alert')).toContainText(
    'Não foi possível carregar o ranking',
  );
  await expect(ranking.getByRole('table')).toHaveCount(0);
  await ranking.getByText('Ver detalhes', { exact: true }).click();
  await expect(
    ranking.getByText('Sem autorização sintética para o ranking.', {
      exact: true,
    }),
  ).toBeVisible();
  const retry = ranking.getByRole('button', { name: 'Tentar novamente' });
  await expect(retry).toBeEnabled();
  state.denied = false;
  await retry.click();
  await expect(ranking.getByRole('table')).toContainText('250');
});
test('troca de setor limpa ranking e quadro e protege o estado vazio', async ({
  page,
}) => {
  await fixture(page);
  await page.goto('gamificacao');
  await expect(
    page.getByRole('table', { name: 'Ranking de produção' }),
  ).toContainText('250');
  await page.getByLabel('Trocar setor').selectOption(CS);
  await expect(
    page.getByRole('table', { name: 'Ranking de produção' }),
  ).toContainText('Nenhum registro');
  await expect(
    page.getByRole('table', { name: 'Ranking de produção' }),
  ).not.toContainText('250');
  await page.goto('rastreabilidade');
  await expect(
    page.getByText('Nenhum lote no Kanban', { exact: true }),
  ).toBeVisible();
});
test('Gamificação permanece legível no celular e no modo escuro', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page);
  await page.goto('gamificacao');
  await expect(
    page.getByRole('table', { name: 'Ranking de produção' }),
  ).toBeVisible();
  await noOverflow(page);
  await enableDarkMode(page);
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.getByRole('button', { name: 'Operadores', exact: true }).click();
  await expect(
    page.getByRole('table', { name: 'Ranking de produção' }),
  ).toContainText('Pessoa A');
  await noOverflow(page);
  await page.getByLabel('Célula das metas').selectOption('Corte');
  await expect(
    page.getByRole('table', { name: 'Ranking de metas vigentes' }),
  ).toContainText('100%');
});
