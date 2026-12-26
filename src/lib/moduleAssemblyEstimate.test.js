import { describe, expect, it } from 'vitest';
import { estimateModuleAssembly, moduleKeyFromRow, pieceRole, rotatedSize, rotationFor } from './moduleAssemblyEstimate.mjs';

let seq = 0;
const piece = (name, f, g, e) => ({ id: `p${++seq}`, traceability_code: String(90000000 + seq), pcp_import_batch_id: 'b', piece_name: name, width: f, height: g, thickness: e });
// Composition of the two reference modules of lot 15995 (codes are synthetic).
const cabinet = [
  piece('BASE INFERIOR 610X800X15X800MM ITAPUA EW ULTRA', 610, 800, 15), piece('BASE SUPERIOR 610X800X15X800MM ITAPUA EW ULTRA', 610, 800, 15),
  piece('FUNDO 2180X620X6X620MM ITAPUA EW ULTRA', 2180, 620, 6),
  piece('LATERAL ESQUERDA 2200X800X15X800MM ITAPUA EW ULTRA', 2200, 800, 15), piece('LATERAL DIREITA 2200X800X15X800MM ITAPUA EW ULTRA', 2200, 800, 15),
  ...[1, 2, 3].map(() => piece('PRATELEIRA FIXA VB54 610X712X15X712MM ITAPUA EW ULTRA', 610, 712, 15)),
  piece('TRAVESSA 610X80X15X80MM ITAPUA EW ULTRA', 610, 80, 15), piece('TRAVESSA 610X80X15X80MM ITAPUA EW ULTRA', 610, 80, 15),
];
const drawers = [
  piece('BASE INFERIOR 370X400X15X400MM OFF WHITE SUAVE', 370, 400, 15), piece('FUNDO 380X439X6X439MM OFF WHITE SUAVE', 380, 439, 6),
  piece('LATERAL ESQUERDA 450X400X15X400MM OFF WHITE SUAVE', 450, 400, 15), piece('LATERAL DIREITA 450X400X15X400MM OFF WHITE SUAVE', 450, 400, 15),
  piece('TRAVESSA MARANELLO BORDO 1 LONGO 47X400X18X400MM', 47, 400, 18), piece('TRAVESSA 370X80X15X80MM OFF WHITE SUAVE', 370, 80, 15),
  ...[1, 2].flatMap(() => [piece('FUNDO GAVETA 324.6X325X6X325MM', 324.6, 325, 6), piece('LATERAL ESQUERDA GAVETA 350X152X15X152MM', 350, 152, 15),
    piece('LATERAL DIREITA GAVETA 350X152X15X152MM', 350, 152, 15), piece('TRASEIRA GAVETA 314.6X151X15X151MM', 314.6, 151, 15), piece('CONTRA FRENTE GAVETA 314.6X151X15X151MM', 314.6, 151, 15)]),
];
const extent = part => {
  const local = [part.piece.width, part.piece.height, part.piece.thickness];
  const r = part.rotation.map(d => d * Math.PI / 180), [ca, sa, cb, sb, cc, sc] = [Math.cos(r[0]), Math.sin(r[0]), Math.cos(r[1]), Math.sin(r[1]), Math.cos(r[2]), Math.sin(r[2])];
  const m = [[cb * cc, -cb * sc, sb], [ca * sc + sa * sb * cc, ca * cc - sa * sb * sc, -sa * cb], [sa * sc - ca * sb * cc, sa * cc + ca * sb * sc, ca * cb]];
  return [0, 1, 2].map(row => [0, 1, 2].reduce((sum, col) => sum + Math.abs(m[row][col]) * local[col], 0));
};

