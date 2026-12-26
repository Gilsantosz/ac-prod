import * as THREE from 'three';

/**
 * Arestas visíveis da peça. O recorte do sólido deixa triângulos de tamanhos
 * diferentes encostados na mesma face plana; o EdgesGeometry desenha essa emenda
 * como se fosse aresta. Aqui a emenda entre dois triângulos no mesmo plano some
 * e fica só o que é canto de verdade.
 */
/** Superfícies que são curvas de verdade: a emenda entre duas facetas do mesmo material não é aresta. */
const SMOOTH_DEGREES = { 6: 12, 7: 25, 8: 46 }, CURVE = 8, JOIN_DEGREES = 12;
export function pieceOutline(geometry, angle = 1) {
  const position = geometry.getAttribute('position'), index = geometry.index, count = index ? index.count : position.count;
  geometry.computeBoundingBox();
  const size = geometry.boundingBox.getSize(new THREE.Vector3()), reach = Math.max(size.x, size.y, size.z) || 1, tolerance = reach * 2e-5, limit = Math.cos(angle * Math.PI / 180);
  const vertex = i => new THREE.Vector3().fromBufferAttribute(position, index ? index.getX(i) : i), key = v => `${Math.round(v.x / tolerance)},${Math.round(v.y / tolerance)},${Math.round(v.z / tolerance)}`;
  const materialAt = i => geometry.groups.find(group => i >= group.start && i < group.start + group.count)?.materialIndex;
  // Onde a curva encontra o lado reto em tangência a fita segue direto: também não há aresta.
  const degrees = (a, b) => a.material === b.material ? SMOOTH_DEGREES[a.material] || 0 : (a.material === CURVE && b.material < 4) || (b.material === CURVE && a.material < 4) ? JOIN_DEGREES : 0;
  const bend = (a, b) => degrees(a, b) ? Math.cos(Math.max(angle, degrees(a, b)) * Math.PI / 180) : limit, level = (a, b) => a.normal.dot(b.normal) > bend(a, b);
  const open = new Map(), points = [];
  for (let i = 0; i < count; i += 3) {
    const material = materialAt(i), corners = [vertex(i), vertex(i + 1), vertex(i + 2)], names = corners.map(key);
    if (names[0] === names[1] || names[1] === names[2] || names[2] === names[0]) continue;
    const normal = corners[1].clone().sub(corners[0]).cross(corners[2].clone().sub(corners[0])).normalize();
    for (let e = 0; e < 3; e++) {
      const a = corners[e], b = corners[(e + 1) % 3], twin = `${names[(e + 1) % 3]}|${names[e]}`, match = open.get(twin);
      if (match) { if (!level(match, { normal, material })) points.push(a, b); open.delete(twin); }
      else open.set(`${names[e]}|${names[(e + 1) % 3]}`, { a, b, normal, material });
    }
  }
  const loose = [...open.values()];
  if (loose.length > 3000) return new THREE.EdgesGeometry(geometry, angle);
  for (const edge of loose) {
    const along = edge.b.clone().sub(edge.a), length = along.length(); along.divideScalar(length || 1);
    const off = p => { const d = p.clone().sub(edge.a), t = d.dot(along); return { t, gap: d.addScaledVector(along, -t).length() }; };
    // trechos em que a outra borda da emenda está no mesmo plano
    const seams = loose.filter(other => other !== edge && level(other, edge)).map(other => [off(other.a), off(other.b)])
      .filter(([from, to]) => from.gap < tolerance * 4 && to.gap < tolerance * 4 && from.t > to.t).map(([from, to]) => [Math.max(0, to.t), Math.min(length, from.t)]).filter(([from, to]) => to - from > tolerance).sort((p, q) => p[0] - q[0]);
    let cursor = 0;
    const keep = (from, to) => { if (to - from > tolerance * 4) points.push(edge.a.clone().addScaledVector(along, from), edge.a.clone().addScaledVector(along, to)); };
    for (const [from, to] of seams) { if (from > cursor) keep(cursor, from); cursor = Math.max(cursor, to); }
    keep(cursor, length);
  }
  return new THREE.BufferGeometry().setFromPoints(points);
}
