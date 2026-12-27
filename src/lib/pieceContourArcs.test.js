import { describe, expect, it } from 'vitest';
import { reconstructContour } from './pieceDrawingContour.mjs';
import { profileSegmentIssues, sampleProfileSegments } from './pieceProfilePath.mjs';

const arc = (cx, cy, r, from, to, n = 40) => Array.from({ length: n + 1 }, (_, i) => { const a = (from + (to - from) * i / n) * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
const area = p => Math.abs(p.reduce((sum, a, i) => { const b = p[(i + 1) % p.length]; return sum + a[0] * b[1] - b[0] * a[1]; }, 0) / 2);
/** Contorno em mm desenhado como no Promob: 740 px no lado maior, caneta de 11 px, preto e branco. */
function draw([length, width], outline, pen = 11) {
  const k = 740 / Math.max(length, width), pad = 60, w = Math.ceil(length * k + pad * 2), h = Math.ceil(width * k + pad * 2), mask = new Uint8Array(w * h), r = pen / 2;
  const points = outline.map(([x, y]) => [pad + x * k, pad + (width - y) * k]);
  points.forEach((a, i) => { const b = points[(i + 1) % points.length], dx = b[0] - a[0], dy = b[1] - a[1], size = dx * dx + dy * dy || 1;
    for (let y = Math.floor(Math.min(a[1], b[1]) - r); y <= Math.max(a[1], b[1]) + r; y++) for (let x = Math.floor(Math.min(a[0], b[0]) - r); x <= Math.max(a[0], b[0]) + r; x++) { const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / size)); if (Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) <= r) mask[y * w + x] = 1; } });
  return { width: w, height: h, mask };
}
const read = (dims, outline) => reconstructContour(draw(dims, outline), [...dims, 18]).profile;
const arcs = profile => profile.segments.filter(item => item.type === 'arc');

describe('arcos do contorno', () => {
  it.each([['tampo com 1 canto', [900, 500], 200], ['base estreita', [582, 170], 68], ['lateral alta', [700, 1500], 280]])('%s: um arco só, tangente, com o raio certo', (_, [l, w], r) => {
    const outline = [[0, 0], [l, 0], ...arc(l - r, w - r, r, 0, 90), [0, w]], profile = read([l, w], outline), pixel = Math.max(l, w) / 740;
    expect(arcs(profile)).toHaveLength(1); expect(arcs(profile)[0].tangent).toBe(true);
    expect(Math.abs(arcs(profile)[0].radius - r)).toBeLessThan(Math.max(2.5 * pixel, r * .03));
    expect(profileSegmentIssues(profile.segments)).toEqual([]);
    expect(area(sampleProfileSegments(profile.segments, .2)) / area(outline)).toBeCloseTo(1, 1);
  });

  it('dois cantos e ponta redonda', () => {
    const [l, w] = [900, 400], two = read([l, w], [[0, 0], ...arc(l - 120, 120, 120, -90, 0), ...arc(l - 120, w - 120, 120, 0, 90), [0, w]]), end = read([l, w], [[0, 0], ...arc(l - 200, 200, 200, -90, 90), [0, w]]);
    expect(arcs(two)).toHaveLength(2); for (const item of arcs(two)) expect(Math.abs(item.radius - 120)).toBeLessThan(4);
    expect(arcs(end)).toHaveLength(1); expect(Math.abs(arcs(end)[0].radius - 200)).toBeLessThan(4); expect(profileSegmentIssues(end.segments)).toEqual([]);
  });

  it('canto vivo, chanfro e L não viram curva', () => {
    for (const outline of [[[0, 0], [900, 0], [900, 500], [0, 500]], [[0, 0], [900, 0], [900, 300], [700, 500], [0, 500]], [[0, 0], [900, 0], [900, 200], [300, 200], [300, 500], [0, 500]], [[0, 0], [900, 0], [900, 250], [450, 500], [0, 500]]]) expect(arcs(read([900, 500], outline))).toEqual([]);
  });
});
