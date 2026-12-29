// Assistência técnica e complemento: o mesmo plano de corte entra como uma ordem nova. Só a
// identificação gravada ganha o sufixo (-AT1, -CP1...); a etiqueta física continua igual, e o banco
// aponta o código original para a peça da assistência (ver 20261229180000_pcp_rework_...).
export const REWORK_KINDS = Object.freeze({
  assistencia: Object.freeze({ label: 'Assistência técnica', short: 'Assistência', prefix: 'AT' }),
  complemento: Object.freeze({ label: 'Complemento', short: 'Complemento', prefix: 'CP' }),
});
const SUFFIX = /^(.+)-((AT|CP)[1-9]\d{0,2})$/;

export const isReworkMode = mode => Object.hasOwn(REWORK_KINDS, mode);

/** "16250-AT1" → { original:'16250', suffix:'AT1', kind:'assistencia' }; lote ou código comum → null. */
export function parseReworkCode(value) {
  const match = SUFFIX.exec(String(value ?? '').trim());
  if (!match) return null;
  return { original: match[1], suffix: match[2], kind: match[3] === 'AT' ? 'assistencia' : 'complemento' };
}
export const originalReworkCode = value => parseReworkCode(value)?.original ?? String(value ?? '');

/** Códigos gravados que uma etiqueta de 8 dígitos pode ter na assistência ou no complemento (AT1–AT9, CP1–CP9). */
export function reworkCodeCandidates(value) {
  const code = String(value ?? '').trim();
  if (!/^\d{8}$/.test(code)) return [];
  return Object.values(REWORK_KINDS).flatMap(({ prefix }) => Array.from({ length: 9 }, (_, index) => `${code}-${prefix}${index + 1}`));
}

const suffixed = (value, suffix) => value ? `${value}-${suffix}` : value;

/** Identificação gravada da linha. Desenho, usinagem, imagem e células originais ficam como vieram. */
export function reworkRow(row, suffix) {
  return {
    ...row,
    generalLotCode: suffixed(row.generalLotCode, suffix),
    clientLotCode: suffixed(row.clientLotCode, suffix),
    orderCode: suffixed(row.orderCode, suffix),
    barcode: suffixed(row.barcode, suffix),
    checkBarcode: suffixed(row.checkBarcode, suffix),
  };
}

export function reworkPreview(preview, rework) {
  const { suffix } = rework;
  return {
    ...preview,
    general_lot_code: suffixed(preview.general_lot_code, suffix),
    lot_code: suffixed(preview.lot_code, suffix),
    order_code: suffixed(preview.order_code, suffix),
    validRows: preview.validRows.map(row => reworkRow(row, suffix)),
    groups: preview.groups.map(group => ({
      ...group,
      generalLotCode: suffixed(group.generalLotCode, suffix),
      clientLotCode: suffixed(group.clientLotCode, suffix),
      orderCode: suffixed(group.orderCode, suffix),
    })),
    rework: { ...rework, original_lot: preview.general_lot_code },
  };
}

/** A planilha de cargas traz lote e pedido originais; o vínculo é gravado com os da assistência. */
export function reworkLoadRows(rows, rework) {
  if (!rework) return rows;
  return rows.map(row => ({ ...row, lot: suffixed(row.lot, rework.suffix), order: suffixed(row.order, rework.suffix) }));
}
