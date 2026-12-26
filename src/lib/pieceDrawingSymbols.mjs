/**
 * Símbolos do desenho do Promob que não são usinagem ou que têm tamanho próprio:
 * - diâmetro do furo: o círculo é riscado com uma caneta de largura fixa em pixels, então o ponto
 *   cheio na imagem mede caneta + diâmetro × escala. Tirando a caneta sobra o furo;
 * - seta "A" da face de alinhamento: a borda que o operador encosta no ponto zero da máquina.
 */

/**
 * Diâmetro desenhado de um furo de face, em mm, com a margem de um pixel.
 * O branco do miolo (quando existe) mede a caneta do próprio furo; sem ele vale a caneta do contorno.
 */
export function drawnHoleDiameter(image, blob, { stroke, mmPerPixel }) {
  // Encostado na moldura o ponto sai cortado de um lado: vale a maior das duas medidas.
  const scale = (mmPerPixel[0] + mmPerPixel[1]) / 2, cut = Math.abs(blob.w - blob.h) > 2, outer = Math.max(blob.w, blob.h);
  if (!(scale > 0) || !(outer > 0)) return null;
  // Miolo branco no centro do ponto, medido nas duas direções.
  const { width, mask } = image, cx = Math.round(blob.x + (blob.w - 1) / 2), cy = Math.round(blob.y + (blob.h - 1) / 2);
  const span = (dx, dy, limit) => {
    if (mask[cy * width + cx]) return 0;
    let n = 1;
    for (const sign of [1, -1]) for (let i = 1; i < limit; i++) { if (mask[(cy + sign * i * dy) * width + cx + sign * i * dx]) break; n++; }
    return n;
  };
  const inner = cut ? 0 : (span(1, 0, blob.w) + span(0, 1, blob.h)) / 2;
  // Miolo de 1 ou 2 px é sobra do arredondamento da caneta, não medida.
  const pixels = inner >= 3 ? (outer + inner) / 2 : outer - stroke;
  if (!(pixels > 0)) return null;
  return { diameter: pixels * scale, tolerance: scale, pen: inner >= 3 ? 'furo' : 'contorno' };
}

const SIDES = ['top', 'bottom', 'left', 'right'];

/**
 * Seta da face de alinhamento: triângulo cheio que encosta na moldura pelo lado de fora com a ponta
 * para dentro da peça. Começa estreito na borda e alarga para fora; "B1", cotas e legendas não
 * encostam na moldura. Duas bordas com seta deixam a leitura sem resposta.
 *
 * @returns {{ side: 'top'|'bottom'|'left'|'right', at: number, region: object } | null} `at` é a posição ao longo da borda, em pixels.
 */
export function drawingAlignmentArrow(image, region, stroke) {
  const { width, height, mask } = image, half = stroke / 2, found = [];
  const x0 = region.x - half, x1 = region.x + region.width + half, y0 = region.y - half, y1 = region.y + region.height + half;
  for (const side of SIDES) {
    const horizontal = side === 'top' || side === 'bottom', out = side === 'top' || side === 'left' ? -1 : 1;
    const edge = side === 'top' ? Math.round(y0) : side === 'bottom' ? Math.round(y1) : side === 'left' ? Math.round(x0) : Math.round(x1);
    const from = Math.max(0, Math.floor(horizontal ? x0 : y0) - 20), to = Math.min((horizontal ? width : height) - 1, Math.ceil(horizontal ? x1 : y1) + 20);
    const ink = (depth, along) => {
      const across = edge + out * depth, x = horizontal ? along : across, y = horizontal ? across : along;
      return x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] === 1;
    };
    const runsAt = depth => {
      const runs = [];
      for (let along = from, start = null; along <= to + 1; along++) {
        const on = along <= to && ink(depth, along);
        if (on && start === null) start = along;
        if (!on && start !== null) { runs.push([start, along - 1]); start = null; }
      }
      return runs;
    };
    // 3 px para fora: longe do arredondamento do próprio contorno.
    for (const [a, b] of runsAt(3)) {
      const first = b - a + 1;
      if (first < 8 || first > 40) continue;
      let widest = first, depth = 3, previous = [a, b], shrinks = 0;
      for (let d = 4; d <= 34; d++) {
        const next = runsAt(d).filter(run => run[0] <= previous[1] && run[1] >= previous[0]).sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]))[0];
        if (!next) break;
        const size = next[1] - next[0] + 1;
        if (size > widest) { widest = size; depth = d; } else if (size < widest - 3) shrinks++;
        if (shrinks > 2) break;
        previous = next;
      }
      // O triângulo do Promob alarga cerca de 1 px por px de altura até uns 40 px.
      const growth = (widest - first) / (depth - 3 || 1);
      if (widest < 26 || widest > 64 || depth < 9 || growth < .45 || growth > 2.2) continue;
      // A ponta entra na peça: do lado de dentro do traço a tinta continua, mais estreita que fora.
      const tip = runsAt(-(Math.round(stroke) + 2)).find(run => run[0] <= b && run[1] >= a);
      if (!tip || tip[1] - tip[0] + 1 >= first) continue;
      const at = (tip[0] + tip[1]) / 2, reach = depth + 24;
      found.push({ side, at, region: horizontal ? { x: Math.round(at - widest / 2), y: out < 0 ? edge - reach : edge, width: widest, height: reach }
        : { x: out < 0 ? edge - reach : edge, y: Math.round(at - widest / 2), width: reach, height: widest } });
    }
  }
  return found.length === 1 ? found[0] : null;
}
