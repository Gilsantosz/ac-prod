import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { mkdir, copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

// Vitest uses Node compatibility for its runner. This separate Workerd probe
// verifies the real no-Node production runtime, WASM and persisted identity.
const dir = await mkdtemp(resolve(tmpdir(), 'leoflow-wa-runtime-'));
try {
  await mkdir(resolve(dir, 'build'));
  await build({ entryPoints: ['test/runtime-probe.ts'], outfile: resolve(dir, 'build/probe.mjs'), bundle: true, format: 'esm', platform: 'browser', target: 'es2022', external: ['cloudflare:workers'], sourcemap: false,
    plugins: [{ name: 'static-wasm', setup(build) { build.onResolve({ filter: /\.wasm$/ }, () => ({ path: './bridge.wasm', external: true })); } }],
  });
  await copyFile('src/bridge.wasm', resolve(dir, 'build/bridge.wasm'));
  const options = convertV4MiniflareOptions({
    name: 'leoflow-runtime-probe',
    modulesRoot: resolve(dir, 'build'),
    modules: [
      { type: 'ESModule', path: resolve(dir, 'build/probe.mjs') },
      { type: 'CompiledWasm', path: resolve(dir, 'build/bridge.wasm') },
    ],
    compatibilityDate: '2026-11-16', compatibilityFlags: ['no_nodejs_compat', 'no_nodejs_compat_v2'],
    durableObjects: { PROBE: { className: 'RuntimeProbe', useSQLite: true } },
  });
  // Miniflare 5 no longer maps v4 durableObjectsPersist. Explicitly reuse the
  // persistence root for both runtime instances, including isolated storage.
  options.resourcePersistencePath = resolve(dir, 'persist');
  options.isolatedResourcePersistencePath = resolve(dir, 'isolated');
  let before;
  const first = new Miniflare(options);
  try {
    const response = await first.dispatchFetch('http://local/');
    assert.equal(response.status, 200);
    before = await response.json();
    assert.equal(before.publicKey.length, 32);
    assert.equal(before.registered, true);
  } finally { await first.dispose(); }
  const restarted = new Miniflare(options);
  try {
    const after = await (await restarted.dispatchFetch('http://local/')).json();
    assert.deepEqual(after, before);
  } finally { await restarted.dispose(); }
  console.log('Runtime smoke passed: real WASM + seeded native identity survived a full Workerd restart; no real WhatsApp pairing was simulated as production evidence.');
} finally { await rm(dir, { recursive: true, force: true }); }
