// Respostas diretas sobre uma peça (medidas, material, pedido, etapa) a partir
// da mesma busca autorizada da Consulta de Lotes e Pedidos. Usa o JWT do
// usuário (RLS) e o setor selecionado; nunca escreve nem infere dados.
const DATABASE = 'https://uozuzdfvnufsjsonswag.supabase.co';
import { describePiece, pieceAnswer, pieceMeasure, pieceSearchText } from '../shared/pieceAnswers.mjs';
export { describePiece, pieceAnswer, pieceMeasure, pieceSearchText };

/**
 * Busca a peça pelo código informado. Retorna `null` quando a consulta não pôde
 * ser concluída (a conversa continua só com o link para a Consulta).
 */
export async function lookupPiece({ code, sectorId, headers, fetcher }) {
  if (!code || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sectorId || '')) return null;
  const query = new URLSearchParams({ p_query: code, p_filters: '{}', p_limit: '5', p_offset: '0' });
  try {
    const response = await fetcher(`${DATABASE}/rest/v1/rpc/search_mobile_pieces_v1?${query}`, {
      method: 'GET', headers: { ...headers, 'x-client-info': `acprod-workspace/1/${sectorId}` }, signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const body = await response.json();
    if (!body || typeof body !== 'object' || Array.isArray(body) || !Array.isArray(body.rows)) return null;
    if (body.sector_id && body.sector_id !== sectorId) return null;
    return { rows: body.rows.slice(0, 5), exact: body.exact_piece_id || null, hasMore: body.has_more === true };
  } catch { return null; }
}


export async function searchPiecesForQuestion({ question, sectorId, headers, fetcher }) {
  const text = pieceSearchText(question);
  if (!text) return null;
  const result = await lookupPiece({ code: text, sectorId, headers, fetcher });
  return result ? { query: text, ...result } : null;
}

/** Contexto para o modelo: só as peças devolvidas pela busca autorizada. */
export function pieceContextPrompt(found) {
  if (!found) return '';
  if (!found.rows.length) return `\n\nBUSCA DE PEÇAS NO SISTEMA (setor selecionado) para "${found.query}": nenhuma peça encontrada. Diga isso ao usuário e sugira informar o código de rastreabilidade, o pedido ou o lote. Não invente medidas.`;
  return `\n\nBUSCA DE PEÇAS NO SISTEMA (setor selecionado) para "${found.query}"${found.hasMore ? ' — mostrando as primeiras' : ''}:\n${found.rows.map(describePiece).join('\n\n')}\n\nResponda sobre peças usando somente esses dados; medidas em milímetros na ordem comprimento × largura × espessura. Se a pergunta não corresponder a nenhuma dessas peças, diga que não encontrou e peça o código de rastreabilidade ou o pedido. Não invente valores.`;
}
