/**
 * Arcos do contorno lidos do desenho em pixels. O traço vem serrilhado: três pontos não bastam para
 * achar o raio. Aqui o arco é ajustado por mínimos quadrados em todos os pontos da borda e, quando os
 * dois lados vizinhos são retos, sai tangente a eles (canto arredondado de tampo, base ou lateral).
 */
const MAX_SAMPLES = 160, MIN_SWEEP = Math.PI / 8, MAX_SWEEP = Math.PI * 1.6;
/** Quantos tocos ignorar antes e depois da curva, do maior alcance para o menor. */
const SKIPS = [[2, 2], [2, 1], [1, 2], [1, 1], [2, 0], [0, 2], [1, 0], [0, 1], [0, 0]];
const area = points => points.reduce((sum, p, i) => { const q = points[(i + 1) % points.length]; return sum + p[0] * q[1] - p[1] * q[0]; }, 0);
const minus = (p, q) => [p[0] - q[0], p[1] - q[1]], dot = (p, q) => p[0] * q[0] + p[1] * q[1], cross = (p, q) => p[0] * q[1] - p[1] * q[0], size = p => Math.hypot(p[0], p[1]);
const unit = p => { const n = size(p) || 1; return [p[0] / n, p[1] / n]; }, along = (p, d, t) => [p[0] + d[0] * t, p[1] + d[1] * t];

/** Meios dos degraus da borda (o meio erra menos que a quina), no sentido do contorno `path`. */
export function borderSamples(outline, path, pitch) {
  const ring = area(outline) * area(path) < 0 ? [...outline].reverse() : outline, out = [];
  ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length], n = Math.min(4096, Math.max(1, Math.round(size(minus(b, a)) / pitch))); for (let k = 0; k < n; k++) out.push([a[0] + (b[0] - a[0]) * (k + .5) / n, a[1] + (b[1] - a[1]) * (k + .5) / n]); });
  return out;
}
const residualOf = (points, center, radius) => points.reduce((worst, p) => Math.max(worst, Math.abs(size(minus(p, center)) - radius)), 0);

/** Circunferência que passa pelas duas pontas e melhor acompanha os pontos entre elas. */
function throughEnds(a, c, points) {
  const half = size(minus(c, a)) / 2; if (half < 1e-6 || points.length < 5) return null;
  const middle = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], d = unit(minus(c, a)), n = [-d[1], d[0]];
  let top = 0, bottom = 0, lift = 0;
  for (const p of points) { const q = minus(p, middle), u = dot(q, d), v = dot(q, n); top += v * (u * u + v * v - half * half); bottom += 2 * v * v; lift += v; }
  if (bottom < 1e-9) return null;
  const s = top / bottom, radius = Math.hypot(half, s), minor = 2 * Math.asin(Math.min(1, half / radius));
  return { center: along(middle, n, s), radius, clockwise: lift > 0, sweep: s * lift > 0 ? 2 * Math.PI - minor : minor };
}

/** Arco tangente aos dois lados retos vizinhos: um só número (raio ou posição) a descobrir. */
function tangentTo(before, after, points) {
  const p = unit(minus(before.to, before.from)), q = unit(minus(after.to, after.from)), turn = Math.atan2(cross(p, q), dot(p, q));
  let sign = Math.sign(cross(p, q)) || 1;
  const left = side => [-side[1], side[0]], error = (center, radius) => points.reduce((sum, x) => sum + (size(minus(x, center)) - radius) ** 2, 0);
  let at, low, high;
  if (Math.abs(Math.abs(turn) - Math.PI) < .03) {
    // Ponta redonda: os lados são paralelos e o raio é a metade da distância entre eles.
    const gap = cross(p, minus(after.from, before.to)), radius = Math.abs(gap) / 2, base = along(before.to, left(p), gap / 2);
    if (radius < 1e-3) return null;
    sign = Math.sign(gap);
    at = t => ({ center: along(base, p, t), radius }); low = -2 * radius; high = 2 * radius;
  } else {
    if (Math.abs(turn) < MIN_SWEEP || Math.abs(turn) > 2.8) return null;
    const t = cross(minus(after.from, before.from), q) / cross(p, q), corner = along(before.from, p, t), reach = Math.tan(Math.abs(turn) / 2);
    at = radius => ({ center: along(along(corner, p, -radius * reach), left(p), sign * radius), radius });
    low = 1e-3; high = Math.max(...points.map(x => size(minus(x, corner)))) * 6;
  }
  for (let i = 0; i < 60; i++) { const a = low + (high - low) * .382, b = low + (high - low) * .618, A = at(a), B = at(b); if (error(A.center, A.radius) < error(B.center, B.radius)) high = b; else low = a; }
  const { center, radius } = at((low + high) / 2), foot = (line, d) => along(center, unit(minus(along(line, d, dot(minus(center, line), d)), center)), radius);
  const from = foot(before.from, p), to = foot(after.from, q);
  return { center, radius, from, to, clockwise: sign < 0, back: dot(minus(from, before.from), p), ahead: dot(minus(after.to, to), q) };
}

