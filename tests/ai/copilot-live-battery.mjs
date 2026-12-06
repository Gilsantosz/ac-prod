// Bateria AO VIVO: as perguntas que vão ao agente rodam no mesmo modelo grátis do
// Copilot (Workers AI, conta Workers Free: nunca cobra; ao passar da cota diária só
// devolve o erro 3036), com o banco FICTÍCIO de copilot-fixtures.mjs. Gasta a cota
// grátis do dia (a mesma das pessoas): rode fora do turno e com limite (LIVE_LIMIT).
// Uso (no CI): LIVE_WORKER_URL (Worker de teste em `wrangler dev`, ver
// copilot-live-battery.yml) ou CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID.
//   node tests/ai/copilot-live-battery.mjs [id ...]
import { appendFileSync } from 'node:fs';
import { BATTERY } from './copilot-battery.mjs';
import { SECTOR, fixtureFetch } from './copilot-fixtures.mjs';
import { handleRequest } from '../../worker/copilot.mjs';
import { resetQuotaMemory } from '../../worker/copilot-models.mjs';
import { planRoute } from '../../worker/copilot-recipes.mjs';

const token = process.env.CLOUDFLARE_API_TOKEN; const account = process.env.CLOUDFLARE_ACCOUNT_ID;
// Dois caminhos: LIVE_WORKER_URL (o Worker de teste em `wrangler dev`, com a ligação AI
// da conta) ou a API REST do Workers AI (o token precisa de "Workers AI: Read").
const workerUrl = process.env.LIVE_WORKER_URL;
if (!workerUrl && (!token || !account)) { console.error('Defina LIVE_WORKER_URL, ou CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID.'); process.exit(2); }
const limit = Math.max(1, Math.min(40, Number(process.env.LIVE_LIMIT) || 12));
// Ids pela linha de comando ou, num push, pela mensagem do commit: "[live: id1 id2]".
const fromCommit = (process.env.LIVE_COMMIT_MESSAGE || '').match(/\[live:\s*([^\]]+)\]/)?.[1].split(/\s+/).filter(Boolean) || [];
const only = process.argv.length > 2 ? process.argv.slice(2) : fromCommit;

const usage = { prompt: 0, completion: 0, calls: 0, lastError: '' };
// O mesmo contrato do binding AI do Worker, pela API REST da conta.
const AI = { run: async (model, input) => {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.timeout(90000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.success === false) {
    const error = body.errors?.[0] || {};
    usage.lastError = `${error.code || response.status}: ${String(error.message || 'erro do Workers AI').slice(0, 200)}`;
    throw new Error(usage.lastError);
  }
  usage.calls++; usage.prompt += body.result?.usage?.prompt_tokens || 0; usage.completion += body.result?.usage?.completion_tokens || 0;
  return body.result;
} };
const limiter = { limit: async () => ({ success: true }) };
const env = { AI, COPILOT_LIMITER: limiter, COPILOT_IP_LIMITER: limiter, ASSETS: { fetch: async () => new Response('') } };
const ask = (question) => new Request('https://leoflow.net/api/copilot/chat', { method: 'POST',
  headers: { authorization: 'Bearer eval', apikey: 'sb_publishable_eval', 'content-type': 'application/json' }, body: JSON.stringify({ question, sectorId: SECTOR }) });
/** Faz a pergunta e devolve { status, body }, somando os tokens em `usage`. */
async function run(question) {
  usage.lastError = '';
  if (!workerUrl) { resetQuotaMemory(); const response = await handleRequest(ask(question), env, fixtureFetch()); return { status: response.status, body: await response.json() }; }
  const response = await fetch(workerUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question }), signal: AbortSignal.timeout(240000) });
  const out = await response.json();
  usage.calls += out.usage.calls; usage.prompt += out.usage.prompt; usage.completion += out.usage.completion; usage.lastError = out.usage.lastError;
  return { status: out.status, body: out.body };
}

const items = BATTERY.filter((item) => (only.length ? only.includes(item.id) : planRoute(item.pergunta, [], { sectorReady: true, ai: true }).kind === 'agent')).slice(0, limit);
const report = ['# Bateria ao vivo do Copilot', '', `Modelo: Workers AI (grátis). Perguntas: ${items.length}.`, ''];
let passed = 0; let quotaHit = false;
for (const item of items) {
  if (quotaHit) { report.push(`- ⏸️ **${item.id}** não rodou: cota grátis do dia acabou.`); continue; }
  const before = { ...usage }; const started = Date.now();
  let status = 0; let body;
  try { ({ status, body } = await run(item.pergunta)); }
  catch (error) { body = { error: `sem resposta: ${String(error?.message || error).slice(0, 200)}` }; }
  const content = body.content || body.error || '';
  if (/cota gratuita de IA de hoje acabou/.test(content) || status === 429) quotaHit = true;
  const steps = body.steps || [];
  const problems = [];
  if (status !== 200) problems.push(`status ${status}`);
  if (item.ferramentas?.length && !item.ferramentas.some((name) => steps.includes(name))) problems.push(`não usou ${item.ferramentas.join(' / ')}`);
  for (const fact of item.espera || []) if (!new RegExp(fact, 'i').test(content)) problems.push(`faltou "${fact}"`);
  if (/⚠️ Confira/.test(content)) problems.push('números sem respaldo');
  if (body.mode === 'recipe' && !quotaHit) problems.push(`caiu na receita (IA falhou${usage.lastError ? `: ${usage.lastError}` : ''})`);
  // Token sem permissão de Workers AI: nenhuma pergunta vai passar; para já, com o motivo.
  if (/^(401|403|10000|10001|9106|9109)\b/.test(usage.lastError)) {
    report.push(`**O token CLOUDFLARE_API_TOKEN do GitHub não tem acesso ao Workers AI (${usage.lastError}).** Inclua a permissão "Workers AI: Read" no token para rodar esta bateria.`);
    console.error(`Token sem acesso ao Workers AI: ${usage.lastError}`); quotaHit = true;
  }
  const ok = !problems.length; if (ok) passed++;
  const tokens = `${usage.prompt - before.prompt}+${usage.completion - before.completion} tokens em ${usage.calls - before.calls} chamadas, ${Math.round((Date.now() - started) / 1000)} s`;
  report.push(`## ${ok ? '✅' : '❌'} ${item.id} — ${item.pergunta}`, '', `Ferramentas: ${steps.join(', ') || '(nenhuma)'} · ${tokens}${problems.length ? ` · **${problems.join('; ')}**` : ''}`, '',
    ...content.slice(0, 1800).split('\n').map((line) => `> ${line}`), '');
  console.log(`${ok ? 'OK ' : 'FALHA'} ${item.id} | ${steps.join(',')} | ${tokens}${problems.length ? ` | ${problems.join('; ')}` : ''}`);
}
// Estimativa de neurons do gpt-oss-120b (US$ 0,35/M entrada e 0,75/M saída; 1.000 neurons = US$ 0,011).
const neurons = Math.round(usage.prompt * 0.35 / 0.011 / 1000 + usage.completion * 0.75 / 0.011 / 1000);
report.splice(3, 0, `Resultado: ${passed}/${items.length} · ${usage.prompt} tokens de entrada, ${usage.completion} de saída · ~${neurons} neurons da cota grátis de 10.000.`, '');
console.log(`\n${passed}/${items.length} ok · ~${neurons} neurons`);
// As respostas vão também para o log (dados fictícios), para ler o resultado pela API.
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report.join('\n')}\n`);
console.log(`::group::Respostas completas\n${report.join('\n')}\n::endgroup::`);
process.exitCode = passed === items.length ? 0 : 1;
