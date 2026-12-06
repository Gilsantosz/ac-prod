// Camada de modelo do Copilot: só o gpt-oss-120b no Workers AI, dentro da cota
// grátis diária. A conta é Workers Free: passar da cota só devolve o erro 3036,
// nunca cobrança. Não há provedor pago de reserva (o Gemini foi desligado em
// 06/12/2026 a pedido do dono do sistema): sem cota, o Worker responde pelas
// buscas do sistema, sem IA (copilot-recipes.mjs).
import { HttpError } from './copilot-core.mjs';

export const PRIMARY_MODEL = '@cf/openai/gpt-oss-120b';

export const QUOTA_MESSAGE = 'A cota gratuita de IA de hoje acabou. A IA conversacional volta às 21h (horário de Brasília). As buscas de lote, pedido e peça continuam funcionando.';

/** Erro 3036 do Workers AI: a cota diária gratuita de neurons acabou. */
export function isFreeQuotaExhausted(error) {
  const text = `${error?.message || ''} ${error?.code || ''}`;
  return /\b3036\b|daily free allocation/i.test(text);
}

const utcDay = (now = new Date()) => now.toISOString().slice(0, 10);
// Dia (UTC) em que esta instância do Worker viu a cota grátis acabar: evita
// gastar uma chamada que já sabemos que vai falhar. Zera junto com a cota.
let exhaustedDay = '';
export function resetQuotaMemory() { exhaustedDay = ''; }
/** A cota de hoje já acabou nesta instância? (o Worker responde sem IA direto) */
export const quotaKnownExhausted = (now = new Date()) => exhaustedDay === utcDay(now);

/** Converte as duas formas de resposta do Workers AI em { content, toolCalls }. */
export function normalizeReply(result) {
  const message = result?.choices?.[0]?.message;
  if (message) {
    return {
      content: typeof message.content === 'string' ? message.content.trim() : '',
      toolCalls: (message.tool_calls || []).filter((call) => call?.function?.name).map((call, index) => ({
        id: String(call.id || `call_${index}`), name: call.function.name, arguments: parseArguments(call.function.arguments),
      })),
    };
  }
  return {
    content: typeof result?.response === 'string' ? result.response.trim() : '',
    toolCalls: (result?.tool_calls || []).filter((call) => call?.name).map((call, index) => ({
      id: String(call.id || `call_${index}`), name: call.name, arguments: parseArguments(call.arguments),
    })),
  };
}
function parseArguments(value) {
  if (value && typeof value === 'object') return value;
  try { const parsed = JSON.parse(value || '{}'); return parsed && typeof parsed === 'object' ? parsed : {}; } catch { return {}; }
}

// Erro passageiro do Workers AI (capacidade 3040, tempo esgotado, 5xx): vale uma
// nova tentativa no mesmo modelo. Cota (3036) e erros de entrada não.
const transient = (error) => !isFreeQuotaExhausted(error)
  && /\b(3040|3043|3007|5\d\d)\b|capacity|timeout|timed out|overloaded|temporar/i.test(`${error?.message || ''} ${error?.code || ''}`);

/**
 * Uma chamada de modelo no Workers AI. Erro passageiro: tenta mais uma vez.
 * Cota grátis do dia esgotada: HttpError 429 com QUOTA_MESSAGE (nunca cobra).
 * Retorna { reply, provider, model }.
 */
export async function callModel(env, request, { now = new Date(), retryDelayMs = 800 } = {}) {
  const model = env.COPILOT_MODEL || PRIMARY_MODEL;
  if (!env.AI) throw new HttpError(503, 'Motor conversacional não configurado. Use Comandos e relatórios.');
  if (quotaKnownExhausted(now)) throw new HttpError(429, QUOTA_MESSAGE);
  const input = { messages: request.messages,
    ...(request.tools?.length ? { tools: request.tools, tool_choice: request.toolChoice || 'auto' } : {}),
    reasoning_effort: 'low', max_completion_tokens: request.maxTokens };
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await env.AI.run(model, input);
      return { reply: normalizeReply(result), provider: 'cloudflare', model };
    } catch (error) {
      if (isFreeQuotaExhausted(error)) { exhaustedDay = utcDay(now); throw new HttpError(429, QUOTA_MESSAGE); }
      if (attempt || !transient(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }
}
