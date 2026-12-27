/**
 * ZPL para as Zebras de 203 dpi (GC420, ZD220, ZD230): a etiqueta vira uma
 * imagem de 1 bit enviada com ^GFA. O comando não altera mídia, sensor,
 * velocidade nem escuridão configurados na impressora.
 */
export const ZEBRA_DOTS_PER_MM = 8;
/** Cabeça de 104 mm nas três impressoras informadas: 832 pontos. */
export const ZEBRA_MAX_PRINT_DOTS = 832;

const REPEAT_SMALL = 'GHIJKLMNOPQRSTUVWXY'; // 1 a 19
const REPEAT_LARGE = 'ghijklmnopqrstuvwxyz'; // 20 a 400, de 20 em 20

/** Contagem de repetição da compressão ASCII da ZPL (ex.: 45 → "hK"). */
export function zplRepeatCount(count) {
  if (!Number.isInteger(count) || count < 1) throw new Error('Contagem de repetição inválida.');
  let out = '';
  let rest = count;
  while (rest >= 400) { out += 'z'; rest -= 400; }
  if (rest >= 20) { out += REPEAT_LARGE[Math.floor(rest / 20) - 1]; rest %= 20; }
  if (rest > 0) out += REPEAT_SMALL[rest - 1];
  return out;
}

function compressRow(hex) {
  const trimmed = hex.replace(/0+$/, '');
  if (!trimmed) return ',';
  let out = '';
  for (let i = 0; i < trimmed.length;) {
    let j = i + 1;
    while (j < trimmed.length && trimmed[j] === trimmed[i]) j += 1;
    const run = j - i;
    out += (run > 1 ? zplRepeatCount(run) : '') + trimmed[i];
    i = j;
  }
  return trimmed.length < hex.length ? `${out},` : out;
}

/**
 * Converte uma imagem de 1 bit (1 = ponto preto) em ^GFA com compressão ASCII.
 * `bits` tem `height` linhas de `width` posições.
 */
export function bitmapToGfa({ width, height, bits }) {
  if (!(width > 0 && height > 0) || bits.length !== width * height) throw new Error('Imagem da etiqueta inválida.');
  const bytesPerRow = Math.ceil(width / 8);
  const rows = [];
  let previous = null;
  for (let y = 0; y < height; y += 1) {
    let hex = '';
    for (let byte = 0; byte < bytesPerRow; byte += 1) {
      let value = 0;
      for (let bit = 0; bit < 8; bit += 1) {
        const x = byte * 8 + bit;
        if (x < width && bits[y * width + x]) value |= 0x80 >> bit;
      }
      hex += value.toString(16).toUpperCase().padStart(2, '0');
    }
    rows.push(hex === previous ? ':' : compressRow(hex));
    previous = hex;
  }
  const total = bytesPerRow * height;
  return `^GFA,${total},${total},${bytesPerRow},${rows.join('')}`;
}

/** Uma etiqueta: largura útil, comprimento, deslocamento e uma única cópia. */
export function labelZpl(bitmap, { offsetXDots = 0, offsetYDots = 0 } = {}) {
  const printWidth = Math.min(bitmap.width, ZEBRA_MAX_PRINT_DOTS);
  const cropped = printWidth === bitmap.width ? bitmap : cropBitmap(bitmap, printWidth);
  const home = `${Math.max(0, Math.round(offsetXDots))},${Math.max(0, Math.round(offsetYDots))}`;
  return `^XA^PW${printWidth}^LL${bitmap.height}^LH${home}^FO0,0${bitmapToGfa(cropped)}^FS^PQ1^XZ\n`;
}

export function cropBitmap({ width, height, bits }, newWidth) {
  const out = new Uint8Array(newWidth * height);
  for (let y = 0; y < height; y += 1) out.set(bits.subarray(y * width, y * width + newWidth), y * newWidth);
  return { width: newWidth, height, bits: out };
}

/** Lê de volta um ^GFA comprimido (usado pelos testes e pela prévia do protótipo). */
export function decodeGfa(zpl) {
  const match = /\^GFA,(\d+),(\d+),(\d+),([^^]*)/.exec(zpl);
  if (!match) throw new Error('ZPL sem ^GFA.');
  const total = Number(match[1]);
  const bytesPerRow = Number(match[3]);
  const height = total / bytesPerRow;
  const data = match[4];
  const rowHex = bytesPerRow * 2;
  const rows = [];
  let current = '';
  let repeat = 0;
  const flush = fill => { rows.push((current + fill.repeat(rowHex)).slice(0, rowHex)); current = ''; };
  for (const char of data) {
    if (char === '\n' || char === '\r') continue;
    if (char === ':') { rows.push(rows[rows.length - 1]); continue; }
    if (char === ',') { flush('0'); continue; }
    if (char === '!') { flush('1'); continue; }
    const small = REPEAT_SMALL.indexOf(char);
    if (small >= 0) { repeat += small + 1; continue; }
    const large = REPEAT_LARGE.indexOf(char);
    if (large >= 0) { repeat += (large + 1) * 20; continue; }
    current += char.repeat(repeat || 1);
    repeat = 0;
    if (current.length >= rowHex) flush('');
  }
  if (rows.length !== height) throw new Error(`ZPL com ${rows.length} linhas; esperado ${height}.`);
  const width = bytesPerRow * 8;
  const bits = new Uint8Array(width * height);
  rows.forEach((hex, y) => {
    for (let byte = 0; byte < bytesPerRow; byte += 1) {
      const value = parseInt(hex.slice(byte * 2, byte * 2 + 2), 16);
      for (let bit = 0; bit < 8; bit += 1) bits[y * width + byte * 8 + bit] = value & (0x80 >> bit) ? 1 : 0;
    }
  });
  return { width, height, bits };
}

/**
 * Resposta do ~HS (três blocos entre STX e ETX). Devolve o que impede imprimir,
 * em português, ou `ready: true`.
 */
export function parseZebraHostStatus(text) {
  const blocks = String(text || '').split('\u0002').map(part => part.split('\u0003')[0].trim()).filter(Boolean);
  if (blocks.length < 2) return { ready: false, known: false, problems: ['A impressora não respondeu ao pedido de estado.'] };
  const first = blocks[0].split(',');
  const second = blocks[1].split(',');
  const problems = [];
  if (first[1] === '1') problems.push('Sem etiqueta: coloque o rolo e feche a tampa.');
  if (first[2] === '1') problems.push('A impressora está em pausa: aperte o botão de pausa/alimentação.');
  if (second[2] === '1') problems.push('A cabeça de impressão está aberta: feche a tampa.');
  if (second[4] === '1' && second[3] === '1') problems.push('Fita (ribbon) acabou: troque a fita.');
  if (first[10] === '1') problems.push('A cabeça está fria demais.');
  if (first[11] === '1') problems.push('A cabeça está quente demais: aguarde esfriar.');
  return { ready: problems.length === 0, known: true, problems };
}
