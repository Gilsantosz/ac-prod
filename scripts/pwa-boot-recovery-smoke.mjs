import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';
import { chromium } from 'playwright';

// Isolated HTTP origin and synthetic app. Uses the real Vite/PWA configuration,
// CSP, bootstrap, update lifecycle, worker and offline cache; never a live login.
const repo = process.cwd();
const root = await mkdtemp(path.join(repo, '.pwa-boot-smoke-'));
const artifacts = process.env.PWA_ARTIFACTS || path.join(repo, 'tmp/pwa-boot-recovery');
await mkdir(artifacts, { recursive: true });
await mkdir(path.join(root, 'src'));
const appHtml = await readFile(path.join(repo, 'index.html'), 'utf8');
const csp = appHtml.match(/<meta[^>]+http-equiv="Content-Security-Policy"[^>]*>/i)?.[0] || '';
await writeFile(path.join(root, 'src/sw.js'), await readFile(path.join(repo, 'src/sw.js')));
let server;
let browser;
let phase = 'current';
let activeOut;
const results = [];
const sockets = new Set();
const check = async (name, fn) => {
  const detail = await fn(); results.push({ name, passed: true, detail });
  console.log('PASS', name, detail || '');
};
async function fixture(version, base = '/') {
  const out = path.join(root, `dist-${version}-${base === '/' ? 'root' : 'base'}`);
  await writeFile(path.join(root, 'index.html'), `<!doctype html><html><head><meta charset="utf-8">${csp}</head><body><div id="root"></div><script src="%BASE_URL%registerSW.js" data-leoflow-mode="%MODE%"></script><script type="module" src="/main.js"></script></body></html>`);
  await writeFile(path.join(root, 'main.js'), `import {startPwaUpdates} from '@/lib/pwaUpdates';
document.getElementById('root').innerHTML='<h1 id="version">Version ${version}</h1><input id="collection" aria-label="Synthetic collection" />';
window.startedAt=Date.now();window.stopPwaUpdates=startPwaUpdates({baseUrl:import.meta.env.BASE_URL});`);
  process.env.VITE_APP_BASE = base;
  await build({ configFile: path.join(repo, 'vite.config.js'), root, base, publicDir: path.join(repo, 'public'), logLevel: 'warn', build: { outDir: out, emptyOutDir: true, rollupOptions: { output: { manualChunks: () => undefined } } } });
  return out;
}
const oldHtml = `<!doctype html><html><head><meta charset="utf-8">${csp}</head><body><div id="root"></div><script src="/registerSW.js" data-leoflow-mode="production"></script><script type="module" src="/assets/removed-entry.js"></script></body></html>`;
const oldWorker = `self.addEventListener('install',e=>e.waitUntil(caches.open('fixture-old-shell').then(c=>c.put('/fixture-index',new Response(${JSON.stringify(oldHtml)},{headers:{'Content-Type':'text/html'}}))).then(()=>self.skipWaiting())));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{if(e.request.mode==='navigate')e.respondWith(caches.open('fixture-old-shell').then(c=>c.match('/fixture-index')))});`;
try {
  const v1 = await fixture(1);
  const v2 = await fixture(2);
  const baseBuild = await fixture(3, '/ac-prod/');
  activeOut = v1;
  server = createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    response.setHeader('Cache-Control', 'no-store');
    if (pathname.startsWith('/slow-navigation')) return; // Tests the worker's hard deadline.
    if (pathname === '/sw.js' && phase === 'old') {
      response.writeHead(200, { 'Content-Type': 'text/javascript' }); response.end(oldWorker); return;
    }
    if (pathname === '/seed-old') {
      response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('<div>Seed old worker</div>'); return;
    }
    if (pathname === '/assets/removed-entry.js') {
      // Reproduce Cloudflare's observed HTML 200 for a removed JS bundle.
      response.writeHead(200, { 'Content-Type': 'text/html' }); response.end(oldHtml); return;
    }
    if (phase === 'bad-asset' && pathname.startsWith('/assets/') && /\.js$/.test(pathname)) {
      response.writeHead(200, { 'Content-Type': 'text/html' }); response.end(oldHtml); return;
    }
    const relative = (activeOut === baseBuild && pathname.startsWith('/ac-prod/') ? pathname.slice('/ac-prod/'.length) : pathname.slice(1)) || 'index.html';
    const filename = path.resolve(activeOut, relative);
    if (!filename.startsWith(activeOut + path.sep)) { response.writeHead(403).end(); return; }
    try {
      const bytes = await readFile(filename);
      const mime = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' }[path.extname(filename)] || 'application/octet-stream';
      response.writeHead(200, { 'Content-Type': mime }); response.end(bytes);
    } catch {
      response.writeHead(200, { 'Content-Type': 'text/html' }); response.end(await readFile(path.join(activeOut, 'index.html')));
    }
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PWA_CHROMIUM_PATH ? { executablePath: process.env.PWA_CHROMIUM_PATH } : {}) });

  await check('fresh HTML, visited/unvisited offline navigation and bounded cold navigation', async () => {
    const context = await browser.newContext(); const page = await context.newPage();
    await page.goto(origin + '/consulta-pedidos');
    await page.locator('#version').waitFor();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await page.goto(origin + '/consulta-pedidos');
    await context.setOffline(true);
    await page.goto(origin + '/consulta-pedidos');
    assert.equal(await page.locator('#version').innerText(), 'Version 1');
    await page.goto(origin + '/unvisited-offline');
    assert.equal(await page.locator('#version').innerText(), 'Version 1');
    await context.setOffline(false);
    const started = Date.now(); await page.goto(origin + '/slow-navigation-cold', { timeout: 10000 });
    await page.locator('#version').waitFor();
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 6500, `Cold navigation fallback took ${elapsed}ms`);
    assert.ok(elapsed >= 3000, 'Hanging network must exercise the deadline');
    await context.close(); return { offline_visited: true, offline_unvisited: true, cold_timeout_ms: elapsed };
  });

  await check('failed entry module recovers through the independent bootstrap and updates the old controller', async () => {
    phase = 'old'; activeOut = v1;
    const context = await browser.newContext(); const page = await context.newPage();
    await page.goto(origin + '/seed-old');
    await page.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    phase = 'current';
    const moduleErrors = [];
    page.on('console', message => { if (message.type() === 'error') moduleErrors.push(message.text()); });
    await page.goto(origin + '/coleta');
    await page.getByText('Version 1', { exact: true }).waitFor({ timeout: 20000 });
    assert.ok(moduleErrors.some(message => /MIME|module script/i.test(message)), 'The removed JS module must reproduce the HTML MIME failure');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('leoflow:boot-recovery:/'+location.pathname)), null, 'Healthy boot clears the one-shot marker');
    await context.close(); return { broken_module_mime_reproduced: true, empty_collection_boot_recovered: true };
  });

  await check('mounted collection retains input, login fixture and pending IndexedDB during update; next navigation is fresh', async () => {
    activeOut = v1;
    const context = await browser.newContext(); const page = await context.newPage();
    await page.goto(origin + '/coleta'); await page.locator('#version').waitFor();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await page.locator('#collection').fill('09907624');
    await page.evaluate(() => new Promise((resolve, reject) => {
      localStorage.setItem('auth-fixture', 'preserved');
      const request = indexedDB.open('pwa-synthetic-pending', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('queue');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { const db = request.result; const tx = db.transaction('queue', 'readwrite'); tx.objectStore('queue').put('09907624', 'pending'); tx.oncomplete = () => { db.close(); resolve(); }; };
    }));
    activeOut = v2;
    await page.evaluate(async () => {
      window.originalMountedController = navigator.serviceWorker.controller;
      window.mountedControllerChanges = 0;
      navigator.serviceWorker.addEventListener('controllerchange', () => { window.mountedControllerChanges += 1; });
      const registration = await navigator.serviceWorker.getRegistration('/');
      window.readMountedWaitingState = () => {
        if (registration.waiting?.state !== 'installed') return false;
        return {
          waiting_installed: true,
          waiting_is_new: registration.waiting !== window.originalMountedController,
          original_controller_preserved: navigator.serviceWorker.controller === window.originalMountedController,
          controller_changes: window.mountedControllerChanges,
        };
      };
      await registration.update();
    });
    const updateState = await (await page.waitForFunction(() => window.readMountedWaitingState(), null, { timeout: 20000 })).jsonValue();
    assert.deepEqual(updateState, { waiting_installed: true, waiting_is_new: true, original_controller_preserved: true, controller_changes: 0 });
    assert.equal(await page.locator('#version').innerText(), 'Version 1');
    assert.equal(await page.locator('#collection').inputValue(), '09907624');
    assert.deepEqual(await page.evaluate(() => ({ original_controller_preserved: navigator.serviceWorker.controller === window.originalMountedController, controller_changes: window.mountedControllerChanges })), { original_controller_preserved: true, controller_changes: 0 });
    await page.goto(origin + '/consulta-pedidos');
    assert.equal(await page.locator('#version').innerText(), 'Version 2');
    assert.equal(await page.evaluate(() => localStorage.getItem('auth-fixture')), 'preserved');
    const pending = await page.evaluate(() => new Promise(resolve => { const request = indexedDB.open('pwa-synthetic-pending', 1); request.onsuccess = () => { const db = request.result; const value = db.transaction('queue').objectStore('queue').get('pending'); value.onsuccess = () => { db.close(); resolve(value.result); }; }; }));
    assert.equal(pending, '09907624');
    await context.close(); return { no_form_reload: true, ...updateState, auth_preserved: true, pending_preserved: true, next_navigation_version: 2 };
  });

  await check('rejects an upgrade whose JS precache returns SPA HTML 200, retaining the working controller', async () => {
    activeOut = v1;
    const context = await browser.newContext(); const page = await context.newPage();
    await page.goto(origin + '/coleta'); await page.locator('#version').waitFor();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    activeOut = v2; phase = 'bad-asset';
    const state = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration('/');
      const active = registration.active;
      const finished = new Promise(resolve => registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        installing.addEventListener('statechange', () => { if (['redundant', 'activated'].includes(installing.state)) resolve(installing.state); });
      }, { once: true }));
      await registration.update();
      const installation = await finished;
      const invalid = [];
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const request of await cache.keys()) {
          if (/\.js(?:\?|$)/.test(request.url)) {
            const response = await cache.match(request);
            if (!/javascript|ecmascript/i.test(response.headers.get('content-type') || '')) invalid.push(request.url);
          }
        }
      }
      return { installation, same_controller: registration.active === active && navigator.serviceWorker.controller === active, invalid_cached_js: invalid };
    });
    phase = 'current';
    assert.equal(state.installation, 'redundant');
    assert.equal(state.same_controller, true);
    assert.deepEqual(state.invalid_cached_js, []);
    assert.equal(await page.locator('#version').innerText(), 'Version 1');
    await context.close(); return state;
  });

  await check('build base /ac-prod/ registers its worker and opens an uncached route offline', async () => {
    activeOut = baseBuild;
    const context = await browser.newContext(); const page = await context.newPage();
    await page.goto(origin + '/ac-prod/consulta-pedidos'); await page.locator('#version').waitFor();
    await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith('/ac-prod/sw.js'));
    await context.setOffline(true); await page.goto(origin + '/ac-prod/unvisited-offline');
    assert.equal(await page.locator('#version').innerText(), 'Version 3');
    await context.close(); return { base_scope: '/ac-prod/', offline_fallback: true };
  });
} finally {
  await writeFile(path.join(artifacts, 'pwa-boot-recovery-results.json'), JSON.stringify({ results }, null, 2));
  await browser?.close();
  for (const socket of sockets) socket.destroy();
  if (server) await new Promise(resolve => server.close(resolve));
  await rm(root, { recursive: true, force: true });
}
