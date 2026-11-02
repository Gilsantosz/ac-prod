import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateReleaseRuns, RELEASE_WORKFLOW, REQUIRED_RELEASE_JOBS, REQUIRED_WORKFLOWS } from '../../scripts/assert-leoflow-release-gates.mjs';

const before = readFileSync('.github/workflows/copilot-connectivity-ci.yml', 'utf8');
const after = readFileSync('.github/workflows/copilot-published-ci.yml', 'utf8');
const browser = readFileSync('tests/ai/copilot-csp-browser.mjs', 'utf8');
const deploy = readFileSync('.github/workflows/deploy.yml', 'utf8');

test('compiled CSP and all pre-deploy Copilot checks remain mandatory without waiting for publication', () => {
  for (const command of [
    'node --test tests/ai/copilot.node-check.mjs tests/ai/copilot-web.node-check.mjs',
    'node --test tests/ai/copilot.node-check.mjs',
    'npx vitest run src/components/ai/AiConversationPanel.test.jsx src/components/ai/AiConversationPanel.web.test.jsx src/lib/ai/aiConversationService.test.js',
    'npm run build',
    'npx playwright install --with-deps chromium',
    'node tests/ai/copilot-csp-browser.mjs',
  ]) assert.ok(before.includes(command), `Missing pre-deploy check: ${command}`);
  assert.ok(before.includes('tests/ai/copilot-publication-workflow.node-check.mjs'));
  assert.match(before, /pull_request:/);
  assert.match(before, /push:\s*\n\s*branches: \[main\]/);
  assert.ok(before.indexOf('run: npm run build') < before.indexOf('run: node tests/ai/copilot-csp-browser.mjs'));
  assert.doesNotMatch(before, /--published|continue-on-error:|if:.*(?:false|always\(\))/);
});

test('published proof follows successful main push deploy and checks out that exact source SHA', () => {
  const deployName = deploy.match(/^name: (.+)$/m)?.[1];
  assert.ok(deployName);
  assert.ok(after.includes(`workflows: ['${deployName}']`));
  assert.match(after, /workflow_run:\s*\n\s*workflows:/);
  assert.match(after, /types: \[completed\]/);
  assert.match(after, /branches: \[main\]/);
  for (const condition of [
    "github.event.workflow_run.conclusion == 'success'",
    "github.event.workflow_run.event == 'push'",
    "github.event.workflow_run.head_branch == 'main'",
    'github.event.workflow_run.head_repository.full_name == github.repository',
  ]) assert.ok(after.includes(condition), `Missing source guard: ${condition}`);
  assert.match(after, /ref: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
  assert.match(after, /EXPECTED_COMMIT_SHA: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
  assert.match(after, /SOURCE_DEPLOY_RUN_ID: \$\{\{ github\.event\.workflow_run\.id \}\}/);
  assert.match(after, /run-name:.*github\.event\.workflow_run\.id.*github\.event\.workflow_run\.head_sha/);
  assert.ok(after.includes('tee -a "$GITHUB_STEP_SUMMARY"'));
  assert.ok(after.includes('test "$(git rev-parse HEAD)" = "$EXPECTED_COMMIT_SHA"'));
  assert.match(after, /persist-credentials: false/);
  assert.match(after, /contents: read/);
  assert.match(after, /run: node tests\/ai\/copilot-csp-browser\.mjs --published/);
  assert.doesNotMatch(after, /pull_request:|push:|workflow_dispatch:|continue-on-error:|secrets\./);
});

test('published browser proof prefers the explicitly validated release SHA and preserves unauthenticated CSP checks', () => {
  assert.match(browser, /expectedCommitSha = process\.env\.EXPECTED_COMMIT_SHA \|\| process\.env\.GITHUB_SHA/);
  assert.ok(browser.includes("assert.match(expectedCommitSha || '', /^[a-f0-9]{40}$/"));
  assert.ok(browser.includes('info.commit_sha === expectedCommitSha'));
  assert.ok(browser.includes('/build-info.json?check=${expectedCommitSha}'));
  assert.ok(browser.indexOf('assert.match(expectedCommitSha') < browser.indexOf('fetch(`${PRODUCTION}'));
  assert.ok(browser.includes("credentials: 'omit'"));
  assert.ok(browser.includes('assert.equal(response.status, 401'));
  assert.ok(browser.includes('assert.equal(response.revision, WEB_REVISION)'));
  assert.ok(browser.includes("event.directive === 'connect-src' && event.uri.startsWith(CLOUD)"));
});

test('whole push workflow still gates deploy while the post-deploy proof cannot create a dependency cycle', () => {
  const sha = 'a'.repeat(40);
  const runs = REQUIRED_WORKFLOWS.map((path, index) => ({ id: index + 1, path, head_sha: sha, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success', run_attempt: 1 }));
  const release = runs.find(run => run.path === RELEASE_WORKFLOW);
  const jobs = new Map([[release.id, REQUIRED_RELEASE_JOBS.map((name, index) => ({ id: index + 1, name, status: 'completed', conclusion: 'success' }))]]);
  const connectivity = { ...runs[0], id: 100, path: '.github/workflows/copilot-connectivity-ci.yml', status: 'in_progress', conclusion: null };
  const published = { ...connectivity, id: 101, path: '.github/workflows/copilot-published-ci.yml', event: 'workflow_run', status: 'completed', conclusion: 'success' };
  assert.equal(REQUIRED_WORKFLOWS.includes(published.path), false);
  assert.equal(evaluateReleaseRuns([...runs, connectivity, published], jobs, sha).ready, false);
  connectivity.status = 'completed'; connectivity.conclusion = 'failure';
  assert.equal(evaluateReleaseRuns([...runs, connectivity, published], jobs, sha).ready, false);
  connectivity.conclusion = 'success'; published.status = 'in_progress'; published.conclusion = null;
  assert.equal(evaluateReleaseRuns([...runs, connectivity, published], jobs, sha).ready, true);
  published.status = 'completed'; published.conclusion = 'failure';
  assert.equal(evaluateReleaseRuns([...runs, connectivity, published], jobs, sha).ready, true);
});
