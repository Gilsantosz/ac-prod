// Worker de teste da bateria ao vivo (só com `wrangler dev`, nunca publicado): o
// mesmo Copilot de produção com a ligação AI da conta (Workers Free, grátis) e o
// banco FICTÍCIO de copilot-fixtures.mjs. Recebe { question } e devolve a resposta,
// o status e os tokens gastos.
import { handleRequest } from '../../worker/copilot.mjs';
import { resetQuotaMemory } from '../../worker/copilot-models.mjs';
import { SECTOR, fixtureFetch } from './copilot-fixtures.mjs';

const limiter = { limit: async () => ({ success: true }) };
export default {
  async fetch(request, env) {
    if (request.method !== 'POST') return new Response('POST { question }', { status: 405 });
    const { question } = await request.json();
    const usage = { prompt: 0, completion: 0, calls: 0, lastError: '' };
    const AI = { run: async (model, input) => {
      try {
        const result = await env.AI.run(model, input);
        usage.calls++; usage.prompt += result?.usage?.prompt_tokens || 0; usage.completion += result?.usage?.completion_tokens || 0;
        return result;
      } catch (error) { usage.lastError = String(error?.message || error).slice(0, 200); throw error; }
    } };
    resetQuotaMemory();
    const response = await handleRequest(new Request('https://leoflow.net/api/copilot/chat', { method: 'POST',
      headers: { authorization: 'Bearer eval', apikey: 'sb_publishable_eval', 'content-type': 'application/json' },
      body: JSON.stringify({ question: String(question || '').slice(0, 1000), sectorId: SECTOR }) }),
    { AI, COPILOT_LIMITER: limiter, COPILOT_IP_LIMITER: limiter, ASSETS: { fetch: async () => new Response('') } }, fixtureFetch());
    return Response.json({ status: response.status, body: await response.json(), usage });
  },
};
