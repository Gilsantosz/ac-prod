import { expect, test } from 'playwright/test';
import { CONTROL_RPCS } from '../../src/lib/sectorWorkspaceRuntime.mjs';

test.use({ serviceWorkers: 'block', bypassCSP: true });

// Synthetic identities only; Supabase HTTP and Realtime stay inside the fixture.
const ADMIN = '00000000-0000-4000-8000-000000000001';
const LSM = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const CS = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const EMPTY = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const sectors = [
  { id: LSM, name: 'LSM', cells: [{ id: '10000000-0000-4000-8000-000000000001', name: 'Corte LSM', active: true }] },
  { id: CS, name: 'CS', cells: [{ id: '10000000-0000-4000-8000-000000000002', name: 'Corte CS', active: true }] },
  { id: EMPTY, name: 'Setor vazio', cells: [] },
].map((s) => ({ ...s, active: true, updated_at: '2026-10-01T00:00:00Z', operators: [], operator_ids: [], profile_ids: [ADMIN] }));

async function fixture(page) {
  const user = { id: ADMIN, email: 'admin.fixture@example.test', aud: 'authenticated', role: 'authenticated',
    app_metadata: { provider: 'email' }, user_metadata: {}, created_at: new Date().toISOString() };
  const profile = { id: ADMIN, email: user.email, name: 'Administrador de teste', role: 'admin', active: true, permissions: {} };
  const encode = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: ADMIN, session_id: 'fixture-sector-session', role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.fixture-not-a-real-signature`;
  const state = { allowed: sectors, requests: [], delayLSM: null, holdActivity: null, legacyCells: false };
  await page.routeWebSocket('**://*.supabase.co/**', (socket) => {
    socket.onMessage((message) => {
      const frame = JSON.parse(String(message));
      const reply = { status: 'ok', response: {} };
      socket.send(JSON.stringify(Array.isArray(frame)
        ? [frame[0], frame[1], frame[2], 'phx_reply', reply]
        : { ...frame, event: 'phx_reply', payload: reply }));
    });
  });
  await page.route('**://*.supabase.co/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const name = url.pathname.split('/').pop();
    const header = req.headers()['x-client-info'];
    const id = header?.startsWith('acprod-workspace/1/') ? header.slice(19) : null;
    state.requests.push({ path: url.pathname, method: req.method(), sector: id });
    const respond = (data, status = 200) => route.fulfill({ status, contentType: 'application/json',
      headers: { 'content-range': '0-0/1' }, body: status === 204 ? '' : JSON.stringify(data) });
    if (url.pathname.includes('/auth/v1/')) {
      if (name === 'token') return respond({ access_token: token, refresh_token: 'fixture-refresh-only', token_type: 'bearer', expires_in: 3600, user });
      if (name === 'user') return respond(user);
      return respond({}, 204);
    }
    if (name === 'record_client_activity_v1') {
      if (state.holdActivity) await state.holdActivity;
      return respond({ id: req.postDataJSON().p_event.id, confirmed: true }).catch(() => {});
    }
    if (name === 'list_sectors_v1') return respond(state.allowed);
    if (name === 'get_sector_access_status_v1') return respond({ enforced: true, can_manage: true });
    if (name === 'get_workspace_release_v1') return respond({ version: 1, scoped_relations: ['operators', 'cells', 'production_entries'] });
    if (name === 'get_active_sector_context_v1') {
      const next = state.allowed.find((s) => s.id === req.postDataJSON()?.p_sector_id);
      return next ? respond(next) : respond({ message: 'SECTOR_ACCESS_DENIED', code: '42501' }, 403);
    }
    if (name === 'profiles') {
      if (req.headers().accept?.includes('object+json') || url.searchParams.has('id') || !state.legacyCells) return respond(req.headers().accept?.includes('object+json') ? profile : [profile]);
      return respond([profile, { id: '00000000-0000-4000-8000-000000000002', name: 'Conta sintética compartilhada', email: 'shared@example.invalid', role: 'operator', active: true, managed_cells: ['Corte LSM'], access_scope: { cells: ['Corte LSM'] }, permissions: {} }]);
    }
    if (name === 'logout_operator_session') return respond({ success: true });
    if (name === 'get_operator_employee_candidates_v1') return respond({ sector_id: id, candidates: [], employers: [], available: false });
    if (url.pathname.includes('/functions/v1/')) return respond({ success: true });
    if (name === 'cells') return respond(sectors.find((s) => s.id === id)?.cells || []);
    if (name === 'operators') {
      if (id === LSM && state.delayLSM) await state.delayLSM;
      const sector = sectors.find((s) => s.id === id);
      const rows = !sector?.cells.length ? [] : [{ id: `operator-${id}`, name: `Operador exclusivo ${sector.name}`,
        login_name: `operador.${sector.name.toLowerCase()}`, active: true, primary_cell: sector.cells[0],
        primary_cell_id: sector.cells[0].id, cell_assignments: [], machine_assignments: [] }];
      if (state.legacyCells && rows[0]) Object.assign(rows[0], { cells: ['Corte LSM', 'Corte CS'], primary_cell_id: sectors[0].cells[0].id, primary_cell: sectors[0].cells[0], cell_assignments: sectors.slice(0, 2).map(s => ({ cell_id: s.cells[0].id, active: true, cells: { name: s.cells[0].name } })) });
      return respond(rows).catch(() => {}); // An aborted old request must not reappear after a switch.
    }
    if (name === 'get_general_lot_tracking') return respond({ general_lots: [], stage_models: [] });
    if (name === 'get_general_lot_tracking_bundle_v1') return respond({ tracking: { general_lots: [], stage_models: [] }, route_progress: null, completion_metrics: null });
    if (name === 'get_general_lot_tracking_base') return respond({ general_lots: [], stage_models: [] });
    if (name === 'get_lot_route_metrics_bundle_v1') return respond({ route_progress: null, completion_metrics: null });
    if (name.startsWith('get_public_')) return respond({ ready: true });
    if (url.pathname.includes('/rest/v1/')) return respond(req.headers().accept?.includes('object+json') ? {} : []);
    return respond({});
  });
  await page.goto('login');
  await page.getByLabel(/E-mail Corporativo/i).fill(user.email);
  await page.getByLabel('Senha', { exact: true }).fill('SyntheticFixture123!');
  await page.getByRole('button', { name: /Entrar no Leo Flow/i }).click();
  await expect(page.getByText('Escolha o setor de trabalho')).toBeVisible();
  return state;
}

async function choose(page, id) {
  if (await page.getByRole('heading', { name: 'Escolha o setor de trabalho' }).isVisible()) {
    await page.getByRole('button', { name: `Entrar no setor ${sectors.find(s => s.id === id).name}`, exact: true }).click();
  } else {
    await page.getByLabel('Trocar setor').selectOption(id);
  }
  await expect(page.getByLabel('Trocar setor')).toHaveValue(id);
  await expect(page.getByLabel('Trocar setor')).toBeEnabled();
}

test('troca setor, fecha edição, limpa filtros e não mistura equipe ao retornar', async ({ page }) => {
  const state = await fixture(page);
  await choose(page, LSM);
  await page.goto('operadores?pedido=antigo');
  await expect(page.getByText('Operador exclusivo LSM', { exact: true })).toBeVisible();
  await page.getByPlaceholder('Buscar por nome, login ou matrícula...').fill('exclusivo');
  await page.getByRole('button', { name: 'Editar Operador exclusivo LSM', exact: true }).click();
  await expect(page.getByText('Editar Operador', { exact: true })).toBeVisible();
  await choose(page, CS);
  await expect(page).toHaveURL(/\/operadores$/);
  await expect(page.getByText('Editar Operador', { exact: true })).toHaveCount(0);
  await expect(page.getByPlaceholder('Buscar por nome, login ou matrícula...')).toHaveValue('');
  await expect(page.getByText('Operador exclusivo CS', { exact: true })).toBeVisible();
  await expect(page.getByText('Operador exclusivo LSM', { exact: true })).toHaveCount(0);
  await choose(page, EMPTY);
  await expect(page.getByText('Nenhum operador encontrado', { exact: true })).toBeVisible();
  await expect(page.getByText('Operador exclusivo CS', { exact: true })).toHaveCount(0);
  await choose(page, LSM);
  await expect(page.getByText('Operador exclusivo LSM', { exact: true })).toBeVisible();
  expect(state.requests.filter((r) => ['/operators', '/get_operator_employee_candidates_v1'].some(path => r.path.endsWith(path))).every((r) => [LSM, CS, EMPTY].includes(r.sector))).toBe(true);
  expect(state.requests.some(r => r.path.endsWith('/get_operator_employee_candidates_v1'))).toBe(true);
});

test('resposta atrasada e revogação não reapresentam dados do setor anterior', async ({ page }) => {
  const state = await fixture(page);
  await choose(page, LSM);
  let release;
  state.delayLSM = new Promise((resolve) => { release = resolve; });
  await page.goto('operadores');
  await expect.poll(() => state.requests.filter((r) => r.path.endsWith('/operators') && r.sector === LSM).length).toBeGreaterThan(0);
  await choose(page, CS);
  await expect(page.getByText('Operador exclusivo CS', { exact: true })).toBeVisible();
  release();
  await expect(page.getByText('Operador exclusivo LSM', { exact: true })).toHaveCount(0);
  state.allowed = [sectors[0]];
  await page.evaluate(() => window.dispatchEvent(new Event('sector-grants-changed')));
  await expect(page.getByText('Escolha o setor de trabalho')).toBeVisible();
  await expect(page.getByText('Operador exclusivo CS', { exact: true })).toHaveCount(0);
});

test('registro de atividade a caminho ou preso não recusa a troca de setor; salvamento preso continua bloqueando', async ({ page }) => {
  test.setTimeout(60_000);
  const state = await fixture(page);
  await choose(page, LSM);
  const activity = () => state.requests.filter((r) => r.path.endsWith('/record_client_activity_v1')).length;
  const holdNextActivity = async () => {
    let release;
    state.holdActivity = new Promise((resolve) => { release = resolve; });
    const before = activity();
    await page.evaluate(() => window.dispatchEvent(new Event('online'))); // envia a presença da sessão
    await expect.poll(activity).toBeGreaterThan(before);
    return () => { state.holdActivity = null; release(); };
  };
  // Registro de atividade sem resposta: a troca nem espera, na ida e na volta.
  for (const id of [CS, LSM]) {
    const release = await holdNextActivity();
    await page.getByLabel('Trocar setor').selectOption(id);
    await expect(page.getByLabel('Trocar setor')).toHaveValue(id);
    await expect(page.getByLabel('Trocar setor')).toBeEnabled();
    await expect(page.getByText('Conclua o salvamento em andamento antes de trocar de setor.')).toHaveCount(0);
    release();
  }
  // Salvamento que não termina: a barreira do setor continua recusando a troca.
  await page.evaluate(async () => {
    const { sectorRuntime } = await import('/ac-prod/src/lib/sectorWorkspaceRuntime.mjs');
    window.salvamentoPreso = sectorRuntime.beginLocalWrite();
  });
  await page.getByLabel('Trocar setor').selectOption(CS);
  // O aviso sai na tela e para o leitor de tela.
  await expect(page.getByText('Conclua o salvamento em andamento antes de trocar de setor.').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Trocar setor')).toHaveValue(LSM);
  await page.evaluate(() => window.salvamentoPreso.finish());
  await choose(page, CS);
});

test('seletor permanece disponível na navegação, no quiosque e no celular', async ({ page }) => {
  test.setTimeout(90_000); // Eight independent reloads validate persisted scope, not a single interaction.
  const state = await fixture(page);
  await page.screenshot({ path: 'tmp/sector-selection-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Entrar no setor CS', exact: true })).toBeVisible();
  await page.screenshot({ path: 'tmp/sector-selection-mobile.png', fullPage: true });
  await choose(page, CS);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('operadores');
  expect((await page.getByTestId('desktop-sidebar-slot').boundingBox()).y).toBe(0);
  const desktopHeader = page.locator('.lf-workspace-topbar');
  await expect(desktopHeader).toBeVisible();
  const headerBounds = await desktopHeader.boundingBox();
  const contentBounds = await page.getByTestId('app-content').boundingBox();
  expect(headerBounds.y).toBe(0);
  expect(headerBounds.height).toBe(56);
  expect(contentBounds.y).toBe(headerBounds.y + headerBounds.height);
  expect(contentBounds.x).toBe(headerBounds.x);
  expect(contentBounds.width).toBe(headerBounds.width);
  await expect(page.getByRole('complementary', { name: 'Navegação principal' }).getByLabel('Trocar setor')).toBeEnabled();
  await page.screenshot({ path: 'tmp/sector-layout-desktop.png' });
  for (const route of ['resumo-diario', 'celulas-metas', 'gamificacao', 'relatorios', 'rastreabilidade', 'alertas-mes', 'reposicao/posto']) {
    await page.goto(route);
    await expect(page.getByLabel('Trocar setor')).toBeVisible();
    await expect(page.getByLabel('Trocar setor')).toHaveValue(CS);
  }
  await page.goto('quiosque');
  const tvSector = page.getByLabel('Setor do painel', { exact: true });
  await expect(tvSector).toHaveCount(1);
  await expect(tvSector).toBeVisible();
  await expect(tvSector).toHaveValue(CS);
  await expect(desktopHeader).toHaveCount(0);
  // The dedicated TV route renders outside AppLayout entirely.
  await expect(page.getByTestId('app-content')).toHaveCount(0);
  await expect(page.getByTestId('desktop-sidebar-slot')).toHaveCount(0);
  await expect(page.getByLabel('Trocar setor')).toHaveCount(0);
  await expect(page.getByTestId('tv-brand-heading')).toHaveText('CS');
  await tvSector.selectOption(LSM);
  await expect(tvSector).toHaveValue(LSM);
  await expect(page.getByTestId('tv-brand-heading')).toHaveText('LSM');
  await page.getByLabel('Célula do quiosque').click();
  await expect(page.getByRole('option', { name: 'Corte CS', exact: true })).toHaveCount(0);
  await page.getByRole('option', { name: 'Corte LSM', exact: true }).click();
  await expect(page.getByTestId('tv-brand-heading')).toHaveText('LSM · Corte LSM');
  await tvSector.selectOption(CS);
  await expect(tvSector).toHaveValue(CS);
  await expect(page.getByTestId('tv-brand-heading')).toHaveText('CS');
  await expect(page.getByLabel('Célula do quiosque')).toHaveText('Todas as células');
  await page.getByLabel('Célula do quiosque').click();
  await expect(page.getByRole('option', { name: 'Corte LSM', exact: true })).toHaveCount(0);
  await expect(page.getByRole('option', { name: 'Corte CS', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Trocar setor')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('operadores');
  await expect(page.getByText('Operador exclusivo CS', { exact: true })).toBeVisible();
  await choose(page, LSM);
  await expect(page.getByText('Operador exclusivo LSM', { exact: true })).toBeVisible();
  const bounds = await page.getByTestId('sector-switcher').boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  expect((await page.getByRole('banner').boundingBox()).y).toBe(0);
  await expect(desktopHeader).toHaveCount(0);
  expect((await page.getByTestId('app-content').boundingBox()).y).toBe(64);
  await page.screenshot({ path: 'tmp/sector-layout-mobile.png' });
  const cellRequests = state.requests.filter((r) => r.path.endsWith('/cells'));
  expect(cellRequests.every((r) => r.sector === LSM || r.sector === CS), JSON.stringify(cellRequests)).toBe(true);
});

test('campos legados de contas e operadores não exibem células de outro setor', async ({ page }) => {
  test.setTimeout(120_000);
  const state = await fixture(page); state.legacyCells = true;
  await choose(page, CS);
  await page.goto('usuarios');
  await expect(page.getByText('shared@example.invalid', { exact: true })).toBeVisible();
  await expect(page.getByRole('row', { name: /Administrador de teste.*admin\.fixture@example\.test/ }).getByText('Todas as células', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Conta sintética compartilhada.*shared@example\.invalid/ }).click();
  await page.getByRole('tab', { name: 'Escopo setor', exact: true }).click();
  await expect(page.getByText('Sem células vinculadas neste setor.', { exact: true })).toBeVisible();
  await expect(page.getByText('Corte LSM', { exact: true })).toHaveCount(0);
  await page.goto('operadores');
  await expect(page.getByText('Operador exclusivo CS', { exact: true })).toBeVisible();
  await expect(page.getByText('Corte LSM', { exact: true })).toHaveCount(0);
  await page.goto('celulas-metas');
  await page.getByRole('tab', { name: 'Vínculos', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Vínculos de operadores por célula', exact: true }).getByText('Corte CS', { exact: true })).toBeVisible();
  await expect(page.getByText('Corte LSM', { exact: true })).toHaveCount(0);
  await choose(page, LSM);
  await page.goto('usuarios');
  await expect(page.getByRole('row', { name: /Conta sintética compartilhada.*shared@example\.invalid/ }).getByText('Corte LSM', { exact: true })).toBeVisible();
  await expect(page.getByText('Corte CS', { exact: true })).toHaveCount(0);
  // Other operational pages keep the same selected-sector transport boundary.
  for (const route of ['oee', 'qualidade', 'pcp', 'logs-sistema', 'logs-integridade']) {
    await page.goto(route);
    await expect(page.getByLabel('Trocar setor')).toHaveValue(LSM);
    await expect(page.getByTestId('app-content')).toBeVisible();
  }
  const ownProfile = r => r.path.endsWith('/profiles');
  const unscoped = state.requests.filter(r => r.path.includes('/rest/v1/') && !ownProfile(r) && !r.path.endsWith('/system_settings') && !CONTROL_RPCS.has(r.path.split('/').pop()) && r.sector !== CS && r.sector !== LSM);
  expect(unscoped).toEqual([]);
});

test('insights aparecem somente por botão nas três páginas e são limpos ao trocar o recorte', async ({ page }) => {
  test.setTimeout(90_000);
  await fixture(page); await choose(page, CS);
  await page.goto('./');
  await expect(page.getByTestId('app-content')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Gerar insights' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Insights de produção e metas' })).toHaveCount(0);
  for (const [route, title] of [['qualidade', 'Insights da Qualidade'], ['relatorios', 'Insights dos Relatórios'], ['ocorrencias', 'Insights das Ocorrências']]) {
    await page.goto(route);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const button = page.getByRole('button', { name: 'Gerar insights' });
    await expect(button).toBeEnabled(); await button.click();
    await expect(page.getByRole('dialog', { name: title })).toBeVisible();
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await page.goto('relatorios');
  await page.getByRole('button', { name: 'Gerar insights' }).click();
  await page.keyboard.press('Escape');
  await page.getByLabel('Célula do relatório').selectOption('Corte CS');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Gerar insights' })).toBeEnabled();
  await page.getByRole('button', { name: 'Gerar insights' }).click();
  await expect(page.getByRole('dialog')).toContainText('Corte CS');
});
