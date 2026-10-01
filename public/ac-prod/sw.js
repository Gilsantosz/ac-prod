// Upgrade bridge for installations created when the app lived under /ac-prod/.
// It only changes navigation; auth storage and the durable collection queue stay intact.
self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate') return;
  const url = new URL(event.request.url);
  const legacyScope = new URL(self.registration.scope);
  if (url.origin !== legacyScope.origin || !url.pathname.startsWith(legacyScope.pathname)) return;
  url.pathname = '/' + url.pathname.slice(legacyScope.pathname.length);
  event.respondWith(Response.redirect(url.href, 302));
});
