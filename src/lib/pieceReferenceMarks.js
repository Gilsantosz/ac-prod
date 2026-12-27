import * as THREE from 'three';

export const REFERENCE_COLORS = { handle: 0x7c3aed, hinge: 0x0369a1, alignment: 0xbe123c, grain: 0x92400e, trim: 0xc2410c };
const vector = p => new THREE.Vector3(...p);

/**
 * Referências da peça (faixa do puxador, lado das dobradiças, seta de alinhamento, veio) como
 * linhas e malhas simples. Não são usinagem: nada aqui entra no corte da peça.
 */
export function buildReferenceMarks(references, resources) {
  const group = new THREE.Group();
  const line = (points, color, { dashed = false, loop = false } = {}) => {
    const geometry = new THREE.BufferGeometry().setFromPoints((loop ? [...points, points[0]] : points).map(vector));
    const span = vector(points[0]).distanceTo(vector(points[1]));
    const material = dashed ? new THREE.LineDashedMaterial({ color, dashSize: span / 40, gapSize: span / 60, depthTest: false }) : new THREE.LineBasicMaterial({ color, depthTest: false });
    const object = new THREE.Line(geometry, material); if (dashed) object.computeLineDistances();
    object.renderOrder = 7; resources.push(geometry, material); group.add(object);
  };
  const solid = (geometry, color, opacity = 1) => {
    const material = new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthTest: opacity === 1, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geometry, material); mesh.renderOrder = 4; resources.push(geometry, material); group.add(mesh); return mesh;
  };
  const cone = (tip, towards, size, color) => {
    const direction = vector(towards).sub(vector(tip)).normalize(), mesh = solid(new THREE.ConeGeometry(size * .38, size, 20), color);
    // O cone nasce apontado para +Y: a ponta vai para `tip`.
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().negate()); mesh.position.copy(vector(tip)).addScaledVector(direction, size / 2); mesh.renderOrder = 6;
  };
  for (const reference of references) {
    const color = REFERENCE_COLORS[reference.tone];
    if (reference.kind === 'band') {
      const [a, b, c, d] = reference.corners, back = p => [p[0], p[1], p[2] - reference.depth];
      const quad = reference.outline ? () => {} : points => { const geometry = new THREE.BufferGeometry().setFromPoints([0, 1, 2, 0, 2, 3].map(i => vector(points[i]))); solid(geometry, color, .28); };
      quad([a, b, c, d].map(p => [p[0], p[1], p[2] + .3])); quad([a, b, back(b), back(a)]);
      line([a, b, c, d], color, { dashed: reference.dashed, loop: true });
    } else if (reference.kind === 'line') line(reference.points, color, { dashed: reference.dashed });
    else if (reference.kind === 'outline') line(reference.points, color, { dashed: true, loop: true });
    else if (reference.kind === 'arrow') { line(reference.points, color); line([reference.from, reference.to], color); cone(reference.to, reference.from, reference.size, color); }
    else if (reference.kind === 'grain') { const [a, b] = reference.points; line([a, b], color); cone(a, b, reference.size, color); cone(b, a, reference.size, color); }
  }
  return group;
}
