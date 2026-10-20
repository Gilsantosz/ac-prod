// Independent startup recovery. This classic script runs before the entry
// module, so a failed import graph cannot prevent service-worker updates.
(() => {
  const scriptUrl = document.currentScript?.src;
  if (!scriptUrl || document.currentScript?.dataset.leoflowMode === 'development'
      || !('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)
      || window.__leoflowBootRecovery) return;
  window.__leoflowBootRecovery = true;
  const workers = navigator.serviceWorker;
  const scope = new URL('.', scriptUrl);
  const recoveryKey = 'leoflow:boot-recovery:' + scope.pathname + location.pathname;
  let failed = false;
  let checking = false;
  let updateReady = false;
  let registration;
  let mounted = false;
  const watchedRegistrations = new WeakSet();
  const watchedInstallations = new WeakSet();
  const isAppRegistration = candidate => {
    const worker = candidate.active || candidate.waiting || candidate.installing;
    if (!worker) return false;
    const url = new URL(worker.scriptURL);
    return url.origin === scope.origin
      && [new URL('sw.js', scope).pathname, '/sw.js', '/ac-prod/sw.js'].includes(url.pathname);
  };
  const hasApp = () => mounted || Boolean(document.getElementById('root')?.hasChildNodes());
  const rememberHealthyStart = () => {
    if (!hasApp()) return;
    mounted = true;
    try { sessionStorage.removeItem(recoveryKey); } catch { /* Storage may be unavailable. */ }
    observer.disconnect();
  };
  const observer = new MutationObserver(rememberHealthyStart);
  observer.observe(document.documentElement, { childList: true, subtree: true });

  const requestWaitingRecovery = candidate => {
    // The update can finish after React has committed. Only a failed,
    // still-empty startup may ask the waiting worker to take over.
    if (failed && !hasApp()) candidate.waiting?.postMessage({
      type: 'SKIP_WAITING', reason: 'empty-app-startup',
    });
  };
  const watchInstallation = candidate => {
    const installing = candidate.installing;
    if (!installing || watchedInstallations.has(installing)) return;
    watchedInstallations.add(installing);
    installing.addEventListener?.('statechange', () => {
      if (installing.state === 'installed') requestWaitingRecovery(candidate);
    });
  };

  const recover = () => {
    if (!failed || checking || !updateReady || hasApp() || navigator.onLine === false || !registration?.active
        || registration.installing || registration.waiting
        || workers.controller !== registration.active) return;
    // Persist the one-shot guard across reloads. If storage is unavailable,
    // avoid an automatic reload that could otherwise loop.
    try {
      if (sessionStorage.getItem(recoveryKey)) return;
      sessionStorage.setItem(recoveryKey, 'attempted');
    } catch { return; }
    location.reload();
  };
  const check = async () => {
    if (checking || hasApp() || navigator.onLine === false) return;
    checking = true;
    updateReady = false;
    try {
      registration = await workers.register(new URL('sw.js', scope).href, {
        scope: scope.href, updateViaCache: 'none',
      });
      const registrations = await workers.getRegistrations();
      const candidates = registrations.filter(isAppRegistration);
      const results = await Promise.allSettled(candidates.map(async candidate => {
        if (!watchedRegistrations.has(candidate)) {
          watchedRegistrations.add(candidate);
          candidate.addEventListener?.('updatefound', () => watchInstallation(candidate));
        }
        await candidate.update();
        // update() can resolve before its new worker finishes installing.
        watchInstallation(candidate);
        requestWaitingRecovery(candidate);
      }));
      registration = candidates.find(candidate => candidate.active === workers.controller) || registration;
      updateReady = candidates.some((candidate, index) => candidate.scope === registration.scope
        && results[index].status === 'fulfilled');
    } catch (error) {
      console.warn('[Leo Flow] Não foi possível recuperar a inicialização.', error);
    } finally { checking = false; recover(); }
  };
  workers.addEventListener('controllerchange', () => {
    if (hasApp()) return;
    workers.getRegistrations().then(registrations => {
      const current = registrations.filter(isAppRegistration)
        .find(candidate => candidate.active === workers.controller);
      if (current) { registration = current; updateReady = true; }
      recover();
    }).catch(() => {});
  });
  window.addEventListener('error', event => {
    if (hasApp()) return;
    if (event.target?.tagName === 'SCRIPT' || typeof event.message === 'string') {
      failed = true;
      check();
      recover();
    }
  }, true);
  window.addEventListener('load', () => {
    // React's first commit can follow the module's load event.
    setTimeout(() => {
      rememberHealthyStart();
      if (!hasApp()) { failed = true; check(); recover(); }
    }, 250);
  }, { once: true });
  window.addEventListener('online', check);
  check();
})();
