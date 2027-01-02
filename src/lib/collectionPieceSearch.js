import { buildMobilePieceFilters } from '@/lib/mobilePieceRecognition.mjs';
import { parsePieceMeasureSearch } from '@/lib/pieceMeasureSearch.mjs';

export const PIECE_SEARCH_SCOPES = [
  { key: 'all', label: 'Tudo', placeholder: 'Código, nome, lote, pedido ou medidas' },
  { key: 'lot', label: 'Lote', placeholder: 'Ex.: 26072640' },
  { key: 'order', label: 'Pedido', placeholder: 'Ex.: 143352' },
  { key: 'measure_search', label: 'Medidas', placeholder: 'Ex.: 700 x 350 x 18' },
  { key: 'name', label: 'Modelo', placeholder: 'Ex.: lateral direita' },
  { key: 'machining', label: 'Usinagem', placeholder: 'Ex.: código do lado A ou B' },
  { key: 'traceability', label: 'Código de barras', placeholder: 'Bipe ou digite o código da etiqueta' },
];

/** Monta a busca autorizada de peças a partir de um único campo. Lança a orientação quando falta dado. */
export function buildCollectionPieceSearch({ scope = 'all', text = '', lot = '' }) {
  const term = text.trim().replace(/\s+/g, ' ');
  const inLot = lot && scope !== 'lot' ? { lot } : {};
  // "700x350x18" em Tudo é medida; um número sozinho continua sendo código, lote ou pedido.
  const measures = scope === 'measure_search' || (scope === 'all' && /\d\s*[x×]\s*\d/i.test(term) && parsePieceMeasureSearch(term));
  if (measures) {
    if (!term) throw new Error('Informe as medidas. Ex.: 700 x 350 x 18.');
    return { query: '', filters: buildMobilePieceFilters({ measure_search: term, ...inLot }) };
  }
  if (term.length < 3) throw new Error('Digite pelo menos 3 caracteres.');
  if (scope === 'all') return { query: term, filters: buildMobilePieceFilters(inLot) };
  return { query: '', filters: buildMobilePieceFilters({ [scope]: term, ...inLot }) };
}
