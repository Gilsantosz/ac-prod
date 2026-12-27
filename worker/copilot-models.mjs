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
export function normalizeReply(result, toolNames = []) {
  const message = result?.choices?.[0]?.message;
  const reply = message ? {
    content: typeof message.content === 'string' ? message.content.trim() : '',
    toolCalls: (message.tool_calls || []).filter((call) => call?.function?.name).map((call, index) => ({
      id: String(call.id || `call_${index}`), name: call.function.name, arguments: parseArguments(call.function.arguments),
    })),
  } : {
    content: typeof result?.response === 'string' ? result.response.trim() : '',
    toolCalls: (result?.tool_calls || []).filter((call) => call?.name).map((call, index) => ({
      id: String(call.id || `call_${index}`), name: call.name, arguments: parseArguments(call.arguments),
    })),
  };
  return reply.toolCalls.length ? reply : recoverHarmony(reply, toolNames);
}

// O gpt-oss às vezes devolve o pedido de ferramenta como texto no formato interno
// dele ("<|channel|>commentary to=functions.agrupar_dados ... {json}<|call|>"). Esse
// texto nunca vai para a tela: vira a chamada de ferramenta (nome conferido na lista,
// aceito pelo prefixo) ou, sem chamada válida, só a mensagem final, sem as marcas.
const HARMONY_MARK = /<\|(?:start|end|channel|message|call|return|constrain)\|>/;
function recoverHarmony(reply, toolNames) {
  const { content } = reply;
  if (!HARMONY_MARK.test(content) && !/\bto=functions\./.test(content)) return reply;
  const target = content.match(/\bto=functions\.([A-Za-z_]+)/);
  if (target && toolNames.length) {
    const prefix = target[1].toLowerCase();
    const names = toolNames.filter((name) => name.startsWith(prefix) || prefix.startsWith(name));
    const start = content.indexOf('{', target.index); const end = content.lastIndexOf('}');
    let args = start < 0 ? {} : null;
    if (start >= 0 && end > start) { try { const parsed = JSON.parse(content.slice(start, end + 1)); if (parsed && typeof parsed === 'object') args = parsed; } catch { /* JSON incompleto */ } }
    if (names.length === 1 && args) return { content: '', toolCalls: [{ id: 'call_texto_0', name: names[0], arguments: args }] };
  }
  // Pedido de ferramenta que não dá para executar: sem texto (o agente pede a resposta de novo).
  if (target) return { content: '', toolCalls: [] };
  const finalText = content.includes('<|message|>') ? content.slice(content.lastIndexOf('<|message|>') + '<|message|>'.length) : content;
  return { content: finalText.replace(/<\|[a-z_]+\|>/g, '').trim(), toolCalls: [] };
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
      return { reply: normalizeReply(result, request.toolChoice === 'none' ? [] : (request.tools || []).map((tool) => tool?.function?.name).filter(Boolean)), provider: 'cloudflare', model };
    } catch (error) {
      if (isFreeQuotaExhausted(error)) { exhaustedDay = utcDay(now); throw new HttpError(429, QUOTA_MESSAGE); }
      if (attempt || !transient(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }
}
