import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import process from 'node:process';
import { chromium } from 'playwright';

// Uses a real compiled worker with a small synthetic precache. No product API,
// login, production origin, or existing browser profile is used by this harness.
const repo = fileURLToPath(new URL('../..', import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--build-dir')) {
  throw new Error('Usage: node tests/e2e/pwa-release-lifecycle.mjs [--build-dir LOCAL_BUILD_DIRECTORY]');
}
const buildDirectory = resolve(args[1] || resolve(repo, 'dist'));
const sw = readFileSync(resolve(buildDirectory, 'sw.js'), 'utf8');
if (!sw.includes('empty-app-startup')) throw new Error('Build the current PWA before running this harness');
const bootstrap = readFileSync(repo + '/public/registerSW.js', 'utf8');
const updater = readFileSync(repo + '/src/lib/pwaUpdates.js', 'utf8');
const manifestMatch = sw.match(/const (\w+)=(\[\{(?:"revision"|"url").*?\}\])/);
if (!manifestMatch) throw new Error('Built SW manifest not found');
const builtManifest = JSON.parse(manifestMatch[2]);
let release = 'one';
let brokenVisits = 0;
let slowRequests = 0;
const log = [];
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const poll = async (read, message, timeout = 15000) => {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try { if (await read()) return; } catch { /* An expected recovery can replace its execution context. */ }
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  throw new Error('Timed out: ' + message);
};
const html = (version, broken = false) => `<!doctype html><html><head><script src="/registerSW.js" data-leoflow-mode="production"></script></head><body><div id="root"></div>${broken ? '<script type="module" src="/missing-entry.js"></script>' : `<script type="module">import {startPwaUpdates} from '/pwa-updates.js';document.getElementById('root').innerHTML='<input id="selection" value="${version}"><button id="lazy">Open lazy route</button><output id="result"></output>';window.release='${version}';startPwaUpdates();document.getElementById('lazy').onclick=async()=>{try {const route=await import('/assets/lazy-${version}.js');document.getElementById('result').textContent=route.release;}catch(error){document.getElementById('result').textContent='ERROR:'+error.message;}};</script>`}</body></html>`;
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  response.setHeader('Cache-Control', 'no-store');
  const send = (type, body, status = 200) => { if (response.destroyed) return; response.writeHead(status, { 'Content-Type': type }); response.end(body); };
  if (url.pathname === '/sw.js') {
    const manifest = [
      { url: 'index.html', revision: release + '-index' },
      { url: 'registerSW.js', revision: release + '-bootstrap' },
      { url: 'pwa-updates.js', revision: release + '-updater' },
      { url: 'assets/lazy-' + release + '.js', revision: null },
    ];
    return send('text/javascript', sw.replace(manifestMatch[2], JSON.stringify(manifest)));
  }
  if (url.pathname === '/registerSW.js') return send('text/javascript', bootstrap);
  if (url.pathname === '/pwa-updates.js') return send('text/javascript', updater);
  if (url.pathname === '/missing-entry.js') return send('text/javascript', '', 404);
  if (url.pathname.startsWith('/assets/lazy-')) {
    if (url.pathname !== '/assets/lazy-' + release + '.js') return send('text/javascript', '', 404);
    return send('text/javascript', `export const release='${release}';`);
  }
  if (url.pathname === '/failed-second') return send('text/html', html(release, true));
  if (url.pathname === '/broken-entry') { brokenVisits++; return send('text/html', html(release, brokenVisits === 1)); }
  if (url.pathname === '/slow-navigation') {
    slowRequests++;
    const timeout = setTimeout(() => send('text/html', html(release)), 6500);
    response.on('close', () => clearTimeout(timeout));
    return;
  }
  return send('text/html', html(release));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
let context;
const remoteRequests = [];
try {
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ serviceWorkers: 'allow' });
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin !== origin) { remoteRequests.push(route.request().url()); return route.abort(); }
    return route.continue();
  });
  const first = await context.newPage();
  await first.goto(origin + '/consulta-pedidos');
  await poll(() => first.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'initial controller');
  await first.locator('#selection').fill('CSV-and-piece-selection-preserved');
  const cachedOldChunk = await first.evaluate(async () => Boolean(await caches.match('/assets/lazy-one.js')));
  assert(cachedOldChunk, 'Initial release lazy chunk was not precached');
  release = 'two';
  await first.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await poll(() => first.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting)), 'waiting release two');
  await first.evaluate(async () => (await navigator.serviceWorker.getRegistration()).waiting.postMessage({type:'SKIP_WAITING'}));
  await new Promise(resolve => setTimeout(resolve, 250));
  assert(await first.locator('#selection').inputValue() === 'CSV-and-piece-selection-preserved', 'Mounted state was discarded by update');
  await first.locator('#lazy').click();
  await poll(() => first.locator('#result').textContent().then(value => value === 'one'), 'old lazy route after deploy');
  log.push({ check: 'mounted update and removed old server chunk', result: 'selection retained; lazy route one opened from old cache' });

  const freshHtml = await context.newPage();
  await freshHtml.goto(origin + '/fresh-html-with-old-worker');
  await poll(() => freshHtml.evaluate(() => window.release === 'two'), 'new HTML under previous worker');
  await freshHtml.locator('#lazy').click();
  await poll(() => freshHtml.locator('#result').textContent().then(value => value === 'two'), 'new lazy route with previous worker');
  assert(await first.locator('#selection').inputValue() === 'CSV-and-piece-selection-preserved', 'Fresh second tab changed first tab state');
  log.push({ check: 'new HTML under previous worker', result: 'new route two and existing route one coexist while update waits' });
  await freshHtml.close();

  const second = await context.newPage();
  await second.goto(origin + '/failed-second');
  await new Promise(resolve => setTimeout(resolve, 700));
  assert(await first.locator('#selection').inputValue() === 'CSV-and-piece-selection-preserved', 'Second tab recovery replaced mounted first tab');
  assert(await first.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting)), 'Worker activated while another app tab was open');
  log.push({ check: 'failed second tab', result: 'waiting worker retained; running first tab unaffected' });
  await second.close();
  await first.close();

  const next = await context.newPage();
  await next.goto(origin + '/consulta-pedidos');
  await poll(() => next.evaluate(async () => Boolean(navigator.serviceWorker.controller) && !(await navigator.serviceWorker.getRegistration()).waiting), 'natural activation');
  await poll(() => next.evaluate(async () => !await caches.match('/assets/lazy-one.js')), 'old chunk removed only after old tabs closed');
  assert(await next.evaluate(() => window.release) === 'two', 'Next opening did not load new release');
  log.push({ check: 'close old clients and reopen', result: 'release two active; previous release cache cleaned on activation' });

  const started = Date.now();
  await next.goto(origin + '/slow-navigation', { waitUntil: 'domcontentloaded' });
  await next.locator('#selection').waitFor();
  const slowMs = Date.now() - started;
  assert(slowMs >= 2800 && slowMs < 5600, 'Slow navigation did not fall back within the 4-second deadline: ' + slowMs);
  log.push({ check: 'slow network navigation', ms: slowMs, result: 'cached shell restored before delayed response' });

  await context.setOffline(true);
  await next.goto(origin + '/offline-route', { waitUntil: 'domcontentloaded' });
  await next.locator('#lazy').click();
  await poll(() => next.locator('#result').textContent().then(value => value === 'two'), 'offline lazy route');
  log.push({ check: 'offline next navigation', result: 'cached shell and release two lazy route usable' });
  await context.setOffline(false);
  await next.close();

  release = 'three';
  const recovering = await context.newPage();
  await recovering.goto(origin + '/broken-entry');
  await poll(() => recovering.evaluate(() => window.release === 'three'), 'single empty failed startup recovers');
  assert(brokenVisits === 2, 'Expected one recovery reload; visits=' + brokenVisits);
  log.push({ check: 'single empty failed startup', result: 'release three installed, took over, and recovered with one reload' });
  assert(remoteRequests.length === 0, 'Unexpected remote requests occurred');
  console.log(JSON.stringify({ syntheticFixture: true, node: process.version, chromium: browser.version(), checks: log, remoteRequests: remoteRequests.length, slowRequests, compiledPrecacheEntries: builtManifest.length, compiledJsEntries: builtManifest.filter(entry => entry.url.endsWith('.js')).length }, null, 2));
} finally {
  await context?.close();
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
