import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { assertReleaseGates, releaseIdentity, assertProductionConsultationApi } from './assert-leoflow-release-gates.mjs';
import { assertTestValidation } from './assert-validado-no-teste.mjs';

// Configure this exact command in BOTH production deploy paths. No token is
// written to dist, logs or evidence. An unavailable/failed Actions gate blocks.
try {
  if (process.argv.length !== 2) throw new Error('This production deploy command accepts no extra flags.');
  const sha = releaseIdentity();
  const info = JSON.parse(await readFile(new URL('../dist/build-info.json', import.meta.url), 'utf8'));
  if (info.commit_sha !== sha) throw new Error('Built frontend does not match the release commit.');
  if (info.environment !== 'production') throw new Error('Only a production build may be published to leoflow.net.');
  assertProductionConsultationApi(info, process.env);
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  console.log(JSON.stringify({ test_validation: 'approved', ...await assertTestValidation({ sha, token }) }));
  await assertReleaseGates({ sha, token,
    waitMs: Number(process.env.LEOFLOW_RELEASE_GATE_WAIT_MS || 0),
    onPending: pending => console.log(JSON.stringify({ release_gate: 'waiting', pending })),
  });
  const result = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'deploy'], { stdio: 'inherit', env: process.env });
  if (result.error || result.status !== 0) throw new Error('Cloudflare deployment did not complete successfully.');
} catch (error) { console.error(error.message); process.exitCode = 1; }
