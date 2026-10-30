import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { readPrivateJson, assertLoadTarget, assertPublicKey } from '../../tests/load/leoflow-load-core.mjs';

const args = Object.fromEntries(process.argv.slice(2).map(value => {
  const at = value.indexOf('=');
  if (at < 3) throw new Error('Use explicit --name=value arguments.');
  return [value.slice(2, at), value.slice(at + 1)];
}));
const projectRef = 'smnsihksrhzbkhcbdjfu';
assertLoadTarget({ classification: 'staging', projectRef, supabaseUrl: `https://${projectRef}.supabase.co` }, args.confirm);
for (const name of ['key-file', 'accounts', 'app-manifest', 'batch-a', 'batch-b', 'output', 'run-id']) if (!args[name]) throw new Error(`Missing --${name}.`);
const { publishable_key: key, project_ref: keyRef } = await readPrivateJson(args['key-file']);
if (keyRef !== projectRef) throw new Error('Staging key belongs to another project.');
assertPublicKey(key);
const env = { ...process.env, VITE_CONSULTATION_PAGING_V2: 'true', VITE_DURABLE_FILE_JOBS_V1: 'true',
  VITE_SUPABASE_URL: `https://${projectRef}.supabase.co`, VITE_SUPABASE_ANON_KEY: key,
  LEOFLOW_STAGE_BROWSER_CONFIRM: args.confirm, LEOFLOW_STAGE_ACCOUNTS_FILE: resolve(args.accounts),
  LEOFLOW_STAGE_APP_MANIFEST: resolve(args['app-manifest']), LEOFLOW_STAGE_BATCH_A: args['batch-a'], LEOFLOW_STAGE_BATCH_B: args['batch-b'],
  LEOFLOW_STAGE_BROWSER_OUTPUT: resolve(args.output), LEOFLOW_STAGE_BROWSER_RUN_ID: args['run-id'],
  LEOFLOW_STAGE_BROWSER_LOAD_REPORT: args['load-report'] || '', LEOFLOW_STAGE_BROWSER_DURATION_MS: args['duration-ms'] || '60000',
  PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: args.chrome || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' };
// Keys/passwords are never command arguments, logs, traces or repository files.
const child = spawn('npm', ['exec', 'playwright', 'test', '--', 'tests/e2e/consultation-staging-capacity.spec.js'], { stdio: 'inherit', env });
child.on('error', () => { console.error('Could not start the staging browser runner.'); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
