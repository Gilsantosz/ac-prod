import { expect, test } from 'playwright/test';

// Synthetic identities only; every Supabase HTTP request is intercepted.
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
  const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: ADMIN, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.fixture-not-a-real-signature`;
  const state = { allowed: sectors, requests: [], delayLSM: null };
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
    if (name === 'list_sectors_v1') return respond(state.allowed);
    if (name === 'get_sector_access_status_v1') return respond({ enforced: true, can_manage: true });
    if (name === 'get_workspace_release_v1') return respond({ version: 1, scoped_relations: ['operators', 'cells', 'production_entries'] });
    if (name === 'get_active_sector_context_v1') {
      const next = state.allowed.find((s) => s.id === req.postDataJSON()?.p_sector_id);
      return next ? respond(next) : respond({ message: 'SECTOR_ACCESS_DENIED', code: '42501' }, 403);
    }
    if (name === 'profiles') return respond(req.headers().accept?.includes('object+json') ? profile : [profile]);
    if (name === 'logout_operator_session') return respond({ success: true });
    if (url.pathname.includes('/functions/v1/')) return respond({ success: true });
    if (name === 'cells') return respond(sectors.find((s) => s.id === id)?.cells || []);
    if (name === 'operators') {
      if (id === LSM && state.delayLSM) await state.delayLSM;
      const sector = sectors.find((s) => s.id === id);
      const rows = !sector?.cells.length ? [] : [{ id: `operator-${id}`, name: `Operador exclusivo ${sector.name}`,
        login_name: `operador.${sector.name.toLowerCase()}`, active: true, primary_cell: sector.cells[0],
        primary_cell_id: sector.cells[0].id, cell_assignments: [], machine_assignments: [] }];
      return respond(rows).catch(() => {}); // An aborted old request must not reappear after a switch.
    }
    if (name === 'get_general_lot_tracking') return respond({ general_lots: [], stage_models: [] });
    if (name === 'get_general_lot_tracking_bundle_v1') return respond({ tracking: { general_lots: [], stage_models: [] }, route_progress: null, completion_metrics: null });
    if (name.startsWith('get_public_')) return respond({ ready: true });
    if (url.pathname.includes('/rest/v1/')) return respond(req.headers().accept?.includes('object+json') ? {} : []);
    return respond({});
  });
  await page.goto('login');
  await page.getByLabel(/E-mail Corporativo/i).fill(user.email);
  await page.getByLabel('Senha').fill('SyntheticFixture123!');
  await page.getByRole('button', { name: /Entrar no Leo Flow/i }).click();
  await expect(page.getByText('Escolha o setor de trabalho')).toBeVisible();
  return state;
}

async function choose(page, id) {
  await page.getByLabel('Trocar setor').selectOption(id);
  await expect(page.getByLabel('Trocar setor')).toHaveValue(id);
  await expect(page.getByLabel('Trocar setor')).toBeEnabled();
}

test('troca setor, fecha edição, limpa filtros e não mistura equipe ao retornar', async ({ page }) => {
  const state = await fixture(page);
  await choose(page, LSM);
  await page.goto('operadores?pedido=antigo');
  await expect(page.getByText('Operador exclusivo LSM', { exact: true })).toBeVisible();
  await page.getByPlaceholder('Buscar por nome, login ou matrícula...').fill('exclusivo');
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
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
  expect(state.requests.filter((r) => r.path.endsWith('/operators')).every((r) => [LSM, CS, EMPTY].includes(r.sector))).toBe(true);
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

test('seletor permanece disponível na navegação, no quiosque e no celular', async ({ page }) => {
  test.setTimeout(90_000); // Eight independent reloads validate persisted scope, not a single interaction.
  const state = await fixture(page);
  await choose(page, CS);
  await page.goto('operadores');
  expect((await page.getByTestId('desktop-sidebar-slot').boundingBox()).y).toBe(0);
  expect((await page.getByTestId('app-content').boundingBox()).y).toBe(0);
  await page.screenshot({ path: 'tmp/sector-layout-desktop.png' });
  for (const route of ['resumo-diario', 'celulas-metas', 'gamificacao', 'relatorios', 'rastreabilidade', 'alertas-mes', 'reposicao/posto', 'quiosque']) {
    await page.goto(route);
    await expect(page.getByLabel('Trocar setor')).toBeVisible();
    await expect(page.getByLabel('Trocar setor')).toHaveValue(CS);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('operadores');
  await expect(page.getByText('Operador exclusivo CS', { exact: true })).toBeVisible();
  await choose(page, LSM);
  await expect(page.getByText('Operador exclusivo LSM', { exact: true })).toBeVisible();
  const bounds = await page.getByTestId('sector-switcher').boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  expect((await page.getByRole('banner').boundingBox()).y).toBe(0);
  expect((await page.getByTestId('app-content').boundingBox()).y).toBe(64);
  await page.screenshot({ path: 'tmp/sector-layout-mobile.png' });
  const cellRequests = state.requests.filter((r) => r.path.endsWith('/cells'));
  expect(cellRequests.every((r) => r.sector === LSM || r.sector === CS), JSON.stringify(cellRequests)).toBe(true);
});
