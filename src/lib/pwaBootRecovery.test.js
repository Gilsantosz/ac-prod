import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const bootstrap = readFileSync('public/registerSW.js', 'utf8');
const updater = readFileSync('src/lib/pwaUpdates.js', 'utf8').replaceAll('export function ', 'function ');
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function surface({ pathname = '/consulta-pedidos', online = true, mounted = false, mode = 'production', base = '/' } = {}) {
  const listeners = new Map();
  const target = prefix => ({
    addEventListener: (name, listener) => listeners.set(prefix + name, [...(listeners.get(prefix + name) || []), listener]),
    removeEventListener: (name, listener) => listeners.set(prefix + name, (listeners.get(prefix + name) || []).filter(item => item !== listener)),
  });
  const emit = (prefix, name, event = {}) => (listeners.get(prefix + name) || []).forEach(listener => listener(event));
  const location = { protocol: 'https:', href: 'https://example.test' + pathname, pathname, reload: vi.fn() };
  const worker = { scriptURL: 'https://example.test' + base + 'sw.js' };
  const registration = { scope: 'https://example.test' + base, active: worker, update: vi.fn(async () => {}), installing: null, waiting: null };
  const workers = { ...target('worker:'), controller: worker, register: vi.fn(async () => registration), getRegistrations: vi.fn(async () => [registration]), getRegistration: vi.fn(async () => registration) };
  const storage = new Map();
  const timers = [];
  let observer;
  const root = { hasChildNodes: () => mounted };
  const window = { ...target('window:'), location, setInterval: vi.fn(() => 1), clearInterval: vi.fn() };
  const document = { ...target('document:'), currentScript: { src: 'https://example.test' + base + 'registerSW.js', dataset: { leoflowMode: mode } }, documentElement: {}, getElementById: () => root, visibilityState: 'visible' };
  const context = vm.createContext({ window, document, location, navigator: { onLine: online, serviceWorker: workers }, URL, console: { warn: vi.fn() }, MutationObserver: class { constructor(callback) { observer = callback; } observe() {} disconnect() {} }, sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) }, setTimeout: callback => timers.push(callback) });
  return { context, location, registration, workers, storage, emit, timers, mount: () => { mounted = true; observer?.(); }, run: () => vm.runInContext(bootstrap, context), start: () => { vm.runInContext(updater + '\nwindow.stop = startPwaUpdates();', context); } };
}

