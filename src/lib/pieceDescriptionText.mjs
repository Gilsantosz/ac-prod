// Texto da descrição do PCP em forma comparável (usado pela identidade da peça e pela biblioteca).
/** Texto em maiúsculas, sem acentos, com S/ → SEM, C/ → COM e Ø → DIAMETRO. */
export function normalizeDescription(text) {
  return String(text ?? '').replace(/[Øø⌀]/g, ' DIAMETRO ').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .replace(/\b([SCP])\s*\/\s*/g, (_, letter) => ({ S: 'SEM ', C: 'COM ', P: 'PARA ' })[letter])
    .replace(/PEG\s*-?\s*BOARD/g, 'PEGBOARD').replace(/PASSA\s*-?\s*FIOS?/g, 'PASSAFIO').replace(/SIST(?:EMA)?\.?\s*32/g, 'SISTEMA32')
    .replace(/(\d),(\d)/g, '$1.$2').replace(/[^A-Z0-9.]+/g, ' ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
}