/**
 * @param {number[][]} path contorno simplificado (mm)
 * @param {number[][]} samples pontos de `borderSamples`
 * @param {number} pixel tamanho do pixel em mm
 * @param {(path:number[][])=>object[]} fallback ajuste antigo, para o que não for curva clara
 */
export function fitContourArcs(path, samples, pixel, fallback) {
  const n = path.length, tolerance = pixel * 1.25, count = samples.length;
  const nearest = path.map(p => { let best = 0, gap = Infinity; samples.forEach((x, i) => { const d = (x[0] - p[0]) ** 2 + (x[1] - p[1]) ** 2; if (d < gap) { gap = d; best = i; } }); return best; });
  const between = (i, j) => { const a = nearest[i % n], b = nearest[j % n], length = (b - a + count) % count; const total = Math.max(0, length - 1), kept = Math.min(total, MAX_SAMPLES);
    return Array.from({ length: kept }, (_, k) => samples[(a + 1 + Math.floor((k + .5) * total / kept)) % count]); };
  const lengthOf = i => size(minus(path[(i + 1) % n], path[i % n])), longest = Array.from({ length: n }, (_, i) => i).sort((a, b) => lengthOf(b) - lengthOf(a))[0];
  // Começa no fim do lado mais comprido: assim nenhum arco fica partido no começo da lista.
  const runs = [], first = (longest + 1) % n;
  for (let i = 0; i < n;) {
    let best = null;
    for (let j = i + 3; j <= n; j++) {
      const a = path[(first + i) % n], c = path[(first + j) % n], points = between(first + i, first + j), arc = throughEnds(a, c, points);
      if (!arc || arc.sweep < MIN_SWEEP || arc.sweep > MAX_SWEEP || arc.radius < pixel * 8) continue;
      // Pontos demais fora do arco: a corda deste lado reto não faz parte da curva.
      if (residualOf(points, arc.center, arc.radius) > tolerance) continue;
      if (Array.from({ length: j - i }, (_, k) => lengthOf(first + i + k)).some(side => side > 2 * Math.sqrt(2 * arc.radius * tolerance * 1.6))) continue;
      best = { ...arc, end: j };
    }
    if (best) { runs.push({ i, ...best }); i = best.end; } else i++;
  }
  if (!runs.length) return fallback(path);
  const points = Array.from({ length: n + 1 }, (_, k) => path[(first + k) % n]), segments = [];
  for (let i = 0; i < n;) {
    const run = runs.find(item => item.i === i), end = run?.end || i + 1;
    segments.push({ start: i, end, ...(run ? { type: 'arc', center: run.center, radius: run.radius, clockwise: run.clockwise, estimated: true } : { type: 'line' }), from: points[i], to: points[end] }); i = end;
  }
  const residuals = new Map();
  for (const item of segments.filter(segment => segment.type === 'arc')) {
    residuals.set(item, residualOf(between(first + item.start, first + item.end), item.center, item.radius));
    // O serrilhado às vezes deixa um toco de reta entre a curva e o lado: ele só entra na curva se o
    // arco tangente continuar passando por todos os pontos.
    for (const [back, ahead] of SKIPS) {
      const at = segments.indexOf(item), before = segments[at - 1 - back], after = segments[at + 1 + ahead];
      if (before?.type !== 'line' || after?.type !== 'line') continue;
      const stubs = [...segments.slice(at - back, at), ...segments.slice(at + 1, at + 1 + ahead)];
      if (stubs.some(stub => size(minus(stub.to, stub.from)) > item.radius * .8)) continue;
      const used = between(first + before.end, first + after.start), arc = tangentTo(before, after, used);
      if (!arc || arc.clockwise !== item.clockwise || arc.back < 1e-3 || arc.ahead < 1e-3) continue;
      const residual = residualOf(used, arc.center, arc.radius);
      if (residual > tolerance * 1.2) continue;
      Object.assign(item, { from: arc.from, to: arc.to, center: arc.center, radius: arc.radius, tangent: true, start: before.end, end: after.start });
      residuals.set(item, residual); before.to = arc.from; after.from = arc.to;
      for (const stub of stubs) segments.splice(segments.indexOf(stub), 1);
      break;
    }
  }
  return segments.map(item => {
    const segment = { type: item.type, from: item.from, to: item.to };
    return item.type === 'line' ? segment : { ...segment, center: item.center, radius: item.radius, clockwise: item.clockwise, tangent: Boolean(item.tangent), estimated: true, residual_mm: residuals.get(item) };
  });
}
