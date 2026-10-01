import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRpcReply, normalizeSearchResults, searchPublicWeb, searchWeb, sourceBoundContent, webSearchCapabilities, WEB_REVISION } from '../../worker/copilot-web.mjs';
import { handleRequest } from '../../worker/copilot.mjs';
const URL = 'https://asq.org/quality-resources/pareto';
const payload = { results: [{ url: URL, title: 'ASQ Pareto', publish_date: null, excerpts: ['A Pareto chart orders observed categories by frequency.'] }] };
const reply = { structuredContent: payload };
function mcpMock({ json = false, http = 200, result = reply, inspect = () => {} } = {}) {
  return async (url, options) => {
    assert.equal(url, 'https://search.parallel.ai/mcp');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.headers.authorization, undefined);
    assert.equal(options.headers.apikey, undefined);
    const body = JSON.parse(options.body); inspect(body, options);
    if (http !== 200) return new Response('upstream-private-error', { status: http });
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    const response = { jsonrpc: '2.0', id: body.id, result: body.method === 'initialize' ? { protocolVersion: '2025-03-26' } : result };
    return json ? Response.json(response) : new Response(`event: message\r\ndata: ${JSON.stringify(response)}\r\n\r\n`, { headers: { 'content-type': 'text/event-stream' } });
  };
}
const env = (overrides = {}) => ({ COPILOT_WEB_PROVIDER: 'parallel-free', AI: { run: async () => ({ response: 'Explicação apoiada pela fonte [1].' }) }, ...overrides });
test('CSP allows only the fixed Copilot origin, without connect wildcards', () => {
  const html = readFileSync('index.html', 'utf8');
  const connect = html.match(/connect-src\s+([^;]+)/)[1].split(/\s+/);
  assert.ok(connect.includes('https://ac-prod2.gilsantos-pereira.workers.dev'));
  assert.ok(!connect.some((value) => value.includes('*') || value === 'https:'));
  assert.ok(html.includes("object-src 'none'"));
  const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
  assert.equal(webSearchCapabilities(config.vars).webSearch, false);
  assert.equal(config.workers_dev, true, "Preserve the existing Worker address alongside the custom domain");
});
test('free provider is explicitly enabled without a secret, not unconditionally advertised', () => {
  assert.equal(webSearchCapabilities({}).webSearch, false);
  assert.equal(webSearchCapabilities(env()).webSearch, true);
  assert.equal(webSearchCapabilities(env()).webSearchProvider, 'parallel-free');
  assert.equal(webSearchCapabilities(env({ COPILOT_WEB_PROVIDER: 'off', OPENAI_API_KEY: 'test-placeholder' })).webSearch, false);
  assert.equal(webSearchCapabilities(env({ OPENAI_API_KEY: 'test-placeholder' })).webSearchProvider, 'openai');
});
test('RPC parser accepts SSE CRLF, skips notifications, and matches response ID', () => {
  const text = 'data: {"jsonrpc":"2.0","method":"notification"}\r\n\r\ndata: {"jsonrpc":"2.0","id":2,"result":{"ok":true}}\r\n\r\n';
  assert.equal(parseRpcReply(text, 'text/event-stream', 2).ok, true);
  assert.throws(() => parseRpcReply(text, 'text/event-stream', 999));
});
test('RPC parser accepts JSON and sanitizes corrupt/provider errors', () => {
  assert.equal(parseRpcReply('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}', 'application/json', 1).ok, true);
  assert.throws(() => parseRpcReply('private data', 'text/html', 1), (error) => error.status === 503 && !error.message.includes('private data'));
  assert.throws(() => parseRpcReply('{"jsonrpc":"2.0","id":1,"error":{"message":"rate limit private"}}', 'application/json', 1), (error) => error.status === 429 && !error.message.includes('private'));
});
test('source parser supports structuredContent and JSON text; never invents dates', () => {
  assert.equal(normalizeSearchResults(reply)[0].url, URL);
  assert.equal(normalizeSearchResults({ content: [{ type: 'text', text: JSON.stringify(payload) }] })[0].publishedAt, null);
});
test('duplicate, insecure, credentialed, malformed and empty sources are omitted', () => {
  const bad = ['http://example.org', 'javascript:alert(1)', 'https://user:password@example.org', 'https://localhost/page'];
  const results = [...payload.results, ...payload.results, ...bad.map((url) => ({ url, excerpts: ['bad'] })), { url: 'https://empty.example', excerpts: [] }];
  assert.equal(normalizeSearchResults({ structuredContent: { results } }).length, 1);
  assert.throws(() => normalizeSearchResults({ structuredContent: { results: [] } }));
});
test('source payload and result count are bounded', () => {
  const results = Array.from({ length: 20 }, (_, i) => ({ url: `https://source${i}.example`, excerpts: ['x'.repeat(10000)] }));
  const parsed = normalizeSearchResults({ structuredContent: { results } });
  assert.equal(parsed.length, 6); assert.equal(parsed[0].excerpts.length, 2400);
});
test('MCP handshake and search execute with fixed tool and no incoming credentials', async () => {
  const calls = [];
  const sources = await searchPublicWeb('ASQ Pareto chart', mcpMock({ inspect: (body) => calls.push(body) }));
  assert.deepEqual(calls.map((call) => call.method), ['initialize', 'notifications/initialized', 'tools/call']);
  assert.equal(calls[2].params.name, 'web_search'); assert.equal(sources[0].url, URL);
});
test('JSON transport also works', async () => { assert.equal((await searchPublicWeb('Pareto', mcpMock({ json: true })))[0].number, 1); });
test('quota failure is shown without retries, alternate endpoints or raw provider error', async () => {
  let calls = 0;
  await assert.rejects(searchPublicWeb('Pareto', mcpMock({ http: 429, inspect: () => calls++ })), (error) => error.status === 429 && !error.message.includes('upstream-private'));
  assert.equal(calls, 1);
});
test('oversized HTTP results are rejected', async () => {
  await assert.rejects(searchPublicWeb('Pareto', async () => new Response('x'.repeat(262145), { headers: { 'content-type': 'application/json' } })), (error) => error.status === 503);
});
test('tool-level errors never become research evidence', () => {
  assert.throws(() => normalizeSearchResults({ isError: true, content: [{ type: 'text', text: 'rate limit token-private' }] }), (error) => error.status === 429 && !error.message.includes('token-private'));
});
test('web analysis sends no history, snapshot, sector or session token to either provider', async () => {
  const sent = []; let inference;
  const answer = await searchWeb({ question: 'Pareto', history: [{ content: 'PRIVATE_HISTORY' }], sectorId: 'PRIVATE_SECTOR', snapshot: { secret: 'PRIVATE_ROWS' }, Authorization: 'PRIVATE_JWT' },
    env({ AI: { run: async (_, input) => { inference = input; return { response: 'Resumo [1].' }; } } }), mcpMock({ inspect: (body) => sent.push(body) }));
  assert.equal(answer.webUsed, true); assert.equal(answer.sources[0].url, URL);
  assert.doesNotMatch(JSON.stringify({ sent, inference }), /PRIVATE_/);
});
test('web rejects operation data mode before any external call', async () => {
  let called = false;
  await assert.rejects(searchWeb({ question: 'Pareto', includeData: true }, env(), () => { called = true; }), (error) => error.status === 400);
  assert.equal(called, false);
});
test('model failure preserves actual source results and reports missing synthesis', async () => {
  const answer = await searchWeb({ question: 'Pareto' }, env({ AI: { run: async () => { throw new Error('private error'); } } }), mcpMock());
  assert.equal(answer.synthesis, 'unavailable'); assert.equal(answer.webUsed, true); assert.equal(answer.model, null);
  assert.doesNotMatch(answer.content, /private error/); assert.equal(answer.sources[0].url, URL);
});
test('invented links and out of range citations are removed from synthesis', () => {
  const sources = normalizeSearchResults(reply);
  const text = sourceBoundContent('Válido [1]. Inválido [99]. [Outra](https://invented.example) https://invented.example', sources);
  assert.match(text, /\[1\]/); assert.doesNotMatch(text, /\[99\]|https:\/\/invented/);
});
test('authorized status denies external research while retaining auth and CORS', async () => {
  const runtime = env({ COPILOT_LIMITER: { limit: async () => ({ success: true }) }, COPILOT_IP_LIMITER: { limit: async () => ({ success: true }) } });
  let reads = 0;
  const authFetch = async (url) => { reads++; return Response.json(url.includes('/auth/v1/user') ? { id: 'test-user' } : [{ id: 'test-user', role: 'admin', active: true }]); };
  const headers = { authorization: 'Bearer test-session', apikey: 'sb_publishable_test', Origin: 'https://gilsantosz.github.io' };
  const response = await handleRequest(new Request('https://ac-prod2.gilsantos-pereira.workers.dev/api/copilot/status', { headers }), runtime, authFetch);
  assert.equal(response.status, 200); assert.equal((await response.json()).webSearch, false); assert.equal(reads, 2);
  assert.equal(response.headers.get('X-Copilot-Revision'), WEB_REVISION);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), headers.Origin);
  const unauthorized = await handleRequest(new Request('https://ac-prod2.gilsantos-pereira.workers.dev/api/copilot/status'), runtime, authFetch);
  assert.equal(unauthorized.status, 401); assert.equal(reads, 2);
});
