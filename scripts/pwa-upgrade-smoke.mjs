import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

// Real service-worker upgrade in an isolated origin, without a live account.
const repo = process.cwd();
const bridge = await readFile(path.join(repo, 'public/ac-prod/sw.js'), 'utf8');
const updater = await readFile(path.join(repo, 'src/lib/pwaUpdates.js'), 'utf8');
const preflight = await readFile(path.join(repo, 'src/preflight.js'), 'utf8');
const artifacts = path.join(repo, 'tmp/mes-dashboard');
await mkdir(artifacts, { recursive: true });
let phase = 'old';
let version = 1;
const oldHtml = `<!doctype html><html><head><meta charset="utf-8"></head><body><h1 id="mode">Modal antigo</h1><p>Furação · 21/09/2026, 09:00:00</p><p>Pedido: N/A</p><script>
window.startedWithController=Boolean(navigator.serviceWorker.controller);
localStorage.setItem('ac-prod-auth-fixture','sessao-preservada');
localStorage.setItem('lf_manifest_version','1.4.2');
window.seedReady=new Promise((resolve,reject)=>{const request=indexedDB.open('ac-prod-pending-fixture',1);request.onupgradeneeded=()=>request.result.createObjectStore('queue',{keyPath:'client_event_id'});request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result;const tx=db.transaction('queue','readwrite');tx.objectStore('queue').put({client_event_id:'pendente-1',code:'09907624'});tx.oncomplete=()=>{db.close();resolve()}}});
navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload());
navigator.serviceWorker.register('/ac-prod/sw.js',{scope:'/ac-prod/'});
</script></body></html>`;
const oldWorker = `self.addEventListener('install',event=>event.waitUntil(caches.open('old-pwa').then(cache=>cache.put('/old-index',new Response(${JSON.stringify(oldHtml)},{headers:{'Content-Type':'text/html'}}))).then(()=>self.skipWaiting())));self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));self.addEventListener('fetch',event=>{if(event.request.mode==='navigate')event.respondWith(caches.open('old-pwa').then(cache=>cache.match('/old-index')))});`;
const currentHtml = () => `<!doctype html><html><head><meta charset="utf-8"></head><body><h1 id="mode">Modal novo ${version}</h1><p>Pedido 143547 · Código 09907624</p><button>Enviar para reposição</button><script type="module">
import {startPwaUpdates} from '/pwaUpdates.js';
import {preflightReady} from '/preflight.js';
window.stopPwaUpdates=startPwaUpdates({baseUrl:'/',afterPreflight:preflightReady});
</script></body></html>`;
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  response.setHeader('Cache-Control', 'no-store');
  if (url.pathname === '/ac-prod/sw.js') {
    response.setHeader('Content-Type', phase === 'broken' ? 'text/html' : 'text/javascript');
    response.end(phase === 'old' ? oldWorker : phase === 'broken' ? currentHtml() : bridge);
  } else if (url.pathname === '/sw.js') {
    response.setHeader('Content-Type', 'text/javascript');
    // Like the production worker, a later version waits while a page is mounted.
    response.end(`// version ${version}\nself.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));`);
  } else if (url.pathname === '/pwaUpdates.js') {
    response.setHeader('Content-Type', 'text/javascript');
    response.end(updater);
  } else if (url.pathname === '/preflight.js') {
    response.setHeader('Content-Type', 'text/javascript');
    response.end(preflight);
  } else if (url.pathname === '/favicon.ico') {
    response.writeHead(204).end();
  } else {
    response.setHeader('Content-Type', 'text/html');
    response.end(phase === 'old' ? oldHtml : currentHtml());
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.PWA_CHROMIUM_PATH ? {
    executablePath: process.env.PWA_CHROMIUM_PATH,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  } : {}) });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const base = `http://127.0.0.1:${server.address().port}`;
  await page.goto(base + '/ac-prod/alertas-mes?sector=LSM');
  await page.waitForFunction(() => window.startedWithController && navigator.serviceWorker.controller?.scriptURL.endsWith('/ac-prod/sw.js'));
  await page.evaluate(() => window.seedReady);
  phase = 'broken';
  const failure = await page.evaluate(async () => {
    try { await (await navigator.serviceWorker.getRegistration()).update(); return ''; }
    catch (error) { return error.message; }
  });
  assert.match(failure, /MIME|text\/html/i, 'The old worker must fail to update against the SPA HTML response');
  assert.equal(await page.locator('#mode').innerText(), 'Modal antigo');

  phase = 'fixed';
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await page.waitForURL(base + '/alertas-mes?sector=LSM');
  await page.getByText('Modal novo 1', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Enviar para reposição', exact: true }).waitFor();
  await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js') && !navigator.serviceWorker.controller.scriptURL.includes('/ac-prod/'));
  assert.equal(await page.evaluate(() => localStorage.getItem('ac-prod-auth-fixture')), 'sessao-preservada');
  const readPending = () => page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('ac-prod-pending-fixture', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const row = db.transaction('queue', 'readonly').objectStore('queue').get('pendente-1');
      row.onsuccess = () => { db.close(); resolve(row.result); };
      row.onerror = () => reject(row.error);
    };
  }));
  const pending = await readPending();
  assert.equal(pending.code, '09907624', 'Pending collection must survive the upgrade');

  // Finish the initial update check before sending the next focus event.
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => {
    window.originalRootController = navigator.serviceWorker.controller;
    window.rootControllerChanges = 0;
    navigator.serviceWorker.addEventListener('controllerchange', () => { window.rootControllerChanges++; });
  });
  // A later release is detected without reloading a mounted operational page.
  version = 2;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForFunction(async () => {
    const registration = await navigator.serviceWorker.getRegistration('/');
    return registration?.waiting?.state === 'installed'
      && registration.waiting !== window.originalRootController;
  }, null, { timeout: 30000 });
  assert.deepEqual(await page.evaluate(() => ({
    original_controller_preserved: navigator.serviceWorker.controller === window.originalRootController,
    controller_changes: window.rootControllerChanges,
  })), { original_controller_preserved: true, controller_changes: 0 });
  assert.equal(await page.locator('#mode').innerText(), 'Modal novo 1');
  await page.reload();
  await page.getByText('Modal novo 2', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).search, '?sector=LSM');
  assert.equal(await page.evaluate(() => localStorage.getItem('ac-prod-auth-fixture')), 'sessao-preservada');
  assert.equal((await readPending()).code, '09907624');
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration('/')).updateViaCache), 'none');
  const result = { legacy_failure_reproduced: true, automatic_migration: true, query_preserved: true, auth_preserved: true, pending_collection_preserved: true, next_release_detected: true, waiting_worker_installed: true, mounted_page_preserved: true, next_release_updated_after_navigation: true };
  await writeFile(path.join(artifacts, 'pwa-upgrade-results.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  await context.close();
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
