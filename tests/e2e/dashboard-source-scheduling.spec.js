import { expect, test } from 'playwright/test';
import { writeFile } from 'node:fs/promises';
import { localNetworkFence } from './page-interactivity-fixture';
import { choosePcpSector, CS, LSM, pcpFixture } from './pcp-fixture';
import { batchManifest, batchPart, singleSourceMetrics, TEST_BATCH_A } from '../admin-completion-metrics/partition-fixtures.mjs';

test.use({ serviceWorkers: 'block', bypassCSP: true });

// Real App/providers/queries, with every remote request intercepted. These
// checks measure concurrency of synthetic HTTP source families, not DB capacity.
async function dashboardFixture(page, baseURL) {
  page.setDefaultTimeout(15_000);
  await page.clock.install({ time: new Date('2026-10-20T12:00:00Z') });
  const fence = await localNetworkFence(page, baseURL);
  const fixture = await pcpFixture(page);
  const state = { starts: [], active: new Map(), maxFamilies: 0, maxRequests: 0,
    hold: null, held: [], failExternal: false, failedFamily: null, revisions: { production_entries: 1, promob_import_batches: 1 }, revisionReads: [] };
  let sequence = 0;
  const end = request => state.active.delete(request);
  page.on('requestfailed', end);
  const count = (family, sector = LSM) => state.starts.filter(item => item.family.startsWith(family) && item.sector === sector).length;
  const json = (route, value, status = 200) => route.fulfill({ status, contentType: 'application/json',
    headers: { 'access-control-expose-headers': 'content-range',
      'content-range': Array.isArray(value) ? (value.length ? `0-${value.length - 1}/${value.length}` : '*/0') : '0-0/1' },
    body: JSON.stringify(value) });
  await page.route('**://*.supabase.co/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const name = url.pathname.split('/').pop(), select = url.searchParams.get('select') || '';
    const args = request.method() === 'POST' ? request.postDataJSON() : {};
    const sector = request.headers()['x-client-info']?.replace('acprod-workspace/1/', '');
    if (name === 'get_production_refresh_revision_v1') {
      state.revisionReads.push({ sector, tables: { ...state.revisions } });
      return json(route, { version: 1, sector_id: sector, enabled: true, tables: { ...state.revisions } });
    }
    let family;
    if (name === 'production_entries' && select.includes('covers_quantity')) family = 'production';
    else if (name === 'production_entries' && select === 'date') family = 'years';
    else if (name === 'production_daily_goals' && select.includes('metric_unit,target,capacity')) family = 'goals';
    else if (name === 'workday_calendar') family = 'goals';
    else if (['get_dashboard_external_completion_manifest_v2','get_dashboard_external_completion_batch_v2'].includes(name)) family = `external:${args.p_from}/${args.p_to}`;
    else if (name === 'quality_nonconformities' && select.includes('detected_at')) family = 'quality';
    else if (name === 'promob_import_batches' && select.includes('completed_parts')) family = 'lots';
    if (!family) {
      if (['can_view_order_consultation', 'current_profile_has_global_cell_access'].includes(name)) return json(route, true);
      if (name === 'get_mes_dashboard_summary_v1') return json(route, { complete: true, groups: [] });
      return route.fallback();
    }
    const item = { sequence: sequence++, family, sector, path: url.pathname };
    state.starts.push(item); state.active.set(request, item);
    state.maxRequests = Math.max(state.maxRequests, state.active.size);
    state.maxFamilies = Math.max(state.maxFamilies, new Set([...state.active.values()].map(row => `${row.sector}:${row.family}`)).size);
    try {
      if (state.hold?.(item)) await new Promise(resolve => state.held.push({ item, release: resolve }));
      else await new Promise(resolve => setTimeout(resolve, 90));
      const cell = sector === CS ? 'Corte CS' : 'Corte LSM';
      if (family.startsWith('external:')) {
        if (state.failExternal) {
          state.failExternal = false;
          state.failedFamily = family;
          return await json(route, { code: '57014', message: 'canceling statement due to statement timeout (synthetic)' }, 500);
        }
        const manifest=batchManifest({from:args.p_from,to:args.p_to,sectorId:sector});
        if(name==='get_dashboard_external_completion_manifest_v2')return await json(route,manifest);
        const metrics=singleSourceMetrics({from:args.p_from,to:args.p_to,sectorId:sector,entries: [{ id: `csv:${sector}:${args.p_to}`, source: 'official_missing_csv',
          is_additive: true, date: args.p_to, hour: '12:00', cell, process_step: 'cut', metric_unit: 'pieces',
          produced: sector === CS ? 70 : 7, pieces_quantity: sector === CS ? 70 : 7 }]});
        return await json(route,batchPart(manifest,TEST_BATCH_A,metrics));
      }
      if (family === 'production') return await json(route, [{ id: `physical:${sector}`, date: '2026-10-20',
        created_at: '2026-10-20T12:00:00Z', shift: '1º Turno', cell, hour: '12:00', produced: sector === CS ? 30 : 3,
        metric_unit: 'pieces', process_step: 'cut', approval_status: 'valid', entry_mode: 'scan', source: 'collector' }]);
      if (family === 'years') return await json(route, [{ date: '2026-10-20' }]);
      if (name === 'production_daily_goals') return await json(route, [{ id: `goal:${sector}`, date: '2026-01-01',
        shift: '1º Turno', cell_name: cell, metric_unit: 'pieces', target: 100, capacity: 100 }]);
      return await json(route, []);
    } catch (error) {
      // Switching actor/sector cancels the old browser request. The delayed
      // fixture response must not become an unhandled test-server rejection.
      if (!request.failure()) throw error;
    } finally { end(request); }
  });
  const release = () => { state.hold = null; state.held.splice(0).forEach(item => item.release()); };
  const ready = async sector => {
    await expect.poll(() => count('external:', sector)).toBeGreaterThanOrEqual(2);
    await expect.poll(() => count('quality', sector)).toBeGreaterThan(0);
    await expect.poll(() => count('years', sector)).toBeGreaterThanOrEqual(2);
    await expect.poll(() => state.active.size).toBe(0);
    // Dia: o volume confirmado aparece no card da etapa (célula), na unidade dela.
    await expect(page.locator(`[data-stage-card="${sector === CS ? 'Corte CS' : 'Corte LSM'}"] [data-stage-value]`)).toHaveText(sector === CS ? '100' : '10');
  };
  await choosePcpSector(page, LSM);
  return { state, count, ready, release, fixture, fence };
}