describe('estimated module assembly from the CSV', () => {
  it('identifies the module by order and Promob item, never by the item alone', () => {
    const row = { raw_cells: Object.assign(Array(33).fill(''), { 1: 'JO - COZINH', 28: '147097', 31: '35575' }) };
    expect(moduleKeyFromRow({ pcp_import_batch_id: 'b' }, row)).toEqual({ batch_id: 'b', order: '147097', item: '35575', customer_context: 'JO - COZINH' });
    expect(moduleKeyFromRow({ pcp_import_batch_id: 'b' }, { raw_cells: Object.assign(Array(33).fill(''), { 28: '147097', 31: '0' }) })).toBeNull();
  });

  it('classifies roles by name and keeps drawer parts apart from the carcass', () => {
    expect(pieceRole('LATERAL ESQUERDA GAVETA 350X152X15')).toBe('drawer-left');
    expect(pieceRole('LATERAL ESQUERDA 2200X800X15')).toBe('left');
    expect(pieceRole('FUNDO GAVETA 324.6X325X6')).toBe('drawer-bottom');
    expect(pieceRole('TRAVESSA MARANELLO BORDO 1 LONGO')).toBeNull();
  });

  it('maps local axes with right-angle rotations', () => {
    for (const [a, b] of [['x', 'y'], ['y', 'z'], ['x', 'z'], ['z', 'y'], ['z', 'x'], ['y', 'x']]) {
      const ext = extent({ piece: { width: 100, height: 10, thickness: 1 }, rotation: rotationFor(a, b) });
      expect(Math.round(ext['xyz'.indexOf(a)])).toBe(100);
      expect(Math.round(ext['xyz'.indexOf(b)])).toBe(10);
    }
  });

  it('turns the requested face outwards without changing the box', () => {
    expect(rotationFor('y', 'x', '+z')).not.toEqual(rotationFor('y', 'x', '-z'));
    for (const normal of ['+z', '-z']) expect(rotatedSize([700, 400, 18], rotationFor('y', 'x', normal)).map(Math.round)).toEqual([400, 700, 18]);
  });

  it('kitchen cabinet: 10 parts inside a 640 × 2200 × 800 mm box', () => {
    const result = estimateModuleAssembly(cabinet);
    expect(result.box).toEqual({ width: 640, height: 2200, depth: 800, thickness: 15 });
    expect(result.placed).toBe(10);
    expect(result.unplaced).toBe(0);
    for (const part of result.parts) {
      const ext = extent(part);
      [[-320, 320], [0, 2200], [-400, 400]].forEach(([min, max], axis) => {
        expect(part.position[axis] - ext[axis] / 2).toBeGreaterThanOrEqual(min - 0.01);
        expect(part.position[axis] + ext[axis] / 2).toBeLessThanOrEqual(max + 0.01);
      });
    }
    const back = result.parts.find(p => /Fundo/.test(p.location));
    expect(extent(back).map(Math.round)).toEqual([620, 2180, 6]);
  });

  it('drawer unit: carcass plus two stacked drawer boxes; unknown parts stay outside', () => {
    const result = estimateModuleAssembly(drawers);
    expect(result.parts.filter(p => /Gaveta 1 de 2/.test(p.location))).toHaveLength(5);
    expect(result.parts.filter(p => /Gaveta 2 de 2/.test(p.location))).toHaveLength(5);
    const firstBox = result.parts.find(p => p.location === 'Gaveta 1 de 2 · lateral esquerda'), secondBox = result.parts.find(p => p.location === 'Gaveta 2 de 2 · lateral esquerda');
    expect(secondBox.position[1]).toBeGreaterThan(firstBox.position[1] + 151);
    const outside = result.parts.filter(p => !p.estimated);
    expect(outside.map(p => p.piece.piece_name)).toEqual(['TRAVESSA MARANELLO BORDO 1 LONGO 47X400X18X400MM']);
    expect(outside[0].position[0]).toBeGreaterThan(result.box.width / 2);
  });

  it('refuses to estimate without side panels', () => {
    expect(estimateModuleAssembly([piece('PORTA 700X400X18', 700, 400, 18)])).toMatchObject({ parts: [], unplaced: 1 });
  });
});
