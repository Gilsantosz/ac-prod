import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { pieceOutline } from './pieceOutline';

const geometry = triangles => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(triangles.flat(2), 3));
const total = outline => { const p = outline.getAttribute('position'); let sum = 0; for (let i = 0; i < p.count; i += 2) sum += Math.hypot(p.getX(i) - p.getX(i + 1), p.getY(i) - p.getY(i + 1), p.getZ(i) - p.getZ(i + 1)); return sum; };

describe('arestas da peça', () => {
  it('caixa: as 12 arestas, sem as diagonais', () => {
    expect(total(pieceOutline(new THREE.BoxGeometry(400, 200, 18)))).toBeCloseTo(4 * (400 + 200 + 18), 1);
  });
  it('não desenha a emenda entre triângulos desencontrados na mesma face', () => {
    // retângulo 100 × 60 partido em x = 40, com um vértice a mais no meio de um dos lados da emenda
    const face = geometry([
      [[0, 0, 0], [40, 0, 0], [40, 60, 0]], [[0, 0, 0], [40, 60, 0], [0, 60, 0]],
      [[40, 0, 0], [100, 0, 0], [40, 25, 0]], [[40, 25, 0], [100, 0, 0], [100, 60, 0]], [[40, 25, 0], [100, 60, 0], [40, 60, 0]],
    ]);
    expect(total(new THREE.EdgesGeometry(face))).toBeGreaterThan(400);
    expect(total(pieceOutline(face))).toBeCloseTo(320, 1);
  });
  it('mantém a quina quando a emenda desencontrada fica entre dois planos', () => {
    const fold = geometry([
      [[0, 0, 0], [40, 0, 0], [40, 60, 0]], [[0, 0, 0], [40, 60, 0], [0, 60, 0]],
      [[40, 0, 0], [40, 0, -50], [40, 25, 0]], [[40, 25, 0], [40, 0, -50], [40, 60, -50]], [[40, 25, 0], [40, 60, -50], [40, 60, 0]],
    ]);
    const p = pieceOutline(fold).getAttribute('position');
    let crease = 0; for (let i = 0; i < p.count; i += 2) if (p.getX(i) === 40 && p.getX(i + 1) === 40 && p.getZ(i) === 0 && p.getZ(i + 1) === 0) crease += Math.abs(p.getY(i) - p.getY(i + 1));
    expect(crease).toBeGreaterThanOrEqual(60);
  });
});
