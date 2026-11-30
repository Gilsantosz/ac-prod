// Descoberta automática: o que o banco libera para o usuário (copilot_discover_v1)
// vira consulta do Copilot sem editar este código. Tudo por GET: o PostgREST roda
// GET em transação somente leitura, então nenhuma função consegue gravar.
// A saída também é filtrada aqui, para dados de acesso e contato não irem à IA.
const HIDDEN_FIELD = /pass|senha|(^|_)pin($|_)|secret|token|credential|hash|api_?key|e-?mail|phone|telefone|whatsapp|cpf|chat_?id|webhook|cookie|(^|_)otp($|_)|auth_user_id/i;
const HIDDEN_TABLE = /secret|token|credential|email|telegram|webhook|session|vault|recipient|report_contacts|provider_config|integration/i;
const HIDDEN_FUNCTION = /password|senha|(^|_)pin($|_)|secret|token|credential|login|logout|auth|session|webhook|api_?key|vault|email|telegram|recipient/i;
const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

/** Remove, em qualquer profundidade, campos de acesso e contato. */
export function redact(value, depth = 0) {
  if (depth > 12) return null;
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !HIDDEN_FIELD.test(key))
    .map(([key, item]) => [key, redact(item, depth + 1)]));
}

export const UNAVAILABLE = 'A busca ampliada do sistema está indisponível no momento; use o catálogo principal. Não significa que o dado não exista.';

/** Consulta o catálogo vivo do banco. Devolve null se a descoberta não estiver disponível. */
export async function discover({ database, headers, fetcher, terms = '', name = '', limit = 8 }) {
  const query = new URLSearchParams({ p_terms: String(terms).slice(0, 200), p_name: name, p_limit: String(limit) });
  const response = await fetcher(`${database}/rest/v1/rpc/copilot_discover_v1?${query}`, { method: 'GET', headers, signal: AbortSignal.timeout(8000) });
  if (!response.ok) return null;
  const found = await response.json();
  if (!found || !Array.isArray(found.relations) || !Array.isArray(found.functions)) return null;
  return {
    relations: found.relations.filter((item) => IDENT.test(item?.name || '') && !HIDDEN_TABLE.test(item.name))
      .map((item) => ({ ...item, columns: (item.columns || []).filter((column) => !HIDDEN_FIELD.test(column.name)) })),
    functions: found.functions.filter((item) => IDENT.test(item?.name || '') && !HIDDEN_FUNCTION.test(item.name)),
  };
}

/** Texto compacto entregue ao modelo (gasta poucos tokens). */
export function describeFound(found) {
  return {
    funcoes: found.functions.map((item) => ({ nome: item.name, ...(item.description ? { para_que: String(item.description).slice(0, 160) } : {}),
      parametros: (item.args || []).map((arg) => `${arg.name}: ${arg.type}${arg.required ? ' (obrigatório)' : ''}`),
      retorna: String(item.returns || '').slice(0, 220) })),
    tabelas: found.relations.map((item) => ({ nome: item.name, ...(item.description ? { para_que: String(item.description).slice(0, 160) } : {}),
      colunas: item.columns.map((column) => column.name).join(', ').slice(0, 700) })),
  };
}

const arrayLiteral = (values) => `{${values.map((value) => value === null ? 'NULL' : `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`;

/** Monta a chamada GET de uma função descoberta. Lança Error com texto para o modelo corrigir. */
export function buildFunctionQuery(entry, params = {}) {
  const declared = new Map((entry.args || []).map((arg) => [arg.name, arg]));
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params && typeof params === 'object' ? params : {})) {
    const arg = declared.get(name);
    if (!arg) throw new Error(`Parâmetro desconhecido: ${name}. Aceitos: ${[...declared.keys()].join(', ') || 'nenhum'}.`);
    if (value === null || value === undefined || value === '') continue;
    const type = String(arg.type);
    let text;
    if (type.endsWith('[]')) text = arrayLiteral(Array.isArray(value) ? value : String(value).split(',').map((item) => item.trim()));
    else if (typeof value === 'object') text = JSON.stringify(value);
    else text = String(value);
    query.set(name, text.slice(0, 2000));
  }
  const missing = [...declared.values()].filter((arg) => arg.required && !query.has(arg.name)).map((arg) => `${arg.name} (${arg.type})`);
  if (missing.length) throw new Error(`Faltam parâmetros obrigatórios: ${missing.join(', ')}.`);
  return query;
}