test('fontes lentas do Painel ficam limitadas a duas por vez no início, nas revisões periódicas, na recuperação e na atualização manual', async ({ page, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const { state, count, ready, release, fixture, fence } = await dashboardFixture(page, baseURL);
  try {
    await ready(LSM);
    const beforeInitialRevision = state.revisionReads.length;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.clock.fastForward(1_000);
    await expect.poll(() => state.revisionReads.length).toBeGreaterThan(beforeInitialRevision);
    await page.clock.fastForward(1_000);
    // A first revision may start a second snapshot. Include its full
    // manifest, batch and final manifest before checking an unchanged cursor.
    await expect.poll(() => count('external:') % 3).toBe(0);
    await expect.poll(() => state.active.size).toBe(0);
    // Produção e metas carregam juntas; nunca mais de duas fontes.
    expect(state.maxFamilies).toBe(2);
    expect(state.maxRequests).toBeLessThanOrEqual(3);
    const beforePoll = count('external:'), initialRevisions = state.revisionReads.length;
    await page.clock.fastForward(61_000);
    await expect.poll(() => state.revisionReads.length).toBeGreaterThan(initialRevisions);
    await expect.poll(() => state.active.size).toBe(0);
    // Periodic revisions keep unchanged CSV projections cached. A revision of
    // the underlying batch invalidates the projections within the same lane.
    expect(count('external:')).toBe(beforePoll);
    state.revisions.promob_import_batches++;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.clock.fastForward(1_000);
    await expect.poll(() => count('external:')).toBeGreaterThan(beforePoll);
    await expect.poll(() => state.active.size).toBe(0);
    const beforeRecovery = count('production'), beforeRevision = state.revisionReads.length;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.clock.fastForward(1_000);
    await expect.poll(() => state.revisionReads.length).toBeGreaterThan(beforeRevision);
    await expect.poll(() => state.active.size).toBe(0);
    // An unchanged revision after the 60 s refresh must not duplicate the
    // expensive source reads. A real remote change still recovers immediately.
    expect(count('production')).toBe(beforeRecovery);
    state.revisions.production_entries++;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.clock.fastForward(1_000);
    await expect.poll(() => count('production')).toBeGreaterThan(beforeRecovery);
    await expect.poll(() => state.active.size).toBe(0);

    state.hold = item => item.family.startsWith('external:');
    state.revisions.promob_import_batches++;
    await page.clock.fastForward(61_000);
    await expect.poll(() => state.held.length).toBeGreaterThan(0);
    // Manual refresh joins the existing automated read rather than cancelling
    // it; the other sources share the remaining lane.
    await page.getByRole('button', { name: 'Atualizar produção e metas', exact: true }).click();
    // Filters and the last confirmed volume remain usable while CSV waits.
    await page.getByRole('combobox', { name: 'Turno do painel', exact: true }).click();
    await page.getByRole('option', { name: '1º Turno', exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'Turno do painel', exact: true })).toHaveText('1º Turno');
    await page.getByRole('combobox', { name: 'Turno do painel', exact: true }).click();
    await page.getByRole('option', { name: 'Todos os turnos', exact: true }).click();
    await expect(page.locator('[data-stage-card="Corte LSM"] [data-stage-value]')).toHaveText('10');
    release();
    await expect(page.getByRole('button', { name: 'Atualizar produção e metas', exact: true })).toBeEnabled();
    await expect.poll(() => state.active.size).toBe(0);
    expect(state.maxFamilies).toBeLessThanOrEqual(2);
    expect(state.maxRequests).toBeLessThanOrEqual(3);

    state.failExternal = true;
    await page.getByRole('button', { name: 'Atualizar produção e metas', exact: true }).click();
    const auditNotice = page.getByRole('alert').filter({ hasText: 'O Painel vai tentar novamente.' });
    await expect(auditNotice).toBeVisible();
    await expect(page.getByRole('button', { name: 'Atualizar produção e metas', exact: true })).toBeEnabled();
    const afterError = count(state.failedFamily);
    await page.clock.fastForward(31_000);
    await expect.poll(() => state.active.size).toBe(0);
    expect(count(state.failedFamily)).toBe(afterError);
    await page.clock.fastForward(61_000);
    await page.clock.fastForward(1_000);
    await expect.poll(() => count(state.failedFamily)).toBeGreaterThan(afterError);
    await expect(auditNotice).toHaveCount(0);
    await expect(page.locator('[data-stage-card="Corte LSM"] [data-stage-value]')).toHaveText('10');
    expect(state.maxFamilies).toBeLessThanOrEqual(2);
    expect(state.maxRequests).toBeLessThanOrEqual(3);
    expect(errors).toEqual([]);
    expect(fixture.mutations).toEqual([]);
    expect(fence.blocked.filter(row => !/^https:\/\/fonts\.(googleapis|gstatic)\.com$/.test(row.origin))).toEqual([]);
    const evidencePath = testInfo.outputPath('synthetic-dashboard-source-order.json');
    await writeFile(evidencePath, JSON.stringify({ maxActiveSourceFamilies: state.maxFamilies,
      maxActiveRequests: state.maxRequests, sources: state.starts,
      notes: 'Synthetic local HTTP concurrency only; no production capacity measurement.' }, null, 2));
    await testInfo.attach('synthetic-dashboard-source-order', { path: evidencePath, contentType: 'application/json' });
  } finally { release(); }
});

