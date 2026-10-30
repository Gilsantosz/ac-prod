import { test, expect } from 'playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { assertLoadTarget, readPrivateJson } from '../load/leoflow-load-core.mjs';

// Explicit opt-in only. This suite authenticates real synthetic accounts and
// reads real staging data. Traces/videos could retain a login payload.
test.use({ trace: 'off', video: 'off', screenshot: 'off', serviceWorkers: 'block' });
const stage = 'smnsihksrhzbkhcbdjfu';
const enabled = process.env.LEOFLOW_STAGE_BROWSER_CONFIRM === `staging:${stage}`;
const percentile = (values, q) => values.length ? [...values].sort((a, b) => a - b)[Math.ceil(values.length * q) - 1] : null;

for (const [width, alias, batchVariable] of [[1280, 'reader-101', 'LEOFLOW_STAGE_BATCH_A'], [390, 'reader-151', 'LEOFLOW_STAGE_BATCH_B']]) {
  test(`homologação real ${width}: consulta, cursor e interação sob carga`, async ({ page, baseURL }) => {
    test.skip(!enabled, 'Requires the explicit staging-only browser runner.');
    test.setTimeout(Number(process.env.LEOFLOW_STAGE_BROWSER_DURATION_MS || 60000) + 180000);
    const origin = assertLoadTarget({ classification: 'staging', projectRef: stage,
      supabaseUrl: `https://${stage}.supabase.co`, frontendUrl: baseURL }, process.env.LEOFLOW_STAGE_BROWSER_CONFIRM);
    const accounts = await readPrivateJson(process.env.LEOFLOW_STAGE_ACCOUNTS_FILE);
    const app = JSON.parse(await readFile(process.env.LEOFLOW_STAGE_APP_MANIFEST, 'utf8'));
    const actor = app.actors.find(value => value.alias === alias);
    const sector = app.sectors.find(value => value.id === actor?.sectorId);
    const batch = process.env[batchVariable];
    expect(app.project_ref).toBe(stage);
    expect(batch).toMatch(/^[0-9a-f-]{36}$/);
    expect(sector?.id).toBeTruthy();
    const requests = [], errors = [], pendingBodies = [];
    await page.setViewportSize({ width, height: 844 });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.protocol === 'data:' || url.origin === origin || url.origin === new URL(baseURL).origin) return route.continue();
      return route.abort('blockedbyclient');
    });
    page.on('pageerror', () => errors.push('uncaught_page_error'));
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.origin !== origin || !url.pathname.startsWith('/rest/v1/')) return;
      const record = { endpoint: url.pathname.split('/').pop(), status: response.status(), bytes: null };
      requests.push(record);
      pendingBodies.push(response.body().then(body => { record.bytes = body.length; }).catch(() => {}));
    });
    await page.goto('login');
    await page.getByLabel(/E-mail Corporativo/i).fill(accounts[alias].email);
    await page.getByLabel('Senha', { exact: true }).fill(accounts[alias].password);
    await page.getByRole('button', { name: /Entrar no Leo Flow/i }).click();
    await expect(page.getByLabel('Trocar setor')).toHaveValue(sector.id, { timeout: 60000 });
    const subjects = await page.evaluate(ref => {
      const session = JSON.parse(localStorage.getItem(`ac-prod-auth-${ref}`) || 'null');
      if (!session?.access_token) return null;
      const encoded = session.access_token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
      const claims = JSON.parse(atob(encoded));
      return { subject: claims.sub, session: claims.session_id };
    }, stage);
    expect(subjects?.subject).toBe(actor.id);
    expect(subjects?.session).toMatch(/^[0-9a-f-]{36}$/);
    const openedAt = Date.now();
    await page.goto(`consulta-pedidos?kind=general_lot&id=${batch}`);
    const first = page.getByLabel(/^Selecionar peça /).first();
    await expect(first).toBeVisible({ timeout: 60000 });
    const firstScreenMs = Date.now() - openedAt;
    await page.evaluate(() => {
      window.__stageBrowser = { interactions: [], longTasks: [] };
      const sample = () => { const start = performance.now(); requestAnimationFrame(() => requestAnimationFrame(() => {
        window.__stageBrowser.interactions.push(performance.now() - start);
      })); };
      document.addEventListener('pointerdown', sample, true);
      document.addEventListener('input', sample, true);
      new PerformanceObserver(list => window.__stageBrowser.longTasks.push(...list.getEntries().map(item => item.duration)))
        .observe({ type: 'longtask', buffered: false });
    });
    const began = Date.now(), duration = Number(process.env.LEOFLOW_STAGE_BROWSER_DURATION_MS || 60000);
    let iterations = 0;
    do {
      for (let index = 0; index < 4; index++) await first.click();
      const next = page.getByRole('button', { name: 'Próxima', exact: true });
      if (await next.isEnabled()) {
        await next.click();
        await expect(page.getByRole('button', { name: 'Anterior', exact: true })).toBeEnabled();
        await page.getByRole('button', { name: 'Anterior', exact: true }).click();
      }
      await expect(first).toBeVisible();
      iterations++;
      await page.waitForTimeout(5000);
    } while (Date.now() - began < duration);
    await Promise.allSettled(pendingBodies);
    const browser = await page.evaluate(() => ({ ...window.__stageBrowser,
      heapBytes: performance.memory?.usedJSHeapSize ?? null,
      viewportOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      userAgent: navigator.userAgent }));
    const report = { format: 'leoflow-integrated-browser-v1', recorded_at: new Date().toISOString(),
      project_ref: stage, alias, ...subjects, batch_id: batch, sector_id: sector.id, width,
      run_id: process.env.LEOFLOW_STAGE_BROWSER_RUN_ID || 'standalone',
      real_authenticated_api: true, intercepted_backend: false, production_writes: false,
      simultaneous_load_report: process.env.LEOFLOW_STAGE_BROWSER_LOAD_REPORT || null,
      observed_duration_ms: Date.now() - began, iterations, first_screen_ms: firstScreenMs,
      interaction_measurement: 'DOM event to second animation frame; includes local update/paint, excludes remote-result completion',
      interaction_samples_ms: browser.interactions, interaction_p95_ms: percentile(browser.interactions, 0.95),
      long_tasks_ms: browser.longTasks, heap_bytes: browser.heapBytes, viewport_overflow: browser.viewportOverflow,
      user_agent: browser.userAgent, requests, page_errors: errors,
      eager_full_reads: requests.filter(record => record.endpoint === 'get_general_lot_consultation_v1').length,
      capacity_certified: false };
    await mkdir(process.env.LEOFLOW_STAGE_BROWSER_OUTPUT, { recursive: true });
    await writeFile(`${process.env.LEOFLOW_STAGE_BROWSER_OUTPUT}/browser-${width}.json`, `${JSON.stringify(report, null, 2)}\n`);
    await page.screenshot({ path: `${process.env.LEOFLOW_STAGE_BROWSER_OUTPUT}/browser-${width}.png`, fullPage: true });
    expect(errors).toEqual([]);
    expect(report.eager_full_reads).toBe(0);
    expect(report.viewport_overflow).toBe(false);
    expect(requests.some(record => record.endpoint === 'list_order_consultation_pieces_v2' && record.status === 200)).toBe(true);
  });
}
