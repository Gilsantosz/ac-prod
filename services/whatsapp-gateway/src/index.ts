import { authorized } from './policy';
import { handleReports } from './reports';
import { handleScheduledReports } from './scheduled-reports';
export { WhatsAppSession } from './session';

const headers = { 'Cache-Control': 'no-store, max-age=0', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const result = (body: any, status = 200) => body?.httpStatus ? json({ error: body.error }, body.httpStatus) : json(body, status);
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const routes = new Map([['/status', 'GET'], ['/connect', 'POST'], ['/pause', 'POST'], ['/restart', 'POST'], ['/test-self', 'POST'], ['/test-reconnect', 'POST']]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/internal/scheduled-report') return handleScheduledReports(request, env);
    if (url.pathname.startsWith('/reports/')) return handleReports(request, env);
    if (!routes.has(url.pathname)) return json({ error: 'NOT_FOUND' }, 404);
    if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 32) return json({ error: 'NOT_CONFIGURED' }, 503);
    if (!await authorized(request, env.ADMIN_TOKEN)) return json({ error: 'UNAUTHORIZED' }, 401);
    if (request.method !== routes.get(url.pathname)) return json({ error: 'METHOD_NOT_ALLOWED' }, 405);
    if (url.search) return json({ error: 'QUERY_NOT_ALLOWED' }, 400);
    try {
      const session = env.WHATSAPP.getByName('leoflow-self-test-v1');
      if (url.pathname === '/status') return result(await session.status());
      if (url.pathname === '/connect') return result(await session.startPairing());
      if (url.pathname === '/pause') return result(await session.pause());
      if (url.pathname === '/restart') return result(await session.restartSession());
      return result(await session.testSelf(request.headers.get('Idempotency-Key') ?? '', url.pathname === '/test-reconnect' ? 'reconnect' : 'initial'), 202);
    } catch (error) {
      console.error(JSON.stringify({ event: 'whatsapp_request_failed' }));
      return json({ error: 'GATEWAY_UNAVAILABLE' }, 503);
    }
  },
} satisfies ExportedHandler<Env>;
