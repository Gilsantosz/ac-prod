import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { WEB_REVISION } from '../../worker/copilot-web.mjs';
const CLOUD = 'https://ac-prod2.gilsantos-pereira.workers.dev';
const PAGES = 'https://gilsantosz.github.io';
const PRODUCTION = 'https://leoflow.net';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const published = process.argv.includes('--published');
const expectedCommitSha = process.env.EXPECTED_COMMIT_SHA || process.env.GITHUB_SHA;

if (published) {
  assert.match(expectedCommitSha || '', /^[a-f0-9]{40}$/, 'A prova publicada exige o SHA completo do release esperado');
  let ready = false;
  // Publication is asynchronous. Check the actual release, not a fixed sleep.
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const [htmlResponse, apiResponse, infoResponse] = await Promise.all([
        fetch(`${PRODUCTION}/?check=${expectedCommitSha}`, { signal: AbortSignal.timeout(10000), cache: 'no-store' }),
        fetch(`${CLOUD}/api/copilot/status`, { signal: AbortSignal.timeout(10000), cache: 'no-store' }),
        fetch(`${PRODUCTION}/build-info.json?check=${expectedCommitSha}`, { signal: AbortSignal.timeout(10000), cache: 'no-store' }),
      ]);
      const html = await htmlResponse.text();
      const info = await infoResponse.json();
      ready = html.match(/connect-src\s+([^;]+)/)?.[1].split(/\s+/).includes(CLOUD)
        && apiResponse.status === 401 && apiResponse.headers.get('X-Copilot-Revision') === WEB_REVISION
        && info.commit_sha === expectedCommitSha;
      if (ready) break;
    } catch { /* Deployment or CDN still converging. */ }
    await sleep(10000);
  }
  assert.ok(ready, 'Publicação correspondente ao commit e à revisão da API não confirmada');
}

const browser = await chromium.launch();
try {
  for (const origin of (published ? [PRODUCTION, CLOUD] : [PAGES, CLOUD, PRODUCTION])) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    const pageUrl = origin === PAGES ? `${origin}/ac-prod/ia-operacional` : `${origin}/ia-operacional`;
    const observed = [];
    if (!published) {
      const html = readFileSync('dist/index.html', 'utf8');
      // Serve the exact built HTML under both production origins. Do not remove
      // or rewrite its CSP. UI behavior is covered by component integration tests.
      await context.route('**/*', async (route) => {
        const request = route.request(); const url = new URL(request.url());
        if (request.isNavigationRequest() && url.origin === origin) return route.fulfill({ contentType: 'text/html', body: html });
        if (url.origin === CLOUD && url.pathname.startsWith('/api/copilot/')) {
          observed.push({ path: url.pathname, method: request.method(), body: request.postData() });
          const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization,apikey,content-type', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
          if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          return route.fulfill({ contentType: 'application/json', headers, body: JSON.stringify(url.pathname.endsWith('/status') ? { webSearch: true } : { content: 'Resposta de teste', webUsed: true }) });
        }
        return route.abort();
      });
    }
    await page.goto(pageUrl, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => { window.copilotCspViolations = []; document.addEventListener('securitypolicyviolation', (event) => window.copilotCspViolations.push({ directive: event.effectiveDirective, uri: event.blockedURI })); });
    const response = await page.evaluate(async ({ cloud, published }) => {
      const result = await fetch(`${cloud}/api/copilot/status`, { headers: { 'Content-Type': 'application/json' }, credentials: 'omit' });
      return { status: result.status, revision: result.headers.get('X-Copilot-Revision'), body: await result.json(), published };
    }, { cloud: CLOUD, published });
    if (published) {
      assert.equal(response.status, 401, 'Sessão ausente deve continuar bloqueada pela API, não pela CSP');
      assert.equal(response.revision, WEB_REVISION);
    } else {
      assert.equal(response.body.webSearch, true);
      const answer = await page.evaluate(async (cloud) => (await fetch(`${cloud}/api/copilot/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer synthetic-browser-check', apikey: 'sb_publishable_test' }, body: JSON.stringify({ question: 'ASQ Pareto', webSearch: true }) })).json(), CLOUD);
      assert.equal(answer.webUsed, true);
      assert.ok(observed.some((request) => request.method === 'POST' && JSON.parse(request.body).question === 'ASQ Pareto'));
    }
    const violations = await page.evaluate(() => window.copilotCspViolations);
    assert.equal(violations.filter((event) => event.directive === 'connect-src' && event.uri.startsWith(CLOUD)).length, 0);
    if (!published) {
      const rejected = await page.evaluate(async () => { try { await fetch('https://not-allowed.invalid/check'); return false; } catch { return true; } });
      assert.ok(rejected, 'Origens não autorizadas continuam bloqueadas');
      await page.waitForTimeout(100);
      assert.ok((await page.evaluate(() => window.copilotCspViolations)).some((event) => event.directive === 'connect-src' && event.uri.startsWith('https://not-allowed.invalid')));
    }
    console.log(published ? 'PUBLISHED_CSP_CORS_OK' : 'COMPILED_CSP_BROWSER_OK', origin, response.status);
    await context.close();
  }
} finally { await browser.close(); }
