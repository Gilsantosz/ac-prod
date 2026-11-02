import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const RELEASE_REPOSITORY = 'Gilsantosz/ac-prod';
export const RELEASE_WORKFLOW = '.github/workflows/deploy.yml';
export const REQUIRED_RELEASE_JOBS = [
  'Contrato estático do rollout',
  'Lint, tipos, testes, segurança e build de validação',
  'Comprovar release do Supabase',
];
export const REQUIRED_WORKFLOWS = [
  RELEASE_WORKFLOW,
  '.github/workflows/security.yml',
  '.github/workflows/sector-isolation.yml',
  '.github/workflows/quality-closure-regression.yml',
  '.github/workflows/telegram-reports-ci.yml',
];

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const shaPattern = /^[a-f0-9]{40}$/;
const repositoryPathPattern = /^\/Gilsantosz\/ac-prod(?:\.git)?\/?$/i;

export function assertProductionConsultationApi(info, env = {}) {
  if (env.VITE_CONSULTATION_CACHE_V3 === 'true'
    || info.features?.consultation_cache_v3 !== undefined && info.features.consultation_cache_v3 !== false) {
    throw new Error('Consultation cache v3 requires its validated production database release contract before publication.');
  }
}

function isReleaseRepositoryOrigin(remote) {
  // A private checkout may include HTTPS credentials. They are not part of
  // repository identity and must never be copied into diagnostics or errors.
  if (typeof remote !== 'string' || /[\u0000-\u0020\u007f\\]/.test(remote)) return false;
  if (remote.startsWith('git@')) {
    const scp = /^git@github\.com:(.+)$/i.exec(remote);
    return Boolean(scp && repositoryPathPattern.test(`/${scp[1]}`));
  }
  const https = /^https:\/\/([^/?#]+)(\/[^?#]*)$/i.exec(remote);
  // Check the literal path before URL parsing can remove dot segments or
  // otherwise canonicalize a different path into the expected repository.
  if (!https || !repositoryPathPattern.test(https[2])) return false;
  const authorityHost = https[1].slice(https[1].lastIndexOf('@') + 1);
  if (!/^github\.com(?::443)?$/i.test(authorityHost)) return false;
  try {
    const url = new URL(remote);
    return url.protocol === 'https:' && url.hostname === 'github.com'
      && url.port === '' && url.search === '' && url.hash === ''
      && repositoryPathPattern.test(url.pathname);
  } catch { return false; }
}

export function releaseIdentity(env = process.env, git = args => execFileSync('git', args, { encoding: 'utf8' }).trim()) {
  const sha = env.WORKERS_CI_COMMIT_SHA || env.GITHUB_SHA || env.EXPECTED_COMMIT_SHA;
  if (!shaPattern.test(sha || '')) throw new Error('Release gate requires the complete commit SHA.');
  if (env.GITHUB_REPOSITORY && env.GITHUB_REPOSITORY !== RELEASE_REPOSITORY) throw new Error('Unexpected GitHub repository.');
  if (env.WORKERS_CI_BRANCH && env.WORKERS_CI_BRANCH !== 'main') throw new Error('Only main may deploy production.');
  if (env.GITHUB_REF && env.GITHUB_REF !== 'refs/heads/main') throw new Error('Only main may deploy production.');
  if (git(['rev-parse', 'HEAD']) !== sha) throw new Error('Checkout does not match the release commit.');
  if (git(['status', '--porcelain', '--untracked-files=no'])) throw new Error('Tracked checkout changes block publication.');
  const remote = git(['remote', 'get-url', 'origin']);
  if (!isReleaseRepositoryOrigin(remote)) throw new Error('Checkout has an unexpected origin.');
  return sha;
}

export function evaluateReleaseRuns(runs, jobsByRun, sha) {
  const current = new Map();
  for (const run of runs) {
    if (run.head_sha !== sha || run.head_branch !== 'main' || !['push', 'workflow_dispatch'].includes(run.event)) continue;
    if (run.repository?.full_name && run.repository.full_name !== RELEASE_REPOSITORY) continue;
    const previous = current.get(run.path);
    if (!previous || run.id > previous.id || (run.id === previous.id && run.run_attempt > previous.run_attempt)) current.set(run.path, run);
  }
  const pending = [], failed = [], evidence = [];
  for (const path of REQUIRED_WORKFLOWS) if (!current.has(path)) pending.push(`${path}: no main run for this SHA`);
  for (const [path, run] of current) {
    // A workflow_run verifies the published artifact later and is excluded
    // above. Every direct push workflow that actually ran must also pass.
    if (path === RELEASE_WORKFLOW) {
      const jobs = jobsByRun.get(run.id) || [];
      for (const name of REQUIRED_RELEASE_JOBS) {
        const matches = jobs.filter(job => job.name === name);
        const job = matches.sort((a, b) => b.id - a.id)[0];
        if (!job || job.status !== 'completed') pending.push(`${path}: ${name}`);
        else if (job.conclusion !== 'success') failed.push(`${path}: ${name}: ${job.conclusion}`);
        else evidence.push({ workflow: path, run_id: run.id, attempt: run.run_attempt, job: name, job_id: job.id, conclusion: 'success' });
      }
      // A failed/cancelled workflow cannot be substituted by older green jobs.
      if (run.status === 'completed' && run.conclusion !== 'success') failed.push(`${path}: ${run.conclusion}`);
    } else if (run.status !== 'completed') pending.push(`${path}: ${run.status}`);
    else if (run.conclusion !== 'success') failed.push(`${path}: ${run.conclusion}`);
    else evidence.push({ workflow: path, run_id: run.id, attempt: run.run_attempt, conclusion: 'success' });
  }
  return { ready: failed.length === 0 && pending.length === 0, pending, failed, evidence };
}

async function githubJson(path, token, fetcher) {
  let response;
  try {
    response = await fetcher(`https://api.github.com/repos/${RELEASE_REPOSITORY}/${path}`, {
      redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
  } catch { throw new Error('GitHub gate request failed; publication remains blocked.'); }
  if (!response.ok) throw new Error(`GitHub gate returned HTTP ${response.status}; publication remains blocked.`);
  return response.json();
}

async function pages(path, key, token, fetcher) {
  const out = [];
  for (let page = 1; page <= 10; page += 1) {
    const data = await githubJson(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, token, fetcher);
    if (!Array.isArray(data[key])) throw new Error('Invalid GitHub gate response.');
    out.push(...data[key]);
    if (data[key].length < 100) return out;
  }
  throw new Error('GitHub gate pagination limit reached; publication remains blocked.');
}

export async function assertReleaseGates({ sha, token, fetcher = fetch, waitMs = 0, sleep = pause, now = Date.now, onPending = () => {} }) {
  if (!shaPattern.test(sha || '')) throw new Error('Invalid release SHA.');
  if (!token) throw new Error('A private GitHub credential with Actions read permission is required in the build secret store.');
  if (!Number.isFinite(waitMs) || waitMs < 0 || waitMs > 3_600_000) throw new Error('Invalid gate wait budget.');
  const deadline = now() + waitMs;
  for (;;) {
    const main = await githubJson('branches/main', token, fetcher);
    if (main.commit?.sha !== sha) throw new Error('Release commit is no longer the current main HEAD.');
    const runs = await pages(`actions/runs?head_sha=${sha}`, 'workflow_runs', token, fetcher);
    const releases = runs.filter(run => run.path === RELEASE_WORKFLOW && run.head_sha === sha && run.head_branch === 'main' && ['push', 'workflow_dispatch'].includes(run.event));
    const jobsByRun = new Map();
    // Read only the newest release attempt; an older run cannot approve it.
    const latest = releases.sort((a, b) => b.id - a.id || b.run_attempt - a.run_attempt)[0];
    if (latest) jobsByRun.set(latest.id, await pages(`actions/runs/${latest.id}/jobs?filter=latest`, 'jobs', token, fetcher));
    const state = evaluateReleaseRuns(runs, jobsByRun, sha);
    if (state.failed.length) throw new Error(`Required GitHub gates failed: ${state.failed.join('; ')}`);
    if (state.ready) return { commit_sha: sha, repository: RELEASE_REPOSITORY, verified_at: new Date(now()).toISOString(), gates: state.evidence };
    if (now() >= deadline) throw new Error(`Required GitHub gates are not approved: ${state.pending.join('; ')}`);
    onPending(state.pending);
    await sleep(Math.min(10000, Math.max(1, deadline - now())));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const sha = releaseIdentity();
    const result = await assertReleaseGates({ sha, token: process.env.GITHUB_TOKEN || process.env.GH_TOKEN,
      waitMs: Number(process.env.LEOFLOW_RELEASE_GATE_WAIT_MS || 0),
      onPending: pending => console.log(JSON.stringify({ release_gate: 'waiting', pending })),
    });
    console.log(JSON.stringify({ release_gate: 'approved', ...result }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

