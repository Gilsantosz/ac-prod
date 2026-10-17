// Register after startup cache migration, then update every app-owned scope.
// The old /ac-prod/ scope must not prevent the canonical / worker from updating.
export function deferPwaReloadForOperationalRoute(pathname, baseUrl = '/') {
  let path = String(pathname || '/').replace(/\/+$/, '') || '/';
  const base = String(baseUrl).replace(/\/+$/, '');
  if (base && base !== '/' && path.startsWith(base + '/')) path = path.slice(base.length);
  if (path === '/ac-prod') path = '/';
  else if (path.startsWith('/ac-prod/')) path = path.slice('/ac-prod'.length);
  return ['/coleta', '/coleta-rastreabilidade', '/coleta-codigo-rfid', '/entrada',
    '/baixa-manual', '/entrada-manual', '/reposicao/posto', '/marcenaria',
    '/embalagem', '/expedicao'].some(route => path === route || path.startsWith(route + '/'));
}

export function startPwaUpdates({ baseUrl = '/', afterPreflight = Promise.resolve(), development = false } = {}) {
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(window.location.protocol)) return () => {};
  const workers = navigator.serviceWorker;
  if (development) {
    workers.getRegistrations().then(registrations => Promise.all(registrations.map(registration => registration.unregister()))).catch(() => {});
    return () => {};
  }

  const scope = new URL(baseUrl, window.location.href);
  const script = new URL('sw.js', scope);
  const paths = new Set([script.pathname, '/sw.js', '/ac-prod/sw.js']);
  let stopped = false;
  let started = false;
  let checking = false;
  let refreshing = false;
  let hadController = Boolean(workers.controller);

  const report = error => console.warn('[Leo Flow] Não foi possível verificar a atualização do PWA.', error);
  const isAppWorker = registration => {
    const worker = registration.active || registration.waiting || registration.installing;
    if (!worker) return false;
    const url = new URL(worker.scriptURL);
    return url.origin === scope.origin && paths.has(url.pathname);
  };
  const checkForUpdate = async () => {
    if (stopped || !started || checking || navigator.onLine === false) return;
    checking = true;
    try {
      // Do not wait on navigator.serviceWorker.ready: a removed or legacy
      // registration can keep that promise pending or point it at the old scope.
      await workers.register(script.href, { scope: scope.href, updateViaCache: 'none' });
      if (stopped) return;
      const registrations = await workers.getRegistrations();
      const results = await Promise.allSettled(registrations.filter(isAppWorker).map(async registration => {
        await registration.update();
        if (!stopped) registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
      }));
      results.filter(result => result.status === 'rejected').forEach(result => report(result.reason));
    } catch (error) {
      report(error);
    } finally {
      checking = false;
    }
  };
  const handleControllerChange = () => {
    if (stopped || refreshing) return;
    if (!hadController) { hadController = true; return; }
    // App is mounted here. Keep the operator's form and pending collection in
    // place; the new version takes effect at the next full navigation/reopening.
    if (deferPwaReloadForOperationalRoute(window.location.pathname, baseUrl)) return;
    refreshing = true;
    window.location.reload();
  };
  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') checkForUpdate();
  };
  workers.addEventListener('controllerchange', handleControllerChange);
  window.addEventListener('focus', checkForUpdate);
  window.addEventListener('online', checkForUpdate);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  const interval = window.setInterval(checkForUpdate, 5 * 60 * 1000);
  Promise.resolve(afterPreflight).then(() => {
    if (stopped) return;
    started = true;
    checkForUpdate();
  }).catch(report);

  return () => {
    stopped = true;
    workers.removeEventListener('controllerchange', handleControllerChange);
    window.removeEventListener('focus', checkForUpdate);
    window.removeEventListener('online', checkForUpdate);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.clearInterval(interval);
  };
}