describe('independent PWA startup recovery', () => {
  it('waits for an in-flight update when the entry module fails, and reloads only after the new controller', async () => {
    const app = surface();
    let resolveUpdate;
    app.registration.update.mockImplementation(() => new Promise(resolve => { resolveUpdate = resolve; }));
    app.run(); await flush();
    app.emit('window:', 'error', { target: { tagName: 'SCRIPT' } });
    expect(app.location.reload).not.toHaveBeenCalled();
    app.registration.installing = { scriptURL: app.registration.active.scriptURL };
    resolveUpdate(); await flush();
    expect(app.location.reload).not.toHaveBeenCalled();
    app.registration.active = app.registration.installing;
    app.registration.installing = null;
    app.workers.controller = app.registration.active;
    app.emit('worker:', 'controllerchange'); await flush();
    expect(app.location.reload).toHaveBeenCalledTimes(1);
    app.emit('window:', 'error', { message: 'module failed' }); await flush();
    expect(app.location.reload).toHaveBeenCalledTimes(1);
  });

  it('recovers an empty collection page, while preserving unrelated session state', async () => {
    const app = surface({ pathname: '/coleta' });
    app.storage.set('auth-fixture', 'preserved');
    app.storage.set('queue-fixture', 'pending');
    app.run(); await flush();
    app.emit('window:', 'load'); app.timers.forEach(callback => callback()); await flush();
    expect(app.location.reload).toHaveBeenCalledTimes(1);
    expect(app.storage.get('auth-fixture')).toBe('preserved');
    expect(app.storage.get('queue-fixture')).toBe('pending');
  });

  it('never reloads after React has mounted and clears only its recovery guard', async () => {
    const app = surface();
    app.storage.set('leoflow:boot-recovery://consulta-pedidos', 'attempted');
    app.storage.set('auth-fixture', 'preserved');
    app.run(); await flush(); app.mount();
    app.emit('window:', 'error', { message: 'later feature error' });
    app.emit('worker:', 'controllerchange');
    app.emit('window:', 'load'); app.timers.forEach(callback => callback()); await flush();
    expect(app.location.reload).not.toHaveBeenCalled();
    expect(app.storage.size).toBe(1);
    expect(app.storage.get('auth-fixture')).toBe('preserved');
  });

  it('leaves an available update waiting during a healthy first startup', async () => {
    const app = surface();
    const waiting = { scriptURL: app.registration.active.scriptURL, postMessage: vi.fn() };
    app.registration.waiting = waiting;
    app.run(); await flush(); app.mount();
    app.emit('worker:', 'controllerchange'); await flush();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(app.location.reload).not.toHaveBeenCalled();
  });

  it('does not force an update that finishes after the failed startup has mounted', async () => {
    const app = surface();
    let resolveUpdate;
    app.registration.update.mockImplementation(() => new Promise(resolve => { resolveUpdate = resolve; }));
    app.run(); await flush();
    app.emit('window:', 'error', { message: 'entry was delayed' });
    app.mount();
    const waiting = { scriptURL: app.registration.active.scriptURL, postMessage: vi.fn() };
    app.registration.waiting = waiting;
    resolveUpdate(); await flush();
    app.emit('worker:', 'controllerchange'); await flush();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(app.location.reload).not.toHaveBeenCalled();
  });

  it('requests takeover only for an empty failed startup and reloads once the replacement controls it', async () => {
    const app = surface();
    const waiting = { scriptURL: app.registration.active.scriptURL, postMessage: vi.fn() };
    app.registration.waiting = waiting;
    app.run(); await flush();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    app.emit('window:', 'error', { target: { tagName: 'SCRIPT' } }); await flush();
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING', reason: 'empty-app-startup' });
    expect(app.location.reload).not.toHaveBeenCalled();
    app.registration.active = waiting;
    app.registration.waiting = null;
    app.workers.controller = waiting;
    app.emit('worker:', 'controllerchange'); await flush();
    expect(app.location.reload).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('handles installation finishing after update() resolves (mounted before install: %s)', async mountBeforeInstall => {
    const app = surface();
    const installation = new Map();
    const installing = { scriptURL: app.registration.active.scriptURL, state: 'installing', postMessage: vi.fn(), addEventListener: (event, callback) => installation.set(event, callback) };
    app.registration.update.mockImplementation(async () => { app.registration.installing = installing; });
    app.run(); await flush();
    app.emit('window:', 'error', { target: { tagName: 'SCRIPT' } }); await flush();
    expect(installing.postMessage).not.toHaveBeenCalled();
    if (mountBeforeInstall) app.mount();
    app.registration.installing = null;
    app.registration.waiting = installing;
    installing.state = 'installed';
    installation.get('statechange')(); await flush();
    expect(installing.postMessage).toHaveBeenCalledTimes(mountBeforeInstall ? 0 : 1);
    expect(app.location.reload).not.toHaveBeenCalled();
  });

  it.each([{ online: false }, { mode: 'development' }])('does not attempt recovery when disabled: %o', async options => {
    const app = surface(options); app.run(); await flush();
    app.emit('window:', 'error', { message: 'entry failed' }); await flush();
    expect(app.workers.register).not.toHaveBeenCalled();
    expect(app.location.reload).not.toHaveBeenCalled();
  });

  it('keeps a persisted one-shot guard and does not loop on a persistently broken release', async () => {
    const app = surface();
    app.storage.set('leoflow:boot-recovery://consulta-pedidos', 'attempted');
    app.run(); await flush(); app.emit('window:', 'error', { message: 'entry failed' }); await flush();
    expect(app.location.reload).not.toHaveBeenCalled();
  });

  it('registers within a build base and updates the existing legacy scope too', async () => {
    const app = surface({ base: '/ac-prod/', pathname: '/ac-prod/coleta' });
    const rootRegistration = { scope: 'https://example.test/', active: { scriptURL: 'https://example.test/sw.js' }, update: vi.fn(async () => {}) };
    app.workers.getRegistrations.mockResolvedValue([app.registration, rootRegistration]);
    app.run(); await flush();
    expect(app.workers.register).toHaveBeenCalledWith('https://example.test/ac-prod/sw.js', { scope: 'https://example.test/ac-prod/', updateViaCache: 'none' });
    expect(rootRegistration.update).toHaveBeenCalledTimes(1);
  });

  it('recovers an empty legacy URL when the root bootstrap also finds a more specific legacy controller', async () => {
    const app = surface({ pathname: '/ac-prod/consulta-pedidos' });
    const legacy = { scope: 'https://example.test/ac-prod/', active: { scriptURL: 'https://example.test/ac-prod/sw.js' }, update: vi.fn(async () => {}) };
    app.workers.controller = legacy.active;
    app.workers.getRegistrations.mockResolvedValue([app.registration, legacy]);
    app.run(); await flush();
    app.emit('window:', 'error', { target: { tagName: 'SCRIPT' } }); await flush();
    expect(legacy.update).toHaveBeenCalled();
    expect(app.location.reload).toHaveBeenCalledTimes(1);
  });
});

describe('mounted application update policy', () => {
  it.each(['/coleta', '/coleta-rastreabilidade', '/coleta-codigo-rfid', '/entrada', '/baixa-manual', '/entrada-manual', '/reposicao/posto', '/marcenaria', '/embalagem', '/expedicao', '/ac-prod/coleta', '/consulta-pedidos', '/pcp', '/reposicao', '/operadores', '/configuracoes', '/relatorios', '/', '/ac-prod/consulta-pedidos'])('keeps page state and lazy chunks on %s through updates', async pathname => {
    const app = surface({ pathname, mounted: true });
    const waiting = { scriptURL: app.registration.active.scriptURL, postMessage: vi.fn() };
    app.registration.waiting = waiting;
    app.start(); await flush();
    app.emit('worker:', 'controllerchange');
    app.emit('window:', 'focus'); await flush();
    expect(app.registration.update).toHaveBeenCalledTimes(2);
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(app.location.reload).not.toHaveBeenCalled();
  });

  it('removes update listeners on cleanup without reloading a mounted page', async () => {
    const app = surface({ mounted: true }); app.start(); await flush();
    app.emit('worker:', 'controllerchange'); app.emit('worker:', 'controllerchange');
    expect(app.location.reload).not.toHaveBeenCalled();
    app.context.window.stop();
    app.emit('worker:', 'controllerchange'); app.emit('window:', 'focus');
    app.emit('window:', 'online'); app.emit('document:', 'visibilitychange'); await flush();
    expect(app.location.reload).not.toHaveBeenCalled();
    expect(app.registration.update).toHaveBeenCalledTimes(1);
    expect(app.context.window.clearInterval).toHaveBeenCalledWith(1);
  });

  it('does not force activation when the mounted updater finishes its in-flight check', async () => {
    const app = surface({ mounted: true });
    let resolveUpdate;
    app.registration.update.mockImplementation(() => new Promise(resolve => { resolveUpdate = resolve; }));
    app.start(); await flush();
    const waiting = { scriptURL: app.registration.active.scriptURL, postMessage: vi.fn() };
    app.registration.waiting = waiting;
    resolveUpdate(); await flush();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(app.location.reload).not.toHaveBeenCalled();
  });
});
