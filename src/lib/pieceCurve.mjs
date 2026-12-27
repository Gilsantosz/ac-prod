/**
 * Trechos curvos do contorno (canto arredondado, ponta redonda, círculo). A fita também corre pela
 * curva, mas a coladeira reta não alcança: por isso a peça entra como especial e passa pela marcenaria.
 */
export const CURVE_MIN_RADIUS_MM = 10;
const MAX_TURN = 40 * Math.PI / 180, MIN_TURN = .02 * Math.PI / 180;
const unit = ([x, y]) => { const size = Math.hypot(x, y) || 1; return [x / size, y / size]; };

/**
 * @param {number[][]} outline contorno fechado, em mm
 * @returns {{a:number[],b:number[],na:number[],nb:number[]}[]} lados que pertencem a uma curva, com a
 *   normal suave em cada ponta (é ela que tira a aparência de facetas).
 */
export function curvedEdges(outline, minRadius = CURVE_MIN_RADIUS_MM) {
  const ring = (outline || []).filter((p, i, all) => { const q = all[(i + all.length - 1) % all.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; }), n = ring.length;
  if (n < 5) return [];
  const area = ring.reduce((sum, p, i) => { const q = ring[(i + 1) % n]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0), side = area >= 0 ? 1 : -1;
  const edges = ring.map((a, i) => { const b = ring[(i + 1) % n], d = unit([b[0] - a[0], b[1] - a[1]]); return { a, b, d, length: Math.hypot(b[0] - a[0], b[1] - a[1]), normal: [side * d[1], -side * d[0]] }; });
  // Giro em cada vértice i: do lado i-1 para o lado i.
  const turns = edges.map((edge, i) => { const p = edges[(i + n - 1) % n].d, q = edge.d; return Math.atan2(p[0] * q[1] - p[1] * q[0], p[0] * q[0] + p[1] * q[1]); });
  const soft = turns.map(turn => Math.abs(turn) > MIN_TURN && Math.abs(turn) <= MAX_TURN ? Math.sign(turn) : 0);
  // Um lado é de curva quando os dois vértices dele giram pouco e para o mesmo lado, e um vizinho também.
  const inner = edges.map((_, i) => soft[i] !== 0 && soft[i] === soft[(i + 1) % n]);
  const radius = i => edges[i].length / (2 * Math.sin(Math.min(Math.abs(turns[i]), Math.abs(turns[(i + 1) % n])) || 1e-9) || 1e-9);
  const curved = i => inner[i] && (inner[(i + 1) % n] || inner[(i + n - 1) % n]);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (!curved(i)) continue;
    const before = (i + n - 1) % n, after = (i + 1) % n, turn = Math.max(Math.abs(turns[i]), Math.abs(turns[after]));
    if (edges[i].length / turn < minRadius) continue;
    // No fim da curva a normal é a do lado reto vizinho, se ele for tangente; senão, a do próprio lado.
    const join = (other, at) => curved(other) ? unit([edges[i].normal[0] + edges[other].normal[0], edges[i].normal[1] + edges[other].normal[1]])
      : Math.abs(turns[at]) < turn * 1.2 ? edges[other].normal : edges[i].normal;
    out.push({ a: edges[i].a, b: edges[i].b, na: join(before, i), nb: join(after, after), radius: radius(i) });
  }
  return out;
}

/** Raios das curvas lidas do desenho, em mm inteiros, sem repetir. */
export const curveRadii = profile => [...new Set((profile?.segments || []).filter(item => item?.type === 'arc' && item.radius >= CURVE_MIN_RADIUS_MM).map(item => Math.round(item.radius)))].sort((a, b) => a - b);

/** O contorno lido do desenho tem curva de verdade? Aceita arcos (`segments`) ou só os pontos (`path`). */
export function hasCurvedProfile(profile, minRadius = CURVE_MIN_RADIUS_MM) {
  if (Array.isArray(profile?.segments)) return profile.segments.some(item => item?.type === 'arc' && item.radius >= minRadius);
  return curvedEdges(profile?.path, minRadius).length > 0;
}
