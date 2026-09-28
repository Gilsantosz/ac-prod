// Real provider check: a public technical question only; no application credentials.
import assert from 'node:assert/strict';
import { searchPublicWeb } from '../../worker/copilot-web.mjs';
const sources = await searchPublicWeb('ASQ Pareto chart quality tool official documentation');
assert.ok(sources.some((source) => new URL(source.url).hostname === 'asq.org'));
assert.ok(sources.every((source) => source.excerpts && source.url.startsWith('https://')));
console.log('PUBLIC_SEARCH_OK', JSON.stringify({ count: sources.length, sources: sources.map(({ title, url }) => ({ title, url })) }));
