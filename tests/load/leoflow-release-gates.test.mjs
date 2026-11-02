import test from 'node:test';
import assert from 'node:assert/strict';
import { assertReleaseGates, evaluateReleaseRuns, releaseIdentity, assertProductionConsultationApi, RELEASE_WORKFLOW, REQUIRED_RELEASE_JOBS, REQUIRED_WORKFLOWS } from '../../scripts/assert-leoflow-release-gates.mjs';

const sha = 'a'.repeat(40);
const runs = () => REQUIRED_WORKFLOWS.map((path, i) => ({ id: 100 + i, path, head_sha: sha, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success', run_attempt: 1 }));
const jobs = () => new Map([[100, REQUIRED_RELEASE_JOBS.map((name, i) => ({ id: 200 + i, name, status: 'completed', conclusion: 'success' }))]]);

test('the unpromoted cached API cannot be enabled in a production artifact or deploy environment', () => {
  assert.doesNotThrow(() => assertProductionConsultationApi({ features: { consultation_cache_v3: false } }));
  assert.doesNotThrow(() => assertProductionConsultationApi({}));
  assert.throws(() => assertProductionConsultationApi({ features: { consultation_cache_v3: true } }), /database release contract/);
  assert.throws(() => assertProductionConsultationApi({ features: { consultation_cache_v3: 'false' } }), /database release contract/);
  assert.throws(() => assertProductionConsultationApi({ features: { consultation_cache_v3: false } }, { VITE_CONSULTATION_CACHE_V3: 'true' }), /database release contract/);
});

function authenticatedTestOrigin(url, password) {
  const origin = new URL(url);
  origin.username = 'x-access-token';
  origin.password = password;
  return origin.href;
}

test('accepts exact SHA gates and does not depend on the in-progress build itself', () => {
  const values = runs(); values[0].status = 'in_progress'; values[0].conclusion = null;
  assert.equal(evaluateReleaseRuns(values, jobs(), sha).ready, true);
});
test('billing failure, skipped contract and missing DB gates block publication', () => {
  for (const conclusion of ['failure', 'skipped', 'cancelled', 'timed_out']) {
    const values = jobs(); values.get(100)[0].conclusion = conclusion;
    assert.equal(evaluateReleaseRuns(runs(), values, sha).ready, false);
  }
  const values = jobs(); values.get(100).pop();
  assert.match(evaluateReleaseRuns(runs(), values, sha).pending.join(), /Supabase/);
});
test('a rerun failure cannot be approved using an older successful run', () => {
  const values = runs(); values.push({ ...values[1], id: 999, conclusion: 'failure' });
  assert.equal(evaluateReleaseRuns(values, jobs(), sha).ready, false);
});
test('PR, foreign SHA, wrong branch and workflow_run results do not approve release', () => {
  for (const patch of [{event:'pull_request'}, {head_sha:'b'.repeat(40)}, {head_branch:'other'}, {event:'workflow_run'}]) {
    const values = runs().map(value => ({ ...value, ...patch }));
    assert.equal(evaluateReleaseRuns(values, jobs(), sha).ready, false);
  }
});
test('any additional direct-push workflow failure blocks; post-deploy workflow_run does not deadlock', () => {
  const values = runs(); values.push({ ...values[0], id:999, path:'.github/workflows/extra.yml', conclusion:'failure' });
  assert.equal(evaluateReleaseRuns(values, jobs(), sha).ready, false);
  values.at(-1).event = 'workflow_run';
  assert.equal(evaluateReleaseRuns(values, jobs(), sha).ready, true);
});
test('identity rejects mismatched origin, checkout and branch', () => {
  const git = args => args[0] === 'rev-parse' ? sha : args[0] === 'status' ? '' : 'https://github.com/Gilsantosz/ac-prod.git';
  assert.equal(releaseIdentity({ WORKERS_CI_COMMIT_SHA:sha, WORKERS_CI_BRANCH:'main' }, git), sha);
  assert.throws(() => releaseIdentity({WORKERS_CI_COMMIT_SHA:sha, WORKERS_CI_BRANCH:'other'},git), /Only main/);
  assert.throws(() => releaseIdentity({GITHUB_SHA:sha},args=>args[0]==='status'?'':sha), /origin/);
  assert.throws(() => releaseIdentity({GITHUB_SHA:sha},args=>args[0]==='status'?' M src/app.js':git(args)), /changes/);
});
test('identity accepts equivalent GitHub HTTPS and SCP origins without depending on credentials', () => {
  const origins = [
    'https://github.com/Gilsantosz/ac-prod',
    'https://github.com/Gilsantosz/ac-prod.git/',
    'HTTPS://GITHUB.COM/gilsantosz/AC-PROD/',
    'https://github.com:443/Gilsantosz/ac-prod.git',
    'https://synthetic-token@github.com/Gilsantosz/ac-prod.git',
    authenticatedTestOrigin('https://github.com/Gilsantosz/ac-prod.git', 'synthetic-token'),
    'https://user:synthetic%40token@GITHUB.COM:443/gilsantosz/ac-prod/',
    'git@github.com:Gilsantosz/ac-prod.git',
    'git@GITHUB.COM:gilsantosz/AC-PROD/',
  ];
  for (const remote of origins) {
    const git = args => args[0] === 'rev-parse' ? sha : args[0] === 'status' ? '' : remote;
    assert.equal(releaseIdentity({ WORKERS_CI_COMMIT_SHA: sha, WORKERS_CI_BRANCH: 'main' }, git), sha);
  }
});
test('identity rejects foreign or ambiguous origins before URL normalization and keeps errors secret-free', () => {
  const origins = [
    'http://github.com/Gilsantosz/ac-prod.git',
    'ssh://git@github.com/Gilsantosz/ac-prod.git',
    'https://github.com:444/Gilsantosz/ac-prod.git',
    'https://github.com.evil.invalid/Gilsantosz/ac-prod.git',
    'https://github.com@evil.invalid/Gilsantosz/ac-prod.git',
    'https://synthetic-secret@github.com.evil.invalid/Gilsantosz/ac-prod.git',
    'https://%67ithub.com/Gilsantosz/ac-prod.git',
    'https://github.com./Gilsantosz/ac-prod.git',
    'https://github.com/Gilsantosz/other.git',
    'https://github.com/other/ac-prod.git',
    'https://github.com/Gilsantosz/ac-prod.git/extra',
    'https://github.com/Gilsantosz/ac-prod.git//',
    'https://github.com/other/../Gilsantosz/ac-prod.git',
    'https://github.com/Gilsantosz/./ac-prod.git',
    'https://github.com/Gilsantosz/%61c-prod.git',
    'https://github.com/Gilsantosz%2fac-prod.git',
    'https://github.com/Gilsantosz/ac-prod.git?token=synthetic-secret',
    'https://github.com/Gilsantosz/ac-prod.git#synthetic-secret',
    'https://github.com/Gilsantosz/ac-prod.git?',
    'https://github.com/Gilsantosz/ac-prod.git#',
    'https://github.com\\Gilsantosz/ac-prod.git',
    'https://github.com/\nGilsantosz/ac-prod.git',
    'https://github.com/Gilsantosz/ac-prod.git\u007f',
    'git@github.com:other/ac-prod.git',
    'git@github.com:Gilsantosz/./ac-prod.git',
    'git@github.com:Gilsantosz/ac-prod.git?synthetic-secret',
    'Git@github.com:Gilsantosz/ac-prod.git',
    '/tmp/Gilsantosz/ac-prod.git',
    null,
  ];
  for (const remote of origins) {
    const git = args => args[0] === 'rev-parse' ? sha : args[0] === 'status' ? '' : remote;
    assert.throws(() => releaseIdentity({ GITHUB_SHA: sha }, git), error => error.message === 'Checkout has an unexpected origin.');
  }
});
test('an authenticated origin does not relax SHA, branch, repository or clean checkout requirements', () => {
  const remote = authenticatedTestOrigin('https://github.com/gilsantosz/ac-prod.git/', 'synthetic-secret');
  const git = args => args[0] === 'rev-parse' ? sha : args[0] === 'status' ? '' : remote;
  assert.throws(() => releaseIdentity({ GITHUB_SHA: 'b'.repeat(40) }, git), /Checkout does not match/);
  assert.throws(() => releaseIdentity({ GITHUB_SHA: sha, GITHUB_REPOSITORY: 'other/ac-prod' }, git), /Unexpected GitHub repository/);
  assert.throws(() => releaseIdentity({ GITHUB_SHA: sha, GITHUB_REF: 'refs/heads/other' }, git), /Only main/);
  assert.throws(() => releaseIdentity({ WORKERS_CI_COMMIT_SHA: sha, WORKERS_CI_BRANCH: 'other' }, git), /Only main/);
  assert.throws(() => releaseIdentity({ GITHUB_SHA: sha }, args => args[0] === 'status' ? ' M src/app.js' : git(args)), /changes/);
});
test('REST gate rejects stale main and does not disclose token/body on HTTP errors', async () => {
  const token = 'sensitive-not-for-logs';
  await assert.rejects(assertReleaseGates({sha,token,fetcher:async()=>({ok:true,json:async()=>({commit:{sha:'b'.repeat(40)}})})}), /no longer/);
  await assert.rejects(assertReleaseGates({sha,token,fetcher:async()=>({ok:false,status:403})}), error => error.message.includes('403') && !error.message.includes(token));
});
test('REST gate reads latest jobs and exact SHA, with missing credential fail-closed', async () => {
  const calls=[];
  const fetcher=async(url,options)=>{calls.push(url);assert.equal(options.redirect,'error');return {ok:true,json:async()=>url.includes('/branches/')?{commit:{sha}}:url.includes('/jobs?')?{jobs:jobs().get(100)}:{workflow_runs:runs()}};};
  assert.equal((await assertReleaseGates({sha,token:'test-only',fetcher})).commit_sha,sha);
  assert.ok(calls.some(url=>url.includes('head_sha='+sha)));
  assert.ok(calls.some(url=>url.includes('/100/jobs?filter=latest')));
  await assert.rejects(assertReleaseGates({sha,fetcher}), /credential/);
});

