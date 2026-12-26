import * as THREE from 'three';
import { windowPath } from './pieceShape.mjs';

const outline = points => { const shape = new THREE.Shape(); shape.moveTo(...points[0]); points.slice(1).forEach(point => shape.lineTo(...point)); shape.closePath(); return shape; };

/** Chapa de uma camada, centrada na origem; `frame` abre a janela da moldura ou deixa só as tiras da volta. */
export function slabGeometryFor(layer, dimensions) {
  if (layer.strips) {
    // Réguas dentro dos canais: uma barra por canal, no comprimento da chapa.
    const half = layer.strip / 2, bars = layer.strips.map(y => outline([[0, y - half], [dimensions[0], y - half], [dimensions[0], y + half], [0, y + half]]));
    return new THREE.ExtrudeGeometry(bars, { depth: layer.thickness, bevelEnabled: false, steps: 1 }).translate(-dimensions[0] / 2, -dimensions[1] / 2, -layer.thickness / 2);
  }
  const size = layer.size || [dimensions[0], dimensions[1]], shape = outline([[0, 0], [size[0], 0], size, [0, size[1]]]);
  // Com `cells`, travessas da largura das tiras dividem o vão em partes iguais.
  const cells = layer.frame ? layer.cells || 1 : 0, step = cells ? (size[0] - layer.frame) / cells : 0;
  for (let i = 0; i < cells; i++) {
    const path = windowPath([step + layer.frame, size[1]], layer.frame, 1);
    if (path) shape.holes.push(new THREE.Path(path.map(([x, y]) => new THREE.Vector2(x + i * step, y))));
  }
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: layer.thickness, bevelEnabled: false, steps: 1 });
  return geometry.translate(-size[0] / 2, -size[1] / 2, -layer.thickness / 2);
}

const CANE_PITCH_MM = 12.7, CANE_PIXELS = 32;
/** Trama de palhinha: furo oitavado que se repete a cada 12,7 mm. */
function caneTexture() {
  const data = new Uint8Array(CANE_PIXELS * CANE_PIXELS * 4), middle = (CANE_PIXELS - 1) / 2;
  for (let y = 0; y < CANE_PIXELS; y++) for (let x = 0; x < CANE_PIXELS; x++) {
    const dx = Math.abs(x - middle), dy = Math.abs(y - middle), hole = Math.max(dx, dy, (dx + dy) * .74) < CANE_PIXELS * .29, strand = (x + y) % 5 === 0 || (x - y + 40) % 5 === 0, at = (y * CANE_PIXELS + x) * 4;
    data.set(strand ? [205, 178, 128, 255] : [233, 215, 172, 255], at); if (hole) data[at + 3] = 0;
  }
  const texture = new THREE.DataTexture(data, CANE_PIXELS, CANE_PIXELS, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.colorSpace = THREE.SRGBColorSpace; texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter; texture.generateMipmaps = true; texture.needsUpdate = true;
  return texture;
}

/** Palha, tecido ou vidro dentro da janela. É só aparência: não entra no volume nem no corte. */
export function buildInfill({ kind, rect: [x0, y0, x1, y1] }, [length, width, thickness], resources, textures) {
  const geometry = new THREE.PlaneGeometry(x1 - x0, y1 - y0), options = { side: THREE.DoubleSide, roughness: .85, metalness: 0 };
  if (kind === 'palha') { const map = caneTexture(); map.repeat.set((x1 - x0) / CANE_PITCH_MM, (y1 - y0) / CANE_PITCH_MM); textures.add(map); Object.assign(options, { map, alphaTest: .5 }); }
  else if (kind === 'vidro') Object.assign(options, { color: 0xa9c4cc, transparent: true, opacity: .35, depthWrite: false, roughness: .15 });
  else options.color = 0x9a9b9c;
  const material = new THREE.MeshStandardMaterial(options), mesh = new THREE.Mesh(geometry, material);
  mesh.position.set((x0 + x1 - length) / 2, (y0 + y1 - width) / 2, -thickness * .15); resources.push(geometry, material);
  return mesh;
}
