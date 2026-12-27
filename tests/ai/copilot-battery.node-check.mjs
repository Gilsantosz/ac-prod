// Bateria do Copilot sem IA (roda no CI, custo zero): cada pergunta cai na rota
// esperada; as respondidas pelas buscas trazem os fatos certos dos dados fictícios;
// com a cota de IA esgotada, as do agente caem na receita de reserva prevista.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BATTERY } from './copilot-battery.mjs';
import { SECTOR, fixtureFetch } from './copilot-fixtures.mjs';
import { handleRequest } from '../../worker/copilot.mjs';
import { matchRecipe, planRoute } from '../../worker/copilot-recipes.mjs';
import { TOOLS, toolData } from '../../worker/copilot-agent.mjs';
import { loadSnapshot } from '../../worker/copilot.mjs';
import { resetQuotaMemory } from '../../worker/copilot-models.mjs';

const limiter = { limit: async () => ({ success: true }) };
const envWith = (run) => ({ AI: { run }, COPILOT_LIMITER: limiter, COPILOT_IP_LIMITER: limiter, ASSETS: { fetch: async () => new Response('app') } });
const ask = (question) => new Request('https://leoflow.net/api/copilot/chat', { method: 'POST',
  headers: { authorization: 'Bearer eval', apikey: 'sb_publishable_eval', 'content-type': 'application/json' }, body: JSON.stringify({ question, sectorId: SECTOR }) });
const noAI = async () => { throw new Error('a IA não pode ser chamada nesta rota'); };
const quotaGone = async () => { throw new Error('3036: You have used up your daily free allocation of 10,000 neurons.'); };

export function routeOf(question) {
  const route = planRoute(question, [], { sectorReady: true, ai: true });
  return route.kind === 'recipe' ? `receita:${route.recipe.id}` : route.kind === 'consultation' ? 'consulta' : 'agente';
}
const expectFacts = (content, item) => {
  for (const fact of item.espera) assert.match(content, new RegExp(fact, 'i'), `${item.id}: resposta sem "${fact}"\n---\n${content}`);
};

test('bateria: cada pergunta cai na rota esperada', () => {
  const wrong = BATTERY.map((item) => ({ item, got: routeOf(item.pergunta) })).filter(({ item, got }) => got !== item.rota);
  assert.deepEqual(wrong.map(({ item, got }) => `${item.id}: esperado ${item.rota}, veio ${got}`), []);
});

test('bateria: as ferramentas esperadas do agente existem', () => {
  const names = new Set(TOOLS.map((tool) => tool.function.name));
  for (const item of BATTERY) for (const name of item.ferramentas || []) assert.ok(names.has(name), `${item.id}: ferramenta ${name} não existe`);
});

for (const item of BATTERY.filter((entry) => entry.rota !== 'agente')) {
  test(`bateria sem IA: ${item.id} — ${item.pergunta}`, async () => {
    resetQuotaMemory();
    const response = await handleRequest(ask(item.pergunta), envWith(noAI), fixtureFetch());
    const body = await response.json();
    assert.equal(response.status, 200, `${item.id}: ${body.error}`);
    if (item.rota.startsWith('receita:')) { assert.equal(body.mode, 'recipe'); assert.equal(body.provider, 'sistema'); }
    else assert.match(body.mode, /^consultation_/);
    expectFacts(body.content, item);
    if (item.grafico) assert.ok(body.charts?.length, `${item.id}: sem gráfico`);
    assert.doesNotMatch(body.content, /undefined|NaN|\[object Object\]/, `${item.id}: valor quebrado na resposta`);
  });
}

for (const item of BATTERY.filter((entry) => entry.rota === 'agente' && entry.ferramentas?.length)) {
  test(`bateria com a cota esgotada: ${item.id} — ${item.reserva ? `receita ${item.reserva}` : 'mensagem de cota com o que funciona sem IA'}`, async () => {
    resetQuotaMemory();
    const response = await handleRequest(ask(item.pergunta), envWith(quotaGone), fixtureFetch());
    const body = await response.json();
    if (item.reserva) {
      assert.equal(response.status, 200, `${item.id}: ${body.error}`);
      assert.equal(body.mode, 'recipe'); assert.ok(matchRecipe(item.pergunta, { mode: 'fallback' })?.ids.includes(item.reserva), `${item.id}: reserva sem ${item.reserva}`);
      assert.match(body.content, /cota gratuita de IA de hoje acabou/);
      assert.doesNotMatch(body.content, /undefined|NaN|\[object Object\]/);
    } else {
      assert.equal(response.status, 429); assert.match(body.error, /Sem IA, continuam funcionando/);
    }
    resetQuotaMemory();
  });
}

test('consultar_producao: período fechado (de/ate) para comparar dias, sem datas futuras nem mais de 31 dias', async () => {
  const now = new Date();
  const day = (back) => { const date = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now)}T12:00:00Z`); date.setUTCDate(date.getUTCDate() - back); return date.toISOString().slice(0, 10); };
  const ctx = { body: { sectorId: SECTOR, days: 7, cell: '' }, profile: { id: 'eval-user', role: 'admin', active: true, permissions: {} },
    headers: { authorization: 'Bearer eval', apikey: 'sb_publishable_eval' }, fetcher: fixtureFetch({ now }), now, loadSnapshot };
  const yesterday = await toolData('consultar_producao', { de: day(1), ate: day(1) }, ctx);
  assert.deepEqual(yesterday.range, { startDate: day(1), endDate: day(1), timeZone: 'America/Sao_Paulo' });
  assert.equal(yesterday.byCell.find((cell) => cell.cell === 'Usinagem CNC').recordedProduction, 700);
  const inverted = await toolData('consultar_producao', { de: day(0), ate: day(2) }, ctx);
  assert.equal(inverted.range.startDate, day(2));
  assert.match((await toolData('consultar_producao', { de: day(0), ate: day(-1) }, ctx)).erro, /Datas futuras/);
  assert.match((await toolData('consultar_producao', { de: day(40), ate: day(0) }, ctx)).erro, /1 a 31 dias/);
  assert.match((await toolData('consultar_producao', { de: '2026-02-30', ate: day(0) }, ctx)).erro, /AAAA-MM-DD/);
});

test('agente: pedido de ferramenta escrito como texto é executado e não aparece na tela; botões prometidos sem botão somem', async () => {
  resetQuotaMemory();
  let step = 0; const seen = [];
  const run = async (model, input) => {
    seen.push(input); step++;
    if (step === 1) return { choices: [{ message: { content: '<|start|>assistant<|channel|>commentary to=functions.listar_lotes\n\n{}<|call|>' } }] };
    return { choices: [{ message: { content: 'O lote 90012 é o mais atrasado (5%).\n\n⚙️ **Botões disponíveis abaixo**:\n- **Lote**\n- **Carga**' } }] };
  };
  const response = await handleRequest(ask('Qual lote está mais atrasado?'), envWith(run), fixtureFetch());
  const body = await response.json();
  assert.equal(response.status, 200, body.error);
  assert.deepEqual(body.steps, ['listar_lotes_em_andamento']);
  assert.ok(seen[1].messages.some((message) => message.role === 'tool' && /90012/.test(message.content)), 'o resultado da ferramenta voltou ao modelo');
  assert.equal(body.content, 'O lote 90012 é o mais atrasado (5%).');
  assert.doesNotMatch(body.content, /<\||to=functions|Botões/);
});
