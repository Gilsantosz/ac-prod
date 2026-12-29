export const PRODUCTION_SCAN_LENGTH = 8;
export const PRODUCTION_SCAN_PATTERN = /^\d{8}$/;

/**
 * Peças sem etiqueta física recebem do PCP um código gerado e impresso em
 * Code128 (ex.: MARCENARIA-16033-147418-TAMP18-00002704). Ele é aceito
 * somente com um destes prefixos e no formato que o PCP grava: letras
 * maiúsculas, dígitos e hífens, com pelo menos lote geral, lote do cliente e
 * código da peça depois do prefixo. Mesmo contrato de
 * public.normalize_collection_scan_code no banco.
 */
export const GENERATED_SCAN_PREFIXES = Object.freeze(['MARCENARIA-', 'PCP-SEM-ETIQUETA-']);
export const GENERATED_SCAN_MAX_LENGTH = 64;
export const GENERATED_SCAN_PATTERN = /^(?:MARCENARIA|PCP-SEM-ETIQUETA)(?:-[A-Z0-9]+){3,}$/;

/**
 * Peça de assistência técnica ou complemento: o código de 8 dígitos seguido da ordem (06090001-AT1).
 * A etiqueta física traz só os 8 dígitos; o código completo é o que aparece nas telas.
 */
export const REWORK_SCAN_PATTERN = /^\d{8}-(?:AT|CP)\d{1,3}$/;

const NON_ASCII_DIGIT = /[^0-9]/g;
const UNSUPPORTED_SCAN_CHARACTER = /[^0-9\s\r\n\t]/;
// Espaços e caracteres de controle do coletor (STX, ETX, GS, CR, LF...).
const SCANNER_NOISE = /[\s\u0000-\u001f\u007f]/g;

function generatedCandidate(raw) {
  const candidate = raw.replace(SCANNER_NOISE, '').toUpperCase();
  if (!candidate) return null;
  const follows = GENERATED_SCAN_PREFIXES.some((prefix) => (
    candidate.startsWith(prefix) || prefix.startsWith(candidate)
  ));
  return follows ? candidate : null;
}

function parseGeneratedScanCode(raw, candidate) {
  const tooLong = candidate.length > GENERATED_SCAN_MAX_LENGTH;
  const valid = !tooLong && GENERATED_SCAN_PATTERN.test(candidate);
  return {
    raw,
    compact: candidate,
    value: tooLong ? '' : candidate,
    kind: 'generated',
    digitCount: candidate.replace(NON_ASCII_DIGIT, '').length,
    remaining: 0,
    complete: valid,
    overflow: tooLong,
    // Letras e hífens fazem parte do código gerado; só o que fugir do
    // formato do PCP conta como caractere estranho.
    hasUnsupportedCharacters: /[^A-Z0-9-]/.test(candidate),
    valid,
  };
}

/**
 * Interpreta a leitura física sem converter para número, preservando zeros à esquerda.
 * Prefixos, sufixos e caracteres de controle do coletor são ignorados. O
 * contrato produtivo considera os dígitos ASCII de 0 a 9 e exige exatamente 8,
 * exceto o código gerado pelo PCP para peças sem etiqueta física (MARCENARIA-
 * e PCP-SEM-ETIQUETA-), que é lido inteiro.
 */
export function parseProductionScanCode(rawValue) {
  const raw = String(rawValue ?? '');
  const candidate = generatedCandidate(raw);
  if (candidate) return parseGeneratedScanCode(raw, candidate);
  const rework = raw.replace(SCANNER_NOISE, '').toUpperCase();
  if (REWORK_SCAN_PATTERN.test(rework)) {
    return { raw, compact: rework, value: rework, kind: 'rework', digitCount: PRODUCTION_SCAN_LENGTH, remaining: 0,
      complete: true, overflow: false, hasUnsupportedCharacters: false, valid: true };
  }

  // "0609001-AT1" tem 7 dígitos: o 1 da ordem não pode completar o código de outra peça.
  const digits = rework.replace(/^(\d+)-(?:AT|CP)\d*$/, '$1').replace(NON_ASCII_DIGIT, '');
  const compact = digits;
  const hasUnsupportedCharacters = UNSUPPORTED_SCAN_CHARACTER.test(raw);
  const overflow = digits.length > PRODUCTION_SCAN_LENGTH;
  const value = digits.slice(0, PRODUCTION_SCAN_LENGTH);
  const complete = digits.length === PRODUCTION_SCAN_LENGTH;
  const valid = complete && !overflow && PRODUCTION_SCAN_PATTERN.test(value);

  return {
    raw,
    compact,
    value,
    kind: 'digits',
    digitCount: digits.length,
    remaining: Math.max(PRODUCTION_SCAN_LENGTH - digits.length, 0),
    complete,
    overflow,
    hasUnsupportedCharacters,
    valid,
  };
}

export function isGeneratedScanCode(rawValue) {
  return parseProductionScanCode(rawValue).kind === 'generated';
}

export function normalizeProductionScanCode(rawValue) {
  const parsed = parseProductionScanCode(rawValue);
  return parsed.valid ? parsed.value : '';
}

export function getProductionScanCodeError(rawValue) {
  const parsed = parseProductionScanCode(rawValue);
  if (parsed.kind === 'generated') {
    if (parsed.valid) return null;
    if (parsed.overflow) return `O código da etiqueta passou de ${GENERATED_SCAN_MAX_LENGTH} caracteres e não foi registrado.`;
    return 'Código da etiqueta incompleto. Leia a etiqueta inteira (ex.: MARCENARIA-16033-147418-TAMP18-00002704).';
  }
  if (parsed.digitCount === 0) return 'Leia uma numeração produtiva contendo exatamente 8 dígitos ou o código MARCENARIA- impresso na etiqueta.';
  if (parsed.overflow) return 'A numeração excedeu o limite de 8 dígitos e não foi registrada.';
  if (!parsed.complete) return `Aguardando ${parsed.remaining} dígito(s) para completar a leitura.`;
  return null;
}
