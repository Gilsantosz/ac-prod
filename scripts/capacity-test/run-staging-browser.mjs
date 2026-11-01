import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { readPrivateJson, assertLoadTarget, assertPublicKey } from '../../tests/load/leoflow-load-core.mjs';
import { getConsultationReadApi } from '../../src/lib/consultationReadApi.mjs';

const args = Object.fromEntries(process.argv.slice(2).map(value => {
  const at = value.indexOf('=');
  if (at < 3) throw new Error('Use explicit --name=value arguments.');
  return [value.slice(2, at), value.slice(at + 1)];
}));
const projectRef = 'smnsihksrhzbkhcbdjfu';
const consultationApi = args['consultation-api'] || 'paged-v2';
getConsultationReadApi(consultationApi);
assertLoadTarget({ classification: 'staging', projectRef, supabaseUrl: `https://${projectRef}.supabase.co` }, args.confirm);
for (const name of ['key-file', 'accounts', 'app-manifest', 'batch-a', 'batch-b', 'output', 'run-id']) if (!args[name]) throw new Error(`Missing --${name}.`);
const { publishable_key: key, project_ref: keyRef } = await readPrivateJson(args['key-file']);
if (keyRef !== projectRef) throw new Error('Staging key belongs to another project.');
assertPublicKey(key);
const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const dirty = Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim());
const sourceFiles = [...new Set(execFileSync('git', ['ls-files', '-co', '--exclude-standard', '--', 'src', 'index.html',
  'vite.config.js', 'package.json', 'package-lock.json', 'postcss.config.js', 'tailwind.config.js'], { encoding: 'utf8' }).trim().split('\n'))].sort();
const fingerprint = createHash('sha256');
for (const path of sourceFiles) fingerprint.update(path).update('\0').update(await readFile(path)).update('\0');
const sourceFingerprint = fingerprint.digest('hex');
const buildDir = resolve(args['build-dir'] || `/private/tmp/leoflow-stage-browser-${sourceSha.slice(0, 12)}`);
if (!/^\/private\/tmp\/leoflow-stage-browser-[a-z0-9-]+$/.test(buildDir)) throw new Error('Use an isolated /private/tmp/leoflow-stage-browser-* build directory.');
await mkdir(buildDir, { recursive: true, mode: 0o700 });
if ((await lstat(buildDir)).isSymbolicLink()) throw new Error('A staging build directory cannot be a symlink.');
const buildContract = { project_ref: projectRef, source_sha: sourceSha, source_fingerprint: sourceFingerprint,
  public_key_sha256: createHash('sha256').update(key).digest('hex'), paging: true, durable: true, consultation_api: consultationApi };
const env = { ...process.env, VITE_CONSULTATION_PAGING_V2: 'true', VITE_DURABLE_FILE_JOBS_V1: 'true',
  VITE_CONSULTATION_CACHE_V3: String(consultationApi === 'cached-v3'),
  VITE_APP_BASE: '/ac-prod/', VITE_APP_COMMIT_SHA: sourceSha, CF_BUILD_COMMIT: sourceSha,
  VITE_SUPABASE_URL: `https://${projectRef}.supabase.co`, VITE_SUPABASE_ANON_KEY: key,
  LEOFLOW_STAGE_BROWSER_CONFIRM: args.confirm, LEOFLOW_STAGE_ACCOUNTS_FILE: resolve(args.accounts),
  LEOFLOW_STAGE_APP_MANIFEST: resolve(args['app-manifest']), LEOFLOW_STAGE_BATCH_A: args['batch-a'], LEOFLOW_STAGE_BATCH_B: args['batch-b'],
  LEOFLOW_STAGE_BROWSER_OUTPUT: resolve(args.output), LEOFLOW_STAGE_BROWSER_RUN_ID: args['run-id'],
  LEOFLOW_STAGE_BROWSER_SOURCE_SHA: sourceSha, LEOFLOW_STAGE_BROWSER_TREE_DIRTY: String(dirty),
  LEOFLOW_STAGE_CONSULTATION_API: consultationApi,
  LEOFLOW_STAGE_BROWSER_DIST: buildDir, LEOFLOW_STAGE_BROWSER_SOURCE_FINGERPRINT: sourceFingerprint,
  LEOFLOW_STAGE_BROWSER_LOAD_REPORT: args['load-report'] || '', LEOFLOW_STAGE_BROWSER_DURATION_MS: args['duration-ms'] || '60000',
  LEOFLOW_STAGE_PROGRESS_ENABLED: String(args['with-progress'] === 'true'),
  LEOFLOW_STAGE_PROGRESS_MANIFEST: args['progress-manifest'] ? resolve(args['progress-manifest']) : '',
  LEOFLOW_STAGE_PROGRESS_DURATION_MS: args['progress-duration-ms'] || args['duration-ms'] || '60000',
  LEOFLOW_STAGE_PROGRESS_WIDTH: args['progress-width'] || '1280',
  PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: args.chrome || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' };
// Keys/passwords are never command arguments, logs, traces or repository files.
const run = arguments_ => new Promise((done, failed) => {
  const child = spawn('npm', arguments_, { stdio: 'inherit', env });
  child.once('error', () => failed(new Error('Could not start the staging browser command.')));
  child.once('exit', code => code === 0 ? done() : failed(new Error('The staging browser command failed.')));
});
const contractPath = resolve(buildDir, 'staging-browser-build.json');
if (args['reuse-build'] === 'true') {
  const existing = JSON.parse(await readFile(contractPath, 'utf8'));
  if (JSON.stringify(existing) !== JSON.stringify(buildContract)) throw new Error('The staging build does not match the current source, flags or public key.');
} else {
  await run(['run', 'build', '--', '--manifest', '--outDir', buildDir, '--emptyOutDir']);
  await writeFile(contractPath, `${JSON.stringify(buildContract, null, 2)}\n`);
}
const info = JSON.parse(await readFile(resolve(buildDir, 'build-info.json'), 'utf8'));
if (info.commit_sha !== sourceSha) throw new Error('The built frontend has a different source commit.');
if (args['build-only'] === 'true') console.log(JSON.stringify({ staging_browser_build: 'ready', ...buildContract, build_dir: buildDir }));
else {
  if (args['with-progress'] === 'true' && !args['progress-manifest']) throw new Error('--with-progress=true requires --progress-manifest.');
  await run(['exec', 'playwright', 'test', '--', 'tests/e2e/consultation-staging-capacity.spec.js',
    ...(args['with-progress'] === 'true' ? ['tests/e2e/pcp-progress-staging.spec.js', '--workers=2'] : [])]);
}
