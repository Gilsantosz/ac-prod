import { describe, expect, it } from 'vitest';
import { GENERATED_TILE_MM, generateSurfaceTexture, generatedTextureMapping } from './pieceSurfaceTexture.mjs';

const average = (data, size, axis, index) => {
  let sum = 0;
  for (let k = 0; k < size; k++) { const x = axis === 'row' ? k : index, y = axis === 'row' ? index : k; sum += data[(y * size + x) * 4]; }
  return sum / size;
};

describe('generated surface', () => {
  it('is deterministic for the same pattern', () => {
    const a = generateSurfaceTexture({ surface: 'wood', colors: { base: '#c8a47c' }, key: 'ITAPUA EW', size: 64 });
    const b = generateSurfaceTexture({ surface: 'wood', colors: { base: '#c8a47c' }, key: 'ITAPUA EW', size: 64 });
    expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(true);
    expect(a.tileMm).toEqual([GENERATED_TILE_MM, GENERATED_TILE_MM]);
  });

  it('wood varies across V (bands) far more than along U (grain axis)', () => {
    const size = 128, { data } = generateSurfaceTexture({ surface: 'wood', colors: { base: '#c8a47c' }, key: 'x', size });
    const rows = Array.from({ length: size }, (_, y) => average(data, size, 'row', y));
    const columns = Array.from({ length: size }, (_, x) => average(data, size, 'column', x));
    const spread = values => Math.max(...values) - Math.min(...values);
    expect(spread(rows)).toBeGreaterThan(spread(columns) * 2);
  });

  it('plain surfaces stay within a few levels of the base colour', () => {
    const { data } = generateSurfaceTexture({ surface: 'plain', colors: { base: '#e9e5dc' }, key: 'off', size: 32 });
    for (let i = 0; i < data.length; i += 4) expect(Math.abs(data[i] - 0xe9)).toBeLessThanOrEqual(3);
  });

  it('maps at physical scale and rotates with the grain', () => {
    expect(generatedTextureMapping({ angle: 0 }).repeat).toEqual([1 / GENERATED_TILE_MM, 1 / GENERATED_TILE_MM]);
    expect(generatedTextureMapping({ angle: 90 }).rotation_radians).toBeCloseTo(-Math.PI / 2);
  });
});
