// Compatibility for cached HTML from previous releases under /ac-prod/.
const scriptUrl = document.currentScript?.src;
if (scriptUrl && 'serviceWorker' in navigator) {
  const scope = new URL('.', scriptUrl);
  const register = () => navigator.serviceWorker.register(new URL('sw.js', scope).href, {
    scope: scope.href,
    updateViaCache: 'none',
  }).catch(error => console.warn('[Leo Flow] Não foi possível registrar a atualização.', error));
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
