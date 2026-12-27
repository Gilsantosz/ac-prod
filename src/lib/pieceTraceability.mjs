// Código físico de rastreabilidade de uma peça.
//
// Liberar uma reposição cria um segundo registro da mesma peça física. O banco exige
// traceability_code único por registro, então a reposição recebe internamente
// "<original>.REP.<sufixo>". A etiqueta física e o leitor de coleta continuam com o
// código original (a etiqueta ativa é transferida para a reposição com o mesmo valor).
// Nas telas a peça mantém o código original: a reposição aparece no roteiro e na
// situação, nunca no código.
const INTERNAL_REPLACEMENT_SUFFIX = /^(.+?)[.-]REP(?:[.-].*)?$/i;

const clean = value => (typeof value === 'string' || typeof value === 'number') && String(value).trim() ? String(value).trim() : null;

/** Código original de um código interno de reposição ("10236772.REP.D50B17F3" -> "10236772"). */
export function stripReplacementSuffix(code) {
  const value = clean(code);
  if (!value) return null;
  const match = value.match(INTERNAL_REPLACEMENT_SUFFIX);
  return match ? match[1] : value;
}

/** Código de rastreabilidade físico (o da etiqueta) de qualquer peça. */
export function physicalTraceabilityCode(piece) {
  if (!piece) return null;
  // O sufixo .REP só existe em registros de reposição; sem o campo is_replacement
  // na leitura, o código ainda volta ao físico.
  if (!piece.is_replacement) return stripReplacementSuffix(piece.traceability_code);
  return clean(piece.original_piece?.traceability_code)
    || stripReplacementSuffix(piece.traceability_code)
    || stripReplacementSuffix(piece.piece_uid);
}

/** Código interno da peça; a reposição usa o da original. */
export function physicalPieceCode(piece) {
  if (!piece) return null;
  if (piece.is_replacement) return clean(piece.original_piece?.piece_code) || clean(piece.piece_code);
  return clean(piece.piece_code);
}

/** Mesma peça com os códigos físicos, para telas que mostram identificação. */
export function withPhysicalIdentity(piece) {
  if (!piece?.is_replacement && physicalTraceabilityCode(piece) === clean(piece?.traceability_code)) return piece;
  return { ...piece, traceability_code: physicalTraceabilityCode(piece), piece_code: physicalPieceCode(piece), internal_traceability_code: piece.traceability_code };
}

const OPEN_REPLACEMENT = new Set(['requested', 'in_production']);

/** Situação de reposição para o roteiro: null quando a peça não está em reposição. */
export function replacementRouteState(piece) {
  if (!piece) return null;
  if (piece.is_replacement) {
    const done = piece.replacement_status === 'replaced' || ['completed', 'shipped', 'replaced'].includes(String(piece.status || '').toLowerCase());
    return done ? { done: true, label: 'Reposição concluída', detail: 'A peça foi refeita e segue com o código de rastreabilidade original.' }
      : { done: false, label: 'Em reposição', detail: 'A peça está sendo refeita no roteiro de reposição, com o código de rastreabilidade original.' };
  }
  if (OPEN_REPLACEMENT.has(piece.replacement_status) || String(piece.status || '').startsWith('replacement')) {
    return { done: false, label: 'Reposição solicitada', detail: 'A peça foi enviada para reposição e será refeita com o mesmo código de rastreabilidade.' };
  }
  return null;
}
