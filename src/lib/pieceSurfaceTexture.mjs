// Deterministic surface generator used only when no authorised sample exists.
// Output pixels are tied to a physical tile size in millimetres, so a 6 mm or a
// 2180 mm panel shows the same grain scale. The result is always labelled as an
// approximation; it never replaces a registered supplier sample.

export const GENERATED_TILE_MM = 1200;
export const GENERATED_TILE_PX = 1024;

const hexToRgb = hex => {
  const value = /^#([\da-f]{6})$/i.exec(String(hex || ''));
  if (!value) return null;
  const n = parseInt(value[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const clamp = v => v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function seedOf(key) {
  let h = 2166136261;
  for (const c of String(key || 'material')) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function random(seed) {
  let s = seed || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1000000) / 1000000; };
}
// Periodic value noise: integer lattice wraps at `period`, so tiles join seamlessly.
function periodicNoise(rand, period) {
  const lattice = Array.from({ length: period }, () => rand());
  return x => {
    const i = Math.floor(x), f = x - i, a = lattice[((i % period) + period) % period], b = lattice[(((i + 1) % period) + period) % period];
    const t = (1 - Math.cos(f * Math.PI)) / 2;
    return a + (b - a) * t;
  };
}

/**
 * Wood: fibres and growth bands run along +U (texture X), the grain axis.
 * Plain: matte, low-contrast speckle without any invented grain.
 */
export function generateSurfaceTexture({ surface, colors, key, size = GENERATED_TILE_PX }) {
  const base = hexToRgb(colors?.base) || [195, 200, 205];
  const dark = hexToRgb(colors?.dark) || mix(base, [40, 25, 15], 0.22);
  const light = hexToRgb(colors?.light) || mix(base, [255, 245, 230], 0.18);
  const rand = random(seedOf(key));
  const data = new Uint8Array(size * size * 4);
  if (surface === 'wood') {
    // About 40 growth bands across 1200 mm, fibres every ~4.7 mm.
    const bands = periodicNoise(rand, 40), warpA = periodicNoise(rand, 3), warpB = periodicNoise(rand, 7), fibre = periodicNoise(rand, 256);
    // Short pores/flecks along the grain: period 64 along U, offset per row band (seamless).
    const pores = periodicNoise(rand, 64), poreRows = periodicNoise(rand, 512);
    const rowJitter = Array.from({ length: size }, () => rand());
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        // Growth bands vary across V and drift gently along U (flat-cut look, no sharp kinks).
        const drift = (warpA(u * 3) - 0.5) * 1.1 + (warpB(u * 7 + v * 7) - 0.5) * 0.35;
        const band = bands(v * 40 + drift);
        const stripe = Math.pow(Math.abs(Math.sin((v * 40 + drift) * Math.PI)), 8);
        const fine = (fibre(v * 256) - 0.5) * 0.5 + (rowJitter[y] - 0.5) * 0.18;
        const pore = Math.max(0, pores(u * 64 + Math.floor(v * 512) * 13) - 0.62) * 2.6 * poreRows(v * 512);
        const tone = Math.min(1, Math.max(0, 0.45 + (band - 0.5) * 0.7 + fine));
        let rgb = tone < 0.5 ? mix(dark, base, tone * 2) : mix(base, light, (tone - 0.5) * 2);
        rgb = mix(rgb, dark, Math.min(1, stripe * 0.5 + pore));
        const i = (y * size + x) * 4;
        data[i] = clamp(rgb[0]); data[i + 1] = clamp(rgb[1]); data[i + 2] = clamp(rgb[2]); data[i + 3] = 255;
      }
    }
  } else {
    for (let i = 0; i < size * size; i++) {
      const n = (rand() - 0.5) * 5;
      data[i * 4] = clamp(base[0] + n); data[i * 4 + 1] = clamp(base[1] + n); data[i * 4 + 2] = clamp(base[2] + n); data[i * 4 + 3] = 255;
    }
  }
  return { data, width: size, height: size, tileMm: [GENERATED_TILE_MM, GENERATED_TILE_MM], surface: surface === 'wood' ? 'wood' : 'plain' };
}

/** UVs are in millimetres; the texture repeats once per physical tile. */
export function generatedTextureMapping(grain, tileMm = [GENERATED_TILE_MM, GENERATED_TILE_MM]) {
  const angle = Number.isFinite(grain?.angle) ? grain.angle : 0;
  return { repeat: [1 / tileMm[0], 1 / tileMm[1]], rotation_radians: -angle * Math.PI / 180 };
}
