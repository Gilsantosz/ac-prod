// Respostas diretas sobre uma peça (medidas, material, pedido, etapa) a partir
// da mesma busca autorizada da Consulta de Lotes e Pedidos. Usa o JWT do
// usuário (RLS) e o setor selecionado; nunca escreve nem infere dados.
const DATABASE = 'https://uozuzdfvnufsjsonswag.supabase.co';
const STAGES = { cut: 'Corte', edge: 'Bordo', cnc: 'Usinagem CNC', joinery: 'Marcenaria', separation: 'Separação', packaging: 'Embalagem', shipping: 'Expedição' };
const STATUS = { planned: 'Planejada', in_progress: 'Em produção', completed: 'Concluída', blocked: 'Bloqueada', cancelled: 'Cancelada' };
const number = value => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : null;
};
const stage = code => STAGES[code] || code;

/** Dimensões na ordem do PCP: comprimento × largura × espessura (mm). */
export function pieceMeasure(row) {
  const dims = [row.width, row.height, row.thickness].map(number);
  if (dims.every(Boolean)) return `${dims.join(' × ')} mm`;
  const known = [['comprimento', row.width], ['largura', row.height], ['espessura', row.thickness]]
    .filter(([, value]) => number(value)).map(([label, value]) => `${label} ${number(value)} mm`);
  return known.length ? known.join(', ') : null;
}

export function describePiece(row) {
  const lines = [`**${row.piece_name || row.description || 'Peça'}** — código ${row.traceability_code || row.piece_uid}`];
  const measure = pieceMeasure(row);
  lines.push(`- Medidas: ${measure || 'não informadas no PCP'}`);
  if (row.material) lines.push(`- Material: ${row.material}${row.color && row.color !== '0' ? ` · cor ${row.color}` : ''}`);
  const order = [row.order_number && `pedido ${row.order_number}`, row.general_lot_code && `lote geral ${row.general_lot_code}`, row.environment && `ambiente ${row.environment}`].filter(Boolean);
  if (order.length) lines.push(`- Origem: ${order.join(' · ')}${row.customer_name ? ` · cliente ${row.customer_name}` : ''}`);
  if (Array.isArray(row.route_steps) && row.route_steps.length) {
    const done = new Set(row.completed_steps || []);
    lines.push(`- Roteiro: ${row.route_steps.map(step => `${stage(step)}${done.has(step) ? ' ✓' : ''}`).join(' → ')}`);
  }
  const situation = [STATUS[row.status] || row.status, row.current_stage && `etapa atual: ${stage(row.current_stage)}`].filter(Boolean);
  if (situation.length) lines.push(`- Situação: ${situation.join(' · ')}${row.is_replacement ? ' · peça de reposição' : ''}`);
  const machining = [row.machining_code, row.machining_side_a && `lado A ${row.machining_side_a}`, row.machining_side_b && `lado B ${row.machining_side_b}`].filter(Boolean);
  if (machining.length) lines.push(`- Usinagem: ${machining.join(' · ')}`);
  if (row.piece_code) lines.push(`- Código do item no PCP: ${row.piece_code}`);
  return lines.join('\n');
}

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

export function pieceAnswer(code, result) {
  if (!result.rows.length) return `Não encontrei a peça ${code} no setor selecionado. Confira o código ou abra a consulta para buscar por lote ou pedido.`;
  const exact = result.rows.find(row => row.id === result.exact) || (result.rows.length === 1 ? result.rows[0] : null);
  if (exact) return describePiece(exact);
  return [`O código ${code} corresponde a mais de uma peça. As primeiras:`, ...result.rows.map(row => describePiece(row)),
    result.hasMore ? 'Há mais resultados na consulta.' : ''].filter(Boolean).join('\n\n');
}

const PIECE_TOPIC = /\b(?:pe[cç]as?|medidas?|dimens[oõ]es|tamanho|espessura|comprimento|largura|material|mdf|mdp|chapas?|filetes?|portas?|pain[eé]is|painel|prateleiras?|gavetas?|r[eé]guas?|laterais|lateral|tampos?|fundos?|bord[oa]s?|usinagem|frentes?|bases?)\b/i;
const STOPWORDS = new Set(('qual quais que quanto quantos quanta quantas como onde quando me diga diz dizer informe informar mostre mostrar ver veja sabe saber ' +
  'o a os as um uma uns umas de do da dos das no na nos nas em para por com sem e ou é sao são tem têm ter tenho esta está estao estão ' +
  'peca peça pecas peças medida medidas dimensao dimensão dimensoes dimensões tamanho espessura comprimento largura material ' +
  'favor sistema leo flow lote pedido codigo código item').split(/\s+/));

/** Texto de busca a partir da pergunta: produto, cor, medida ou número do pedido/lote. */
export function pieceSearchText(question) {
  const text = String(question || '');
  if (!PIECE_TOPIC.test(text)) return '';
  const tokens = text.normalize('NFC').toLowerCase().replace(/(\d)\s*[x×]\s*(?=\d)/g, '$1x').replace(/mm\b/g, '')
    .split(/[^\p{L}\p{N}x]+/u).filter(token => token && token.length > 1 && !STOPWORDS.has(token));
  return tokens.slice(0, 6).join(' ').slice(0, 120);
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
