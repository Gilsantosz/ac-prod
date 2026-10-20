import { clientsClaim } from 'workbox-core';
import { addPlugins, cleanupOutdatedCaches, precacheAndRoute, PrecacheFallbackPlugin } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { NetworkFirst, NetworkOnly } from 'workbox-strategies';

// An update waits while an existing page uses its release's precached chunks.
// A failed empty startup has a separate, explicitly marked recovery below.
clientsClaim();

const manifest = self.__WB_MANIFEST;
const shellUrl = new URL('index.html', self.registration.scope).href;
const shell = manifest.find(entry => typeof entry !== 'string'
  && new URL(entry.url, self.registration.scope).href === shellUrl);
const navigationCache = 'leoflow-navigation-' + (shell?.revision || 'current');

// Register before precacheAndRoute: its directory-index matching would
// otherwise serve the old HTML for "/" before this network policy ran.
registerRoute(({ request, url }) => request.mode === 'navigate' && url.origin === self.location.origin,
  new NetworkFirst({
    cacheName: navigationCache,
    networkTimeoutSeconds: 3,
    plugins: [
      // NetworkFirst's soft timeout alone keeps waiting when the cache is empty.
      // A per-request deadline also makes the precached shell available within 4s.
      { requestWillFetch: async ({ request }) => new Request(request, { signal: AbortSignal.timeout(4000) }) },
      new PrecacheFallbackPlugin({ fallbackURL: shellUrl }),
    ],
  }));

// A removed hashed asset can receive the host's SPA HTML with status 200.
// Refuse that install instead of activating a cache containing HTML as JS/CSS.
const usablePrecacheResponse = (request, response) => {
  if (!response || response.status >= 400) return null;
  const pathname = new URL(request.url).pathname;
  const type = response.headers.get('content-type') || '';
  if (/\.(?:m?js)$/i.test(pathname) && !/(?:javascript|ecmascript)/i.test(type)) return null;
  if (/\.css$/i.test(pathname) && !/^text\/css(?:;|$)/i.test(type)) return null;
  return response;
};
addPlugins([{
  cacheWillUpdate: async ({ request, response }) => usablePrecacheResponse(request, response),
  // A previous worker may already have cached a SPA response under this key.
  // Treat it as a miss so installation fetches and validates the asset again.
  cachedResponseWillBeUsed: async ({ request, cachedResponse }) => usablePrecacheResponse(request, cachedResponse),
}]);
precacheAndRoute(manifest);
cleanupOutdatedCaches();
registerRoute(/^https:\/\/.*\.supabase\.co\/.*/i, new NetworkOnly());

// Only obsolete HTML navigation caches belong to this cleanup. Authentication,
// IndexedDB and the durable collection queue are never touched.
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names => Promise.all(names
    .filter(name => name.startsWith('leoflow-navigation-') && name !== navigationCache)
    .map(name => caches.delete(name)))));
});
self.addEventListener('message', event => {
  // Ignore unqualified messages from older mounted application updaters.
  if (event.data?.type !== 'SKIP_WAITING' || event.data?.reason !== 'empty-app-startup'
      || !event.source?.id) return;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
    const affected = clients.filter(client => client.url.startsWith(self.registration.scope));
    // Recovering a second tab must not replace the worker/chunks of another
    // running page. Natural activation follows when those clients are closed.
    if (affected.length === 1 && affected[0].id === event.source.id) return self.skipWaiting();
  }));
});
