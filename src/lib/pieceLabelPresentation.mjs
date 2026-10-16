const text = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const same = (a, b) => text(a).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR') === text(b).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
const number = value => Number(String(value).replace(',', '.'));
const measure = value => number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const known = value => text(value) && !/^não informad[oa]$/i.test(text(value));
const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Presentation only: original descriptions and source material stay intact in the data model.
export function pieceLabelDescription(data) {
  const original = text(data.PECA);
  const { C, L, E } = data.MEDIDAS_MM;
  let compact = original.replace(/(^|[\s([{;:])(\d+(?:[.,]\d+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?){1,3})(?:\s*mm)?(?=$|[\s)\]};:,])/gi, (match, prefix, dimensions) => {
    const values = dimensions.split(/\s*[x×]\s*/i).map(number);
    const matchingFace = (values[0] === C && values[1] === L) || (values[0] === L && values[1] === C);
    return matchingFace && (values.length === 2 || (values.length === 3 && values[2] === E)) ? prefix : match;
  });
  for (const value of [data.COR, data.CAVA, data.MATERIAL]) {
    if (!known(value)) continue;
    const literal = escaped(text(value)).replace(/ /g, '\\s+');
    compact = compact.replace(new RegExp(`(^|[\\s([{;:])${literal}(?=$|[\\s)\\]};:,])`, 'gi'), '$1');
  }
  compact = text(compact.replace(/\(\s*\)|\[\s*\]/g, ''));
  return /[\p{L}\p{N}]/u.test(compact) ? compact : original;
}

export function pieceLabelMaterialLines(data) {
  const sharedCava = known(data.CAVA) && same(data.COR, data.CAVA);
  const lines = [`Material: ${data.MATERIAL} | ${sharedCava ? 'Cor / cava' : 'Cor'}: ${data.COR}`];
  if (known(data.CAVA) && !sharedCava) lines.push(`Cor da cava: ${data.CAVA}`);

  const source = text(data.MATERIA_PRIMA);
  const board = /^(M\.?D\.?[FP]\.?)\s+(.+?)\s+(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)(?:\s*[x×]\s*(\d+(?:[.,]\d+)?))?\s*mm$/i.exec(source);
  if (board) {
    const faces = /\s+([12]\s*F)$/i.exec(board[2]);
    const finish = faces ? board[2].slice(0, faces.index) : board[2];
    if (same(board[1].replace(/\./g, ''), text(data.MATERIAL).replace(/\./g, '')) && same(finish, data.COR)) {
      const dimensions = board.slice(3).filter(Boolean).map(measure).join(' × ');
      return { lines, stock: `Chapa: ${dimensions} mm${faces ? ` | ${faces[1].replace(/\s/g, '').toUpperCase()}` : ''}` };
    }
  }
  return { lines, stock: same(source, data.MATERIAL) ? '' : `Matéria-prima: ${source}` };
}
