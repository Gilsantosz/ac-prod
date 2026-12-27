import { describe, expect, it } from 'vitest';
import { bitmapToGfa, decodeGfa, labelZpl, parseZebraHostStatus, zplRepeatCount, ZEBRA_MAX_PRINT_DOTS } from './zpl.js';

function seeded(seed) { return () => (seed = seed * 16807 % 2147483647) / 2147483647; }
function bitmap(width, height, fill) {
  const bits = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) bits[y * width + x] = fill(x, y) ? 1 : 0;
  return { width, height, bits };
}
const rows = zpl => zpl.match(/\^GFA,(\d+),\d+,(\d+),/).slice(1).map(Number);

describe('ZPL da etiqueta para Zebras de 203 dpi', () => {
  it('codifica as contagens de repetição da compressão ASCII', () => {
    expect([1, 2, 19, 20, 21, 45, 400, 401, 839].map(zplRepeatCount)).toEqual(['G', 'H', 'Y', 'g', 'gG', 'hK', 'z', 'zG', 'zzgY']);
    expect(() => zplRepeatCount(0)).toThrow();
  });

  it('volta à mesma imagem depois de comprimida (linhas iguais, brancas, cheias e aleatórias)', () => {
    const random = seeded(7);
    const source = bitmap(840, 120, (x, y) => y < 10 ? false : y < 20 ? true : y < 40 ? x % 3 === 0 : y < 50 ? x > 800 : random() > 0.7);
    const decoded = decodeGfa(bitmapToGfa(source));
    expect(decoded.width).toBe(840);
    expect(decoded.height).toBe(120);
    expect(Array.from(decoded.bits)).toEqual(Array.from(source.bits));
  });

  it('larguras fora do múltiplo de 8 completam o byte com branco', () => {
    const source = bitmap(13, 3, (x, y) => (x + y) % 2 === 0);
    const decoded = decodeGfa(bitmapToGfa(source));
    expect(decoded.width).toBe(16);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 16; x++) expect(decoded.bits[y * 16 + x]).toBe(x < 13 ? source.bits[y * 13 + x] : 0);
  });

  it('corta a etiqueta de 105 mm na cabeça de 104 mm e não mexe em mídia, sensor nem escuridão', () => {
    const zpl = labelZpl(bitmap(840, 720, x => x >= 836));
    expect(ZEBRA_MAX_PRINT_DOTS).toBe(832);
    expect(zpl).toMatch(/^\^XA\^PW832\^LL720\^LH0,0\^FO0,0\^GFA,74880,74880,104,/);
    expect(zpl.trim().endsWith('^FS^PQ1^XZ')).toBe(true);
    expect(zpl).not.toMatch(/\^MT|\^MN|~SD|\^MD|\^PR|\^JU/);
    expect(Array.from(decodeGfa(zpl).bits).some(Boolean)).toBe(false);
  });

  it('rolo em pé usa 720 pontos de largura e 840 de avanço; o ajuste fino vira ^LH', () => {
    const zpl = labelZpl(bitmap(720, 840, () => false), { offsetXDots: 8, offsetYDots: 12.4 });
    expect(zpl).toMatch(/^\^XA\^PW720\^LL840\^LH8,12\^FO0,0/);
    expect(rows(zpl)).toEqual([720 / 8 * 840, 90]);
  });

  it('traduz o ~HS em português e só libera com a impressora pronta', () => {
    const answer = (a, b) => [a, b, '1234,0'].map(part => `\u0002${part}\u0003`).join('\r\n');
    const ready = answer('030,0,0,0720,000,0,0,0,000,0,0,0', '001,0,0,0,0,2,6,0,00000000,1,000');
    expect(parseZebraHostStatus(ready)).toEqual({ ready: true, known: true, problems: [] });
    expect(parseZebraHostStatus(answer('030,1,0,0720,000,0,0,0,000,0,0,0', '001,0,0,0,0,2,6,0,00000000,1,000')).problems).toEqual(['Sem etiqueta: coloque o rolo e feche a tampa.']);
    expect(parseZebraHostStatus(answer('030,0,1,0720,000,0,0,0,000,0,0,0', '001,0,0,0,0,2,6,0,00000000,1,000')).problems[0]).toMatch(/pausa/);
    expect(parseZebraHostStatus(answer('030,0,0,0720,000,0,0,0,000,0,0,0', '001,0,1,0,0,2,6,0,00000000,1,000')).problems[0]).toMatch(/cabeça de impressão está aberta/);
    expect(parseZebraHostStatus('')).toMatchObject({ ready: false, known: false });
  });
});
