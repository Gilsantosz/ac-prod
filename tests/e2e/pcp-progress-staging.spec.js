import { test, expect } from 'playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { assertLoadTarget, readPrivateJson } from '../load/leoflow-load-core.mjs';

test.use({ trace: 'off', video: 'off', screenshot: 'off', serviceWorkers: 'block' });
test('PCP real: progresso confirmado no DOM durante os produtores', async ({ page, baseURL }) => {
  const ref = 'smnsihksrhzbkhcbdjfu', alias = 'pcp-4';
  test.skip(process.env.LEOFLOW_STAGE_PROGRESS_ENABLED !== 'true', 'Requires the paired staging browser runner.');
  const duration = Number(process.env.LEOFLOW_STAGE_PROGRESS_DURATION_MS || 60000);
  test.setTimeout(duration + 180000);
  const origin = assertLoadTarget({ classification: 'staging', projectRef: ref, supabaseUrl: `https://${ref}.supabase.co`, frontendUrl: baseURL }, process.env.LEOFLOW_STAGE_BROWSER_CONFIRM);
  const accounts = await readPrivateJson(process.env.LEOFLOW_STAGE_ACCOUNTS_FILE);
  const app = JSON.parse(await readFile(process.env.LEOFLOW_STAGE_APP_MANIFEST, 'utf8'));
  const manifest = JSON.parse(await readFile(process.env.LEOFLOW_STAGE_PROGRESS_MANIFEST, 'utf8'));
  const actor = app.actors.find(item => item.alias === alias);
  const producer = manifest.producers.pcp.actors.find(item => item.credential === alias);
  const allowedIds = producer.resources.map(item => item.jobId);
  expect(app.project_ref).toBe(ref);
  expect(allowedIds.length).toBeGreaterThan(0);
  const requests = [], errors = [];
  await page.setViewportSize({ width: Number(process.env.LEOFLOW_STAGE_PROGRESS_WIDTH || 1280), height: 844 });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.protocol === 'data:' || [origin, new URL(baseURL).origin].includes(url.origin) ? route.continue() : route.abort('blockedbyclient');
  });
  page.on('pageerror', () => errors.push('uncaught_page_error'));
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin !== origin || !url.pathname.endsWith('/list_pcp_file_jobs_v1')) return;
    const timing = response.request().timing();
    const sent = new Date(timing.startTime).toISOString();
    requests.push({ endpoint: 'list_pcp_file_jobs_v1', status: response.status(), sent_at: sent, received_at: new Date().toISOString() });
    void response.json().then(body => page.evaluate(({ jobs, sentAt }) => {
      window.__progressServerSnapshots ||= {};
      for (const job of jobs) {
        const key = JSON.stringify([job.job_id, job.state, job.phase, Number(job.processed || 0), job.updated_at]);
        window.__progressServerSnapshots[key] = sentAt;
      }
    }, { jobs: (body.jobs || []).filter(job => allowedIds.includes(job.job_id)).map(job => ({ job_id: job.job_id, state: job.state,
      phase: job.phase, processed: job.processed, updated_at: job.updated_at })), sentAt: sent })).catch(() => {});
  });
  await page.goto('login');
  await page.getByLabel(/E-mail Corporativo/i).fill(accounts[alias].email);
  await page.getByLabel('Senha', { exact: true }).fill(accounts[alias].password);
  await page.getByRole('button', { name: /Entrar no Leo Flow/i }).click();
  await expect(page.getByLabel('Trocar setor')).toHaveValue(actor.sectorId, { timeout: 60000 });
  const identity = await page.evaluate(projectRef => {
    const session = JSON.parse(localStorage.getItem(`ac-prod-auth-${projectRef}`) || 'null');
    if (!session?.access_token) return null;
    const claims = JSON.parse(atob(session.access_token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')));
    return { subject: claims.sub, session: claims.session_id };
  }, ref);
  expect(identity?.subject).toBe(actor.id);
  expect(identity?.session).toMatch(/^[0-9a-f-]{36}$/);
  await page.evaluate(path => {
    history.pushState({ ...history.state, idx: (history.state?.idx || 0) + 1 }, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, new URL('pcp?tab=import', baseURL).href);
  const section = page.getByRole('region', { name: 'Trabalhos PCP no servidor', exact: true });
  await expect(section).toBeVisible({ timeout: 60000 });
  await section.scrollIntoViewIfNeeded();
  await page.evaluate(ids => {
    const allow = new Set(ids);
    window.__progressDom = [];
    let pending = false;
    const capture = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        pending = false;
        for (const row of document.querySelectorAll('[data-file-job-id]')) {
          if (!allow.has(row.dataset.fileJobId)) continue;
          const box = row.getBoundingClientRect();
          if (box.bottom <= 0 || box.top >= innerHeight || !box.width || !box.height) continue;
          window.__progressDom.push({ job_id: row.dataset.fileJobId, kind: 'pcp',
            state: row.dataset.fileJobState, phase: row.dataset.fileJobPhase,
            processed: Number(row.dataset.fileJobProcessed || 0), total: Number(row.dataset.fileJobTotal || 0),
            execution_token: row.dataset.fileJobExecutionToken || null,
            server_updated_at: row.dataset.fileJobUpdatedAt || null,
            server_completed_at: row.dataset.fileJobCompletedAt || null,
            server_accepted_at: row.dataset.fileJobAcceptedAt || null,
            request_sent_at: window.__progressServerSnapshots?.[JSON.stringify([row.dataset.fileJobId,
              row.dataset.fileJobState, row.dataset.fileJobPhase, Number(row.dataset.fileJobProcessed || 0), row.dataset.fileJobUpdatedAt])] || null,
            received_at: new Date().toISOString() });
        }
      }));
    };
    window.__progressObserver = new MutationObserver(capture);
    window.__progressObserver.observe(document.querySelector('[aria-label="Trabalhos PCP no servidor"]'), { subtree: true, attributes: true, childList: true, characterData: true });
    // Unchanged snapshots retain their matching successful server poll for
    // uncertainty bounds, while remaining excluded from progress percentiles.
    window.__progressCaptureTimer = setInterval(capture, 1000);
    capture();
  }, allowedIds);
  const output = process.env.LEOFLOW_STAGE_BROWSER_OUTPUT;
  await mkdir(output, { recursive: true });
  await writeFile(`${output}/progress-ready.json`, `${JSON.stringify({ ready_at: new Date().toISOString(), source_sha: process.env.LEOFLOW_STAGE_BROWSER_SOURCE_SHA, alias, allowed_job_ids: allowedIds })}\n`);
  const start = Date.now();
  let terminal = false;
  do {
    await page.waitForTimeout(2500);
    terminal = await page.evaluate(ids => ids.every(id => {
      const latest = window.__progressDom.findLast(item => item.job_id === id);
      return latest && ['completed', 'failed', 'conflict', 'stopped'].includes(latest.state);
    }), allowedIds);
  } while (!terminal && Date.now() - start < duration);
  const observations = await page.evaluate(() => { window.__progressObserver.disconnect(); clearInterval(window.__progressCaptureTimer); return window.__progressDom; });
  await writeFile(`${output}/progress-dom.json`, `${JSON.stringify({ format: 'leoflow-rendered-checkpoint-raw-v1', project_ref: ref,
    source_sha: process.env.LEOFLOW_STAGE_BROWSER_SOURCE_SHA, source_fingerprint: process.env.LEOFLOW_STAGE_BROWSER_SOURCE_FINGERPRINT,
    run_id: process.env.LEOFLOW_STAGE_BROWSER_RUN_ID, observed_duration_ms: Date.now() - start, all_allowed_jobs_terminal: terminal,
    alias, ...identity, width: page.viewportSize().width, allowed_job_ids: allowedIds, real_authenticated_api: true,
    intercepted_backend: false, measurement: 'Visible job row after two animation frames; raw server timestamps require bounded database clock calibration from the paired load report.',
    observations, requests, page_errors: errors, capacity_certified: false }, null, 2)}\n`);
  expect(errors).toEqual([]);
  expect(observations.length).toBeGreaterThan(0);
});