test('troca de setor cancela a fonte lenta e descarta consultas enfileiradas do contexto anterior', async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const { state, count, ready, release, fixture, fence } = await dashboardFixture(page, baseURL);
  try {
    await ready(LSM);
    state.hold = item => item.family === 'production' && item.sector === LSM;
    await page.getByRole('button', { name: 'Atualizar produção e metas', exact: true }).click();
    await expect.poll(() => state.held.length).toBe(1);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.clock.fastForward(1_000);
    await page.getByLabel('Trocar setor', { exact: true }).selectOption(CS);
    await expect(page.getByLabel('Trocar setor', { exact: true })).toHaveValue(CS);
    // CS must load before the delayed LSM response is released.
    await expect.poll(() => count('production', CS)).toBeGreaterThan(0);
    const switchedAt = state.starts.length;
    release();
    await ready(CS);
    expect(state.starts.slice(switchedAt).filter(item => item.sector === LSM)).toEqual([]);
    await expect(page.locator('[data-stage-card="Corte CS"] [data-stage-value]')).toHaveText('100');
    expect(errors).toEqual([]);
    expect(fixture.mutations).toEqual([]);
    expect(fence.blocked.filter(row => !/^https:\/\/fonts\.(googleapis|gstatic)\.com$/.test(row.origin))).toEqual([]);
  } finally { release(); }
});
