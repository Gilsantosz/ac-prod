export function formatLotDisplayText(message) {
  return String(message ?? '')
    .replace(/\b(lote)\s+geral\b(?:\s*\/\s*carga\b)?/gi, '$1')
    .replace(/\b(lotes)\s+gerais\b/gi, '$1');
}
