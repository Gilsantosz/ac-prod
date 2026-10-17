import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync('src/sw.js', 'utf8').replace(/^import .+;\n/gm, '');
function workerFixture({ base = '/', revision = 'new-index-revision' } = {}) {
  const calls = [];
  const plugins = [];
  const listeners = new Map();
  const scope = 'https://example.test' + base;
  const self = { registration: { scope }, location: new URL(scope), __WB_MANIFEST: [{ url: 'index.html', revision }], skipWaiting: vi.fn(), addEventListener: (event, callback) => listeners.set(event, callback) };
  class Strategy { constructor(options) { this.options = options; } }
  class Fallback { constructor(options) { this.options = options; } }
  const cacheNames = ['workbox-precache-kept', 'auth-fixture', 'pending-fixture', 'leoflow-navigation-old', 'leoflow-navigation-' + revision];
  const caches = { keys: vi.fn(async () => cacheNames), delete: vi.fn(async () => true) };
  const timeout = vi.fn(ms => ({ deadlineMs: ms }));
  class Request { constructor(request, options) { this.original = request; this.options = options; } }
  vm.runInNewContext(source, { self, URL, Request, AbortSignal: { timeout }, caches, clientsClaim: vi.fn(), registerRoute: (...args) => calls.push({ kind: 'route', args }), precacheAndRoute: manifest => calls.push({ kind: 'precache', manifest }), addPlugins: items => plugins.push(...items), cleanupOutdatedCaches: vi.fn(), NetworkFirst: Strategy, NetworkOnly: Strategy, PrecacheFallbackPlugin: Fallback });
  return { self, calls, plugins, listeners, caches, timeout };
}

describe('service-worker navigation and precache policy', () => {
  it.each(['/', '/ac-prod/'])('registers same-origin navigation before precache with offline fallback and explicit deadlines: %s', async base => {
    const worker = workerFixture({ base });
    const navigation = worker.calls[0];
    expect(navigation.kind).toBe('route');
    expect(worker.calls[1].kind).toBe('precache');
    const [matches, strategy] = navigation.args;
    expect(matches({ request: { mode: 'navigate' }, url: new URL('https://example.test' + base + 'index.html') })).toBe(true);
    expect(matches({ request: { mode: 'navigate' }, url: new URL('https://unrelated.test/') })).toBe(false);
    expect(matches({ request: { mode: 'cors' }, url: new URL('https://example.test/api') })).toBe(false);
    expect(strategy.options.networkTimeoutSeconds).toBe(3);
    expect(strategy.options.cacheName).toBe('leoflow-navigation-new-index-revision');
    const request = {};
    const bounded = await strategy.options.plugins[0].requestWillFetch({ request });
    expect(bounded.original).toBe(request);
    expect(bounded.options.signal.deadlineMs).toBe(4000);
    expect(strategy.options.plugins[1].options.fallbackURL).toBe('https://example.test' + base + 'index.html');
  });

  it.each([
    ['/assets/app.js', 'text/javascript', 200, true],
    ['/assets/app.js', 'application/javascript; charset=utf-8', 200, true],
    ['/assets/app.mjs', 'application/ecmascript', 200, true],
    ['/assets/app.js', 'text/html', 200, false],
    ['/assets/app.js', '', 200, false],
    ['/assets/app.css', 'text/css; charset=utf-8', 200, true],
    ['/assets/app.css', 'text/html', 200, false],
    ['/assets/app.js', 'text/javascript', 404, false],
    ['/index.html', 'text/html', 200, true],
    ['/logo.png', 'image/png', 200, true],
  ])('prevents SPA fallback poisoning the precache: %s %s %s', async (pathname, type, status, accepted) => {
    const worker = workerFixture();
    const response = { status, headers: { get: () => type } };
    const result = await worker.plugins[0].cacheWillUpdate({ request: { url: 'https://example.test' + pathname }, response });
    expect(result).toBe(accepted ? response : null);
  });

  it('removes only outdated own navigation caches, retaining unrelated caches and the current shell', async () => {
    const worker = workerFixture(); let completion;
    worker.listeners.get('activate')({ waitUntil: promise => { completion = promise; } });
    await completion;
    expect(worker.caches.delete).toHaveBeenCalledTimes(1);
    expect(worker.caches.delete).toHaveBeenCalledWith('leoflow-navigation-old');
  });

  it.each(['/assets/app.js', '/assets/app.mjs', '/assets/app.css'])('treats an existing HTML 200 precache entry as a miss to refetch %s', async pathname => {
    const worker = workerFixture();
    const request = { url: 'https://example.test' + pathname };
    const contaminated = { status: 200, headers: { get: () => 'text/html; charset=utf-8' } };
    expect(await worker.plugins[0].cachedResponseWillBeUsed({ request, cachedResponse: contaminated })).toBe(null);
    const repaired = { status: 200, headers: { get: () => pathname.endsWith('.css') ? 'text/css' : 'application/javascript' } };
    expect(await worker.plugins[0].cachedResponseWillBeUsed({ request, cachedResponse: repaired })).toBe(repaired);
    expect(await worker.plugins[0].cachedResponseWillBeUsed({ request, cachedResponse: undefined })).toBe(null);
  });

  it('uses a new navigation cache for a new HTML revision and accepts the existing update message', () => {
    const first = workerFixture({ revision: 'one' });
    const second = workerFixture({ revision: 'two' });
    expect(first.calls[0].args[1].options.cacheName).not.toBe(second.calls[0].args[1].options.cacheName);
    first.listeners.get('message')({ data: { type: 'SKIP_WAITING' } });
    expect(first.self.skipWaiting).toHaveBeenCalledTimes(2);
  });
});
