import test from 'node:test';
import assert from 'node:assert/strict';
import { assertReleaseGates, evaluateReleaseRuns, releaseIdentity, RELEASE_WORKFLOW, REQUIRED_RELEASE_JOBS, REQUIRED_WORKFLOWS } from '../../scripts/assert-leoflow-release-gates.mjs';

const sha = 'a'.repeat(40);
const runs = () => REQUIRED_WORKFLOWS.map((path, i) => ({ id: 100 + i, path, head_sha: sha, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success', run_attempt: 1 }));
const jobs = () => new Map([[100, REQUIRED_RELEASE_JOBS.map((name, i) => ({ id: 200 + i, name, status: 'completed', conclusion: 'success' }))]]);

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
