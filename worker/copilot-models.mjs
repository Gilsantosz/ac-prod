// Camada de modelos do Copilot: gpt-oss-120b no Workers AI (cota grátis diária)
// como principal e Gemini (conta paga) só quando a cota grátis do Cloudflare
// acaba. Na conta Workers Free, estourar a cota do Cloudflare só devolve o
// erro 3036, nunca cobrança; o Gemini é o único caminho cobrado.
import { HttpError } from './copilot-core.mjs';

export const PRIMARY_MODEL = '@cf/openai/gpt-oss-120b';
export const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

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

/** Converte as duas formas de resposta do Workers AI e a do Gemini em { content, toolCalls }. */
export function normalizeReply(result) {
  const message = result?.choices?.[0]?.message;
  if (message) {
    return {
      content: typeof message.content === 'string' ? message.content.trim() : '',
      toolCalls: (message.tool_calls || []).filter((call) => call?.function?.name).map((call, index) => ({
        id: String(call.id || `call_${index}`), name: call.function.name, arguments: parseArguments(call.function.arguments),
        // Gemini 3 exige que a assinatura do raciocínio volte com a chamada (sem ela: erro 400).
        ...(call.extra_content ? { extra: call.extra_content } : {}),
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

// O Gemini (compatível com OpenAI) recusa com 400 função com objeto de parâmetros vazio.
export function geminiTools(tools = []) {
  return tools.map((tool) => {
    const parameters = tool.function?.parameters;
    if (!parameters || Object.keys(parameters.properties || {}).length) return tool;
    const { parameters: _unused, ...rest } = tool.function;
    return { ...tool, function: rest };
  });
}

async function callGemini(env, request, fetcher) {
  const response = await fetcher(GEMINI_ENDPOINT, {
    method: 'POST', signal: AbortSignal.timeout(45000),
    headers: { Authorization: `Bearer ${env.GEMINI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: env.GEMINI_MODEL || GEMINI_MODEL, messages: request.messages,
      ...(request.tools?.length ? { tools: geminiTools(request.tools), tool_choice: request.toolChoice || 'auto' } : {}),
      max_tokens: request.maxTokens, temperature: 0.3 }),
  });
  if (!response.ok) throw new Error(`gemini_${response.status}`);
  return response.json();
}

/**
 * Uma chamada de modelo. Tenta o Workers AI; se a cota grátis do dia acabou,
 * passa para o Gemini quando há chave configurada. Retorna { reply, provider, model }.
 */
export async function callModel(env, request, { fetcher = fetch, now = new Date(), provider = 'auto' } = {}) {
  const model = env.COPILOT_MODEL || PRIMARY_MODEL;
  // Segunda opinião: o agente pede o Gemini direto quando o modelo principal tropeça.
  if (provider === 'gemini') {
    if (!env.GEMINI_API_KEY) throw new HttpError(503, 'Segunda opinião indisponível: Gemini não configurado.');
    const result = await callGemini(env, request, fetcher);
    return { reply: normalizeReply(result), provider: 'gemini', model: env.GEMINI_MODEL || GEMINI_MODEL };
  }
  if (env.AI && exhaustedDay !== utcDay(now)) {
    try {
      const result = await env.AI.run(model, { messages: request.messages,
        ...(request.tools?.length ? { tools: request.tools, tool_choice: request.toolChoice || 'auto' } : {}),
        reasoning_effort: 'low', max_completion_tokens: request.maxTokens });
      return { reply: normalizeReply(result), provider: 'cloudflare', model };
    } catch (error) {
      if (!isFreeQuotaExhausted(error)) throw error;
      exhaustedDay = utcDay(now);
    }
  }
  if (env.GEMINI_API_KEY) {
    const result = await callGemini(env, request, fetcher);
    return { reply: normalizeReply(result), provider: 'gemini', model: env.GEMINI_MODEL || GEMINI_MODEL };
  }
  if (!env.AI) throw new HttpError(503, 'Motor conversacional não configurado. Use Comandos e relatórios.');
  throw new HttpError(429, QUOTA_MESSAGE);
}
