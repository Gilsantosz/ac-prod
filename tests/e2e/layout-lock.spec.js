import { expect, test } from 'playwright/test';
import { pageInteractivityFixture } from './page-interactivity-fixture';
import { choosePcpSector, LSM } from './pcp-fixture';

// Trava opcional do layout no Painel e na Central do Turno: travar salva o
// layout como padrão no perfil e impede mover/redimensionar até destravar.
const DAY = '2026-11-17';
const uid = n => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;
const respond = (route, data) => route.fulfill({ status: 200, contentType: 'application/json',
  headers: { 'content-range': Array.isArray(data) ? `0-${Math.max(0, data.length - 1)}/${data.length}` : '0-0/1', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(data) });
const shot = (testInfo, name) => ({ animations: 'disabled',
  path: process.env.LAYOUT_LOCK_PREVIEW_DIR ? `${process.env.LAYOUT_LOCK_PREVIEW_DIR}/${name}.png` : testInfo.outputPath(`${name}.png`) });
test.use({ serviceWorkers: 'block' });

async function setup(page, baseURL, path, heading) {
  page.setDefaultTimeout(12_000);
  await page.clock.install({ time: new Date(`${DAY}T12:00:00Z`) });
  const base = await pageInteractivityFixture(page, baseURL, { selectSector: false });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ body: '', contentType: 'text/css' }));
  const cells = ['Corte', 'Furação', 'Bordo'].map((name, i) => ({ id: uid(100 + i), name, active: true, goal_mode: 'cell' }));
  base.allowed.splice(0, base.allowed.length, ...base.allowed.map(s => s.id === LSM ? { ...s, cells } : s));
  const profile = { id: '00000000-0000-4000-8000-000000000001', email: 'admin@example.invalid', name: 'Gestor sintético', role: 'admin', active: true, permissions: {},
    dashboard_layout: null, shift_center_layout: null };
  const state = { profile, writes: [], errors: [] };
  page.on('pageerror', e => state.errors.push(e.message));
  const goal = (cell_name, metric_unit, target, id) => ({ id: uid(id), date: '2026-01-01', shift: '1º Turno', cell_name, metric_unit, target, capacity: target });
  await page.route('**://*.supabase.co/**', async route => {
    const req = route.request(), name = new URL(req.url()).pathname.split('/').pop();
    if (name === 'profiles') {
      if (req.method() === 'PATCH') { const patch = req.postDataJSON(); state.writes.push(patch); Object.assign(profile, patch); }
      return respond(route, req.headers().accept?.includes('object+json') ? profile : [profile]);
    }
    if (name === 'cells') return respond(route, cells);
    if (name === 'production_entries') return respond(route, [
      { cell: 'Corte', metric_unit: 'pieces', produced: 80, process_step: 'cut', hour: '08:00' },
      { cell: 'Furação', metric_unit: 'pieces', produced: 50, process_step: 'drill', hour: '09:00' },
      { cell: 'Bordo', metric_unit: 'pieces', produced: 65, process_step: 'edge', hour: '10:00' },
    ].map((e, i) => ({ ...e, id: uid(200 + i), date: DAY, shift: '1º Turno', created_at: `${DAY}T11:00:00Z`, approval_status: 'valid', source: 'manual', entry_mode: 'manual' })));
    if (name === 'production_daily_goals') return respond(route, [goal('Corte', 'pieces', 100, 301), goal('Furação', 'pieces', 100, 302), goal('Bordo', 'pieces', 100, 303)]);
    if (name === 'production_machine_goals') return respond(route, []);
    if (name === 'workday_calendar') return respond(route, [{ id: uid(501), date: DAY, is_workday: true, cell: null, shift: null }]);
    if (name === 'get_shift_center_summary_v1') return respond(route, { version: 1, date: DAY, lots: [], replacements: { open: 0, delayed: 0, by_lot: [], by_cell: [] }, quality: { open: 0, critical: 0, overdue: 0 }, collection: [], downtime: { occurrences: 0, occurrence_minutes: 0, entries_with_downtime: 0, entry_minutes: 0 } });
    if (name === 'get_shift_machine_status_v1') return respond(route, { version: 1, date: DAY, machines: [], events: [], downtimes: [] });
    return route.fallback();
  });
  await choosePcpSector(page, LSM);
  await page.goto(`${baseURL.replace(/\/$/, '')}${path}`);
  await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Trava do layout: destravado' })).toBeEnabled();
  return { ...base, state };
}

