// Dois setores podem ter uma célula com o mesmo nome. No banco o nome continua único: a do segundo setor
// guarda a marca do setor, "Corte ‹CS›" (private.cell_sector_name_v1). O nome guardado é a chave: compare,
// filtre e grave sempre com ele. A marca só sai na hora de mostrar para a pessoa ou de reconhecer a etapa.
const MARK = /\s*‹([^‹›]*)›/g;

export const hasSectorMark = value => typeof value === 'string' && value.includes('‹');

/** "Corte ‹CS›" → "Corte". Serve para um nome e para um texto pronto (mensagem, planilha, PDF). */
export const plainCellName = value => hasSectorMark(value) ? value.replace(MARK, '') : value;

/** "Corte ‹CS›" → "Corte (CS)", para telas que juntam setores. */
export const cellNameWithSector = value => hasSectorMark(value) ? value.replace(MARK, ' ($1)') : value;

/** Cópia das linhas com os textos prontos para mostrar; devolve a própria lista quando não há marca. */
export function plainCellRows(rows) {
  if (!Array.isArray(rows)) return rows;
  let changed = false;
  const next = rows.map(row => {
    if (!row || typeof row !== 'object') { const text = plainCellName(row); changed ||= text !== row; return text; }
    const marked = Object.keys(row).filter(key => hasSectorMark(row[key]));
    if (!marked.length) return row;
    changed = true;
    return { ...row, ...Object.fromEntries(marked.map(key => [key, plainCellName(row[key])])) };
  });
  return changed ? next : rows;
}

const isPlainObject = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;

/** O mesmo para uma estrutura inteira (tabelas de um relatório). Sem marca, devolve a própria estrutura. */
export function plainCellTexts(value) {
  if (typeof value === 'string') return plainCellName(value);
  if (Array.isArray(value)) { const next = value.map(plainCellTexts); return next.some((item, index) => item !== value[index]) ? next : value; }
  if (!isPlainObject(value)) return value;
  const changed = Object.entries(value).map(([key, item]) => [key, plainCellTexts(item)]).filter(([key, item]) => item !== value[key]);
  return changed.length ? { ...value, ...Object.fromEntries(changed) } : value;
}
