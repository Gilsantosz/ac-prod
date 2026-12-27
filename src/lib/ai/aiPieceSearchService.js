import { canUserViewRoute } from '@/config/appRoutes';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { describePiece, isPieceDetailQuestion, pieceSearchText } from '../../../shared/pieceAnswers.mjs';
import { consultationSearchHref } from '../../../shared/consultationSearchIntent.mjs';
import { physicalTraceabilityCode } from '../pieceTraceability.mjs';

export { isPieceDetailQuestion };
const DRAWING = /\b(desenhos?|3d|tridimensional|visualiza\w*|croqui|imagem)\b/i;

/**
 * Pergunta sobre peças sem código ("espessura do filete miranda", "portas jequitibá do
 * pedido 147229"): mesma busca autorizada da Consulta, no setor selecionado. Sem modelo.
 */
export async function answerPieceQuestion(question, { user, signal } = {}) {
  const text = pieceSearchText(question);
  if (!text || !user?.id || user.active === false || !canUserViewRoute(user, '/consulta-pedidos')) return null;
  const scope = getWorkspaceContext();
  if (!scope?.id) return { content: 'Selecione um setor para eu buscar as peças.', actions: [] };
  if (scope.accountId && scope.accountId !== user.id) throw workspaceError();
  // Cliente carregado só na busca: o restante do chat não depende dele.
  const { supabase } = await import('@/lib/supabaseClient');
  const { data, error } = await supabase.rpc('search_mobile_pieces_v1', { p_query: text, p_filters: {}, p_limit: 5, p_offset: 0 }).abortSignal(signal);
  if (error) throw new Error('Não consegui buscar as peças agora. Tente novamente.');
  if (!data || !Array.isArray(data.rows) || (data.sector_id && data.sector_id !== scope.id)) throw new Error('A busca não confirmou as peças do setor atual. Selecione o setor novamente.');
  const rows = data.rows.slice(0, 5);
  if (!rows.length) return { content: `Não encontrei peças para “${text}” no setor selecionado. Informe o código de rastreabilidade, o pedido ou o lote.`, actions: [] };
  const single = rows.find(row => row.id === data.exact_piece_id) || (rows.length === 1 ? rows[0] : null);
  const drawing = DRAWING.test(question);
  const pieceActions = (single ? [single] : rows).map(row => ({ action: 'open_piece_detail', pieceId: row.id,
    label: single ? 'Ver desenho e 3D' : `Desenho e 3D · ${physicalTraceabilityCode(row) || row.piece_name}` }));
  const consultation = single?.traceability_code ? [{ label: 'Abrir na consulta', path: consultationSearchHref({ searchMode: 'barcode', searchText: physicalTraceabilityCode(single) }) }] : [];
  return {
    content: single
      ? `${drawing ? 'Abri o desenho e o 3D da peça.\n\n' : ''}${describePiece(single)}`
      : `Encontrei ${data.has_more ? 'mais de ' : ''}${rows.length} peças para “${text}”${data.has_more ? '; mostrando as primeiras' : ''}:\n\n${rows.map(describePiece).join('\n\n')}`,
    actions: [...pieceActions, ...consultation],
    openPieceId: drawing && single ? single.id : null,
    mode: 'piece_search',
  };
}
