const THOUSANDS = /^\s*[1-9]\d{0,2}(\.\d{3})+\s*$/;

/** "1.650" digitado como milhar vira "1650". O campo numérico do navegador leria 1,65. Outros textos voltam como vieram. */
export const withoutThousands = (value) => (typeof value === 'string' && THOUSANDS.test(value) ? value.replace(/\./g, '').trim() : value);

/** Número escrito em português: 1.650 · 1.650,5 · 1650,5 · 1650.5. Vazio ou texto volta null, nunca zero. */
export function brNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = String(value ?? '').trim();
  if (!text) return null;
  const plain = withoutThousands(text), number = Number(plain.includes(',') ? plain.replace(/\./g, '').replace(',', '.') : plain);
  return Number.isFinite(number) ? number : null;
}
