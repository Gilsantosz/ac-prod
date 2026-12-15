import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assertTestValidation, evaluateTestValidation, selectReleasePull, TEST_PUBLISH_WORKFLOW, VALIDATION_LABEL } from '../../scripts/assert-validado-no-teste.mjs';

const sha = 'a'.repeat(40), head = 'b'.repeat(40);
const pull = patch => ({ number: 7, merged_at: '2026-12-15T12:00:00Z', merge_commit_sha: sha, base: { ref: 'main' }, head: { sha: head }, labels: [{ name: VALIDATION_LABEL }], ...patch });
const run = patch => ({ id: 9, path: TEST_PUBLISH_WORKFLOW, head_sha: head, event: 'pull_request', status: 'completed', conclusion: 'success', ...patch });
const read = path => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');

test('PR publicado no teste e etiquetado libera a produção', () => {
  assert.deepEqual(evaluateTestValidation(pull(), [run()]), { pull_request: 7, head_sha: head, test_run_id: 9 });
});
test('sem etiqueta, sem publicação no teste ou com publicação de outro commit a produção fica bloqueada', () => {
  assert.throws(() => evaluateTestValidation(pull({ labels: [] }), [run()]), /etiqueta/);
  for (const runs of [[], [run({ head_sha: 'c'.repeat(40) })], [run({ conclusion: 'cancelled' })], [run({ status: 'in_progress', conclusion: null })], [run({ path: '.github/workflows/outro.yml' })]]) {
    assert.throws(() => evaluateTestValidation(pull(), runs), /não foi publicado no ambiente de teste/);
  }
});
test('commit direto na main, PR aberto ou PR para outra branch não liberam', () => {
  for (const pulls of [[], [pull({ merged_at: null })], [pull({ base: { ref: 'outra' } })], [pull({ merge_commit_sha: head })]]) {
    assert.throws(() => selectReleasePull(pulls, sha), /publicação bloqueada/);
  }
});
test('consulta ao GitHub usa o PR do commit e falha fechada sem vazar a credencial', async () => {
  const asked = [];
  const fetcher = async url => {
    asked.push(url.split('/ac-prod/')[1]);
    const body = url.includes('/commits/') ? [pull()] : url.includes('/actions/') ? { workflow_runs: [run()] } : pull();
    return { ok: true, json: async () => body };
  };
  assert.equal((await assertTestValidation({ sha, token: 'segredo', fetcher })).pull_request, 7);
  assert.deepEqual(asked, [`commits/${sha}/pulls?per_page=100`, 'pulls/7', `actions/runs?head_sha=${head}&event=pull_request&per_page=100`]);
  await assert.rejects(assertTestValidation({ sha, token: '', fetcher }), /Credencial/);
  await assert.rejects(assertTestValidation({ sha, token: 'segredo', fetcher: async () => ({ ok: false, status: 403 }) }), error => /403/.test(error.message) && !error.message.includes('segredo'));
});
test('a publicação da produção chama a trava e recusa o build do ambiente de teste', async () => {
  const deploy = await read('scripts/deploy-leoflow-gated.mjs');
  const gate = deploy.indexOf('await assertTestValidation('), publish = deploy.indexOf("wrangler.js', 'deploy'");
  assert.ok(gate > 0 && publish > gate);
  assert.match(deploy, /info\.environment !== 'production'/);
  assert.match(await read('.github/workflows/publish-cloudflare.yml'), /pull-requests: read/);
});
test('o Worker de teste não tem rota, IA nem nome da produção', async () => {
  const config = JSON.parse((await read('wrangler.teste.jsonc')).replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(config.name, 'ac-prod2-teste');
  assert.deepEqual(config.routes.map(route => route.pattern), ['teste.leoflow.net']);
  assert.equal(config.ai, undefined);
  assert.equal(config.main, undefined);
});