const grid = page => page.locator('.dashboard-resizable-grid');

for (const [path, heading, field, other] of [
  ['/central-turno', 'Central do Turno', 'shift_center_layout', 'dashboard_layout'],
  ['/', 'Painéis de Produtividade', 'dashboard_layout', 'shift_center_layout'],
]) {
  test(`trava e destrava o layout de ${heading} sem tocar no layout da outra página`, async ({ page, baseURL }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const { state, businessWrites } = await setup(page, baseURL, path, heading);
    const prefix = field === 'dashboard_layout' ? 'painel' : 'central';
    await expect(grid(page).locator('.panel-resize-handle').first()).toBeAttached();
    await page.clock.runFor(1800);
    await page.screenshot(shot(testInfo, `${prefix}-1-destravado`));

    const trigger = page.getByRole('button', { name: 'Trava do layout: destravado' });
    await trigger.click();
    const toggle = page.getByRole('switch', { name: 'Travar layout' });
    await expect(page.getByText('Nenhum padrão salvo ainda.')).toBeVisible();
    await page.screenshot(shot(testInfo, `${prefix}-2-menu-destravado`));
    await toggle.click();
    await expect.poll(() => state.profile[field]?.locked).toBe(true);
    expect(state.profile[field].standard.order).toEqual(state.profile[field].order);
    expect(state.profile[other]).toBeNull();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('switch', { name: 'Travar layout' })).toHaveCount(0);
    const lockedTrigger = page.getByRole('button', { name: 'Trava do layout: travado' });
    await expect(lockedTrigger).toHaveText('Travado');
    await expect(page.getByRole('button', { name: 'Layout', exact: true })).toBeDisabled();
    await expect(grid(page)).toHaveAttribute('data-locked', 'true');
    await expect(grid(page).locator('.panel-resize-handle')).toHaveCount(0);
    await expect(grid(page).getByRole('button', { name: /^Reposicionar/ })).toHaveCount(0);
    await page.screenshot(shot(testInfo, `${prefix}-3-travado`));

    // Arrastar um painel travado não grava nada.
    const writes = state.writes.length;
    const title = grid(page).locator('.react-grid-item h2, .react-grid-item h3').first();
    const box = await title.boundingBox();
    await page.mouse.move(box.x + 10, box.y + box.height / 2);
    await page.mouse.down(); await page.mouse.move(box.x + 300, box.y + 300, { steps: 12 }); await page.mouse.up();
    await page.clock.runFor(500);
    expect(state.writes.length).toBe(writes);

    // Continua travado depois de recarregar.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Trava do layout: travado' })).toBeEnabled();
    await page.getByRole('button', { name: 'Trava do layout: travado' }).click();
    await expect(page.getByText(/^Salvo em \d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}\./)).toBeVisible();
    await page.screenshot(shot(testInfo, `${prefix}-4-menu-travado`));
    await page.getByRole('switch', { name: 'Travar layout' }).click();
    await expect.poll(() => state.profile[field]?.locked).toBeUndefined();
    expect(state.profile[field].standard).toBeTruthy();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Layout', exact: true })).toBeEnabled();
    await expect(grid(page).locator('.panel-resize-handle').first()).toBeAttached();
    // No celular o botão cabe no cabeçalho sem rolagem lateral.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('button', { name: 'Trava do layout: destravado' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot(shot(testInfo, `${prefix}-5-celular`));
    expect(state.writes.every(patch => Object.keys(patch).join(',') === field)).toBe(true);
    expect(state.errors).toEqual([]);
    expect(businessWrites).toEqual([]);
  });
}
