const finitePoint = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Explicit circular arcs remain arcs; raster arcs carry estimated=true and their fit residual. */
export function profileSegmentIssues(segments) {
  if (!Array.isArray(segments) || !segments.length || segments.length > 128) return ['Contorno precisa de 1 a 128 linhas/arcos.'];
  const issues = [];
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i], next = segments[(i + 1) % segments.length];
    if (!finitePoint(s?.from) || !finitePoint(s?.to) || !finitePoint(next?.from)) { issues.push('Extremidade de segmento inválida.'); continue; }
    if (distance(s.to, next.from) > 1e-5) issues.push('Contorno com descontinuidade entre segmentos.');
    if (s.type === 'arc') {
      if (!finitePoint(s.center) || !(s.radius > 0) || !Number.isFinite(s.radius) || typeof s.clockwise !== 'boolean') { issues.push('Centro, raio ou sentido do arco ausente.'); continue; }
      if (Math.abs(distance(s.from, s.center) - s.radius) > 1e-4 || Math.abs(distance(s.to, s.center) - s.radius) > 1e-4) issues.push('Raio do arco não coincide com suas extremidades.');
    } else if (s.type !== 'line' || distance(s.from, s.to) < 1e-8) issues.push('Linha de contorno inválida.');
  }
  return [...new Set(issues)];
}
export function arcSweep(segment) {
  const start = Math.atan2(segment.from[1] - segment.center[1], segment.from[0] - segment.center[0]);
  const end = Math.atan2(segment.to[1] - segment.center[1], segment.to[0] - segment.center[0]);
  let sweep = end - start;
  if (segment.clockwise && sweep >= 0) sweep -= Math.PI * 2;
  if (!segment.clockwise && sweep <= 0) sweep += Math.PI * 2;
  return { start, sweep };
}
export function sampleProfileSegments(segments, chordErrorMm = .1) {
  if (profileSegmentIssues(segments).length) return null;
  const points = [];
  for (const segment of segments) {
    points.push(segment.from);
    if (segment.type !== 'arc') continue;
    const { start, sweep } = arcSweep(segment);
    const step = 2 * Math.acos(Math.max(-1, 1 - Math.max(.001, chordErrorMm) / segment.radius));
    const n = Math.max(2, Math.min(256, Math.ceil(Math.abs(sweep) / step)));
    for (let i = 1; i < n; i++) points.push([segment.center[0] + segment.radius * Math.cos(start + sweep * i / n), segment.center[1] + segment.radius * Math.sin(start + sweep * i / n)]);
    if (points.length > 2048) return null;
  }
  return points;
}
