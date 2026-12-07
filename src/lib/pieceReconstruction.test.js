import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { decodeMonoBmp } from './pcpDiagram.mjs';
import { reconstructDrawing } from './pieceDrawingHoles.mjs';
import { pieceToPixel, pixelToPiece, detectFrameEdgeMarks, rectangularDrawingFrame, separateEdgeMarks } from './pieceDrawingContour.mjs';
import { buildPieceTechnicalGeometry } from './pieceTechnicalGeometry';
import { cases, rasterCase, reference } from '../../tests/fixtures/piece-reconstruction/cases.mjs';
const ray = (geometry, dimensions, x,y) => {
 const materials=Array.from({length:7},()=>new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));const mesh=new THREE.Mesh(geometry,materials);mesh.updateMatrixWorld(true);
 const hit=new THREE.Raycaster(new THREE.Vector3(x-dimensions[0]/2,y-dimensions[1]/2,100),new THREE.Vector3(0,0,-1)).intersectObject(mesh)[0];materials.forEach(m=>m.dispose());return hit?.point.z;
};
const pieceFor = (dimensions,drawing) => ({length:dimensions[0],width:dimensions[1],thickness:dimensions[2],drawing_reconstruction:drawing});
describe('drawing reconstruction against measured sources',()=>{
 for (const item of cases) it(`reconstructs ${item.name} and preserves dimensions and uncertainty`,()=>{
  const drawing=reconstructDrawing(rasterCase(item),null,item.dimensions);
  expect(drawing.calibration.status,JSON.stringify(drawing.calibration)).toBe('candidate');
  expect(drawing.profile.path.length).toBeGreaterThanOrEqual(4);
  const result=buildPieceTechnicalGeometry(pieceFor(item.dimensions,drawing),item.reference);
  expect(result.issues).toEqual([]);expect(result.profileSource).toBe('drawing');expect(result.appliedOperationIds).toContain('drawing-outline');
  expect(result.geometry.boundingBox.getSize(new THREE.Vector3()).toArray()).toEqual(item.dimensions);
  if(item.name==='em-l') {expect(ray(result.geometry,item.dimensions,160,100)).toBeUndefined();expect(ray(result.geometry,item.dimensions,40,100)).toBe(9);}
  if(item.name==='curva') {expect(ray(result.geometry,item.dimensions,2,2)).toBeUndefined();expect(drawing.profile.segments.some(s=>s.type==='arc')).toBe(true);}
  if(item.name==='entalhe-perimetro') {
    expect(ray(result.geometry,item.dimensions,120,100)).toBeUndefined();
    expect(ray(result.geometry,item.dimensions,120,74)).toBeCloseTo(9,6);
    expect(ray(result.geometry,item.dimensions,120,77)).toBeUndefined();
  }
  if(item.name==='rasgo-aberto') {expect(ray(result.geometry,item.dimensions,5,80)).toBeUndefined();expect(ray(result.geometry,item.dimensions,130,80)).toBe(9);}
  if(item.name==='cego-passante') {expect(ray(result.geometry,item.dimensions,40,50)).toBeCloseTo(3,5);expect(ray(result.geometry,item.dimensions,150,80)).toBeUndefined();}
  if(item.name==='vinco') {expect(ray(result.geometry,item.dimensions,70,40)).toBeCloseTo(7,5);expect(ray(result.geometry,item.dimensions,70,39)).toBeCloseTo(8,5);expect(drawing.annotations.some(a=>a.type==='linear_mark')).toBe(true);}
  if(item.name==='rasgo-diagonal') {expect(ray(result.geometry,item.dimensions,95,57.5)).toBeCloseTo(4,5);expect(ray(result.geometry,item.dimensions,27,30)).toBeCloseTo(4,5);expect(ray(result.geometry,item.dimensions,24,30)).toBe(9);expect(drawing.annotations.some(a=>a.type==='pocket')).toBe(true);}
  if(item.name==='rebaixo') {expect(ray(result.geometry,item.dimensions,90,45)).toBeCloseTo(5,5);expect(drawing.annotations.some(a=>a.type==='pocket')).toBe(true);}
  if(item.rotated) {expect(drawing.calibration.rotation_degrees).toBe(90);for(const [x,y] of item.circles) expect(Math.min(...drawing.holes.map(h=>Math.hypot(h.x-x,h.y-y)))).toBeLessThan(drawing.uncertainty_mm);}
  result.geometry.dispose();
 });
 it('keeps different hole positions for two similar parts and refuses dimensions from another row',()=>{
  const [a,b]=cases.slice(-2).map(item=>reconstructDrawing(rasterCase(item),null,item.dimensions));
  expect(a.holes.map(h=>[h.x,h.y])).not.toEqual(b.holes.map(h=>[h.x,h.y]));
  const conflict=reconstructDrawing(rasterCase(cases[0]),['','','','','','210','120','18'],[200,120,18]);
  expect(conflict.profile).toBeNull();expect(conflict.calibration.dimension_conflicts[0]).toMatchObject({pcp_mm:210,registered_mm:200});
 });
 it('round-trips all four rotations without silently mirroring face B',()=>{
  for(const rotation_degrees of [0,90,180,270]){const calibration={source_region:{x:35,y:35,width:400,height:240},dimensions_mm:[200,120,18],rotation_degrees};const p=[47,83];const q=pixelToPiece(pieceToPixel(p,calibration),calibration);expect(q[0]).toBeCloseTo(p[0],8);expect(q[1]).toBeCloseTo(p[1],8);}
 });
 it('keeps an oblique isolated trace pending until a section and depth are supplied',()=>{
  const item={...cases.find(c=>c.name==='vinco'),lines:[[[30,30],[160,85]]]};
  const drawing=reconstructDrawing(rasterCase(item),null,item.dimensions),mark=drawing.annotations.find(a=>a.type==='linear_mark');
  expect(mark).toBeDefined();expect(mark.pending_parameters).toContain('section');expect(mark.depth).toBeNull();
  expect(Math.abs((mark.path[1][1]-mark.path[0][1])/(mark.path[1][0]-mark.path[0][0]))).toBeCloseTo(55/130,2);
 });
 it('gives a conferred profile priority over raster and keeps the profile when another operation is pending',()=>{
  const drawing=reconstructDrawing(rasterCase(cases[0]),null,cases[0].dimensions);
  const profile={id:'confirmed-profile',type:'profile',face:'A',purpose:'final_outline',path:[[0,0],[200,0],[200,100],[0,120]],state:'validated',source:'Desenho cotado',confirmed:{profile:true,path:true,face:true}};
  const result=buildPieceTechnicalGeometry(pieceFor(cases[0].dimensions,drawing),reference([profile,{id:'missing',type:'hole',face:'A',x:50,y:50,depth:null}]));
  expect(result.appliedOperationIds).toEqual(['confirmed-profile']);expect(result.profileSource).toBe('validated');result.geometry.dispose();
 });
 it('uses the real lateral BMP: six distinct marks, unequal spacings and a lower-edge slot',()=>{
  const bytes=readFileSync('tests/fixtures/piece-reconstruction/10139376.bmp');
  expect(createHash('sha256').update(bytes).digest('hex')).toBe('215559c13766b2a9f0be83d4aff5ff0acd8c9aaa1204f4d05631f53e8bcd96a7');
  const image=decodeMonoBmp(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length)),r=reconstructDrawing(image,null,[350,152,15]);
  expect(r.holes).toHaveLength(6);expect(r.holes.every(h=>h.diameter===null&&h.depth===null)).toBe(true);
  const left=r.holes.filter(h=>h.x<30).sort((a,b)=>a.y-b.y);
  expect(left.map(h=>h.y)).toEqual(expect.arrayContaining([expect.closeTo(37,0),expect.closeTo(100,0),expect.closeTo(132,0)]));
  const slot=r.annotations.find(a=>a.type==='slot');expect(slot.y).toBeCloseTo(13,0);expect(slot.width).toBeNull();
  expect(r.profile.path).toHaveLength(4);expect(r.uncertainty_mm).toBeLessThan(4);
  // "<< >>" no meio da peça: veio ao longo do comprimento (F = 350), e as setas não viram marca.
  expect(r.grain).toMatchObject({state:'source',mode:'longitudinal',angle:0,axis:'F',glyphs:'<< >>'});
  expect(r.annotations).toHaveLength(7);
 });
 it('uses the real back-panel BMP, preserving its rectangular outline and annotations',()=>{
  const bytes=readFileSync('tests/fixtures/piece-reconstruction/10138495.bmp');
  const r=reconstructDrawing(decodeMonoBmp(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length)),null,[2180,620,6]);
  expect(r.profile.path).toHaveLength(4);expect(r.annotations).toEqual([]);expect(r.calibration.clipped_stroke).toBe(true);
  expect(r.grain).toMatchObject({mode:'longitudinal',glyphs:'<< >>'});
  const built=buildPieceTechnicalGeometry(pieceFor([2180,620,6],r));expect(built.appliedOperationIds).toEqual(['drawing-outline']);built.geometry.dispose();
 });
});

// Furos de topo: meias-luas desenhadas coladas na fita (peça 10223109, lateral 400x420x15).
// Antes, entravam no contorno como entalhes e o 3D escavava a borda em pontos errados.
const ringFrame = ({ width = 420, height = 300, band = 7, marks = [], tips = [], bars = [] }) => {
  const pad = 20, w = width + 2 * pad, h = height + 2 * pad, mask = new Uint8Array(w * h);
  const paint = (x, y) => { if (x >= 0 && y >= 0 && x < w && y < h) mask[y * w + x] = 1; };
  for (let y = pad; y < pad + height; y++) for (let x = pad; x < pad + width; x++) if (x < pad + band || x >= pad + width - band || y < pad + band || y >= pad + height - band) paint(x, y);
  const innerTop = pad + band, innerBottom = pad + height - band - 1;
  for (const { cx, r, hollow, edge } of marks) for (let y = -r - 2; y <= r + 2; y++) for (let x = -r - 2; x <= r + 2; x++) {
    const d = Math.hypot(x, y), py = edge === 'top' ? innerTop + y : innerBottom - y;
    if ((edge === 'top' ? y >= 0 : y >= 0) && (hollow ? d <= r && d >= r - 3 : d <= r)) paint(pad + cx + x, py);
  }
  for (const { cx, size } of tips) for (let y = 0; y < size; y++) for (let x = -(size - y); x <= size - y; x++) paint(pad + cx + x, innerTop + y);
  for (const { cx, bw, depth } of bars) for (let y = 0; y < depth; y++) for (let x = 0; x < bw; x++) paint(pad + cx + x, innerTop + y);
  return { width: w, height: h, mask };
};
describe('furos de topo na moldura', () => {
  it('reads the real-resolution lateral: six pending edge holes, rectangular outline', () => {
    const bytes = readFileSync('tests/fixtures/piece-reconstruction/10223109.bmp');
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('bf523065896bb657285b48070132aad16ad3fbf15e891386328a9a483c55ac63');
    const r = reconstructDrawing(decodeMonoBmp(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)), null, [400, 420, 15]);
    expect(r.profile.path).toHaveLength(4);
    const edge = r.annotations.filter(a => a.source.kind === 'raster_edge_mark');
    expect(edge).toHaveLength(6);
    expect(r.holes).toHaveLength(0);
    for (const side of ['X-', 'X+']) {
      const marks = edge.filter(a => a.face === side).sort((a, b) => a.x - b.x);
      expect(marks.map(a => a.x)).toEqual([expect.closeTo(37, -1), expect.closeTo(210, -1), expect.closeTo(383, -1)]);
    }
    expect(edge.every(a => a.type === 'hole' && a.state === 'pending' && a.diameter === null && a.depth === null && a.through === null)).toBe(true);
    expect(edge.every(a => a.y === 7.5)).toBe(true);
    // Desenho girado (420 na horizontal): "^^ vv" na vertical da imagem é o comprimento F = 400.
    expect(r.calibration.rotation_degrees).toBe(90);
    expect(r.grain).toMatchObject({ mode: 'longitudinal', axis: 'F', glyphs: '^^ vv' });
    // Marca pendente nunca é escavada: o modelo continua uma chapa retangular inteira.
    const built = buildPieceTechnicalGeometry(pieceFor([400, 420, 15], r));
    expect(built.appliedOperationIds).toEqual(['drawing-outline']);
    built.geometry.dispose();
  });
  it('lê as setas do veio e não confunde com o "A" da face de alinhamento nem com triângulo cheio', () => {
    // Glifos de 16 px desenhados com traço de 3 px: chevrons, letra A e seta cheia.
    const glyph = (image, kind, ox, oy, size = 16) => {
      const line = (x0, y0, x1, y1) => { for (let t = 0; t <= 1; t += 1 / 64) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = Math.round(ox + x0 + (x1 - x0) * t) + dx, y = Math.round(oy + y0 + (y1 - y0) * t) + dy; image.mask[y * image.width + x] = 1; } };
      const s = size - 1, m = s / 2;
      if (kind === '<') { line(0, m, s, 0); line(0, m, s, s); } else if (kind === '>') { line(s, m, 0, 0); line(s, m, 0, s); }
      else if (kind === '^') { line(m, 0, 0, s); line(m, 0, s, s); } else if (kind === 'v') { line(m, s, 0, 0); line(m, s, s, 0); }
      else if (kind === 'A') { line(m, 0, 0, s); line(m, 0, s, s); line(m / 2, s * .65, s - m / 2, s * .65); }
      else for (let y = 0; y <= s; y++) for (let x = Math.round(y / 2); x <= s - Math.round(y / 2); x++) image.mask[(oy + y) * image.width + ox + x] = 1;
    };
    const draw = glyphs => { const image = ringFrame({ width: 420, height: 300 }); for (const [kind, x, y] of glyphs) glyph(image, kind, x, y); return image; };
    // 420 × 300 px para 420 × 300 mm (sem giro): "^^ vv" é a largura G.
    const across = reconstructDrawing(draw([['^', 210, 120], ['^', 210, 140], ['v', 210, 170], ['v', 210, 190]]), null, [420, 300, 18]);
    expect(across.calibration.rotation_degrees).toBe(0);
    expect(across.grain).toMatchObject({ mode: 'transverse', angle: 90, axis: 'G', glyphs: '^^ vv' });
    expect(reconstructDrawing(draw([['<', 170, 150], ['<', 190, 150], ['>', 230, 150], ['>', 250, 150]]), null, [420, 300, 18]).grain).toMatchObject({ mode: 'longitudinal', glyphs: '<< >>' });
    // Letra "A", triângulo cheio e um chevron sozinho não dão veio; setas nos dois eixos ficam sem veio (confira).
    expect(reconstructDrawing(draw([['A', 200, 150], ['A', 200, 175], ['T', 240, 150]]), null, [420, 300, 18]).grain).toBeNull();
    expect(reconstructDrawing(draw([['<', 170, 150]]), null, [420, 300, 18]).grain).toBeNull();
    expect(reconstructDrawing(draw([['<', 170, 150], ['<', 190, 150], ['^', 300, 100], ['^', 300, 120]]), null, [420, 300, 18]).grain).toBeNull();
  });
  it('detects solid and hollow half-round marks on the inner line at every size', () => {
    for (const hollow of [false, true]) {
      const image = ringFrame({ marks: [{ cx: 60, r: 14, hollow, edge: 'top' }, { cx: 210, r: 14, hollow, edge: 'top' }, { cx: 360, r: 14, hollow, edge: 'bottom' }] });
      const frame = rectangularDrawingFrame(image), found = detectFrameEdgeMarks(image, frame, 7);
      expect(found.map(m => m.side).sort()).toEqual(['bottom', 'top', 'top']);
    }
  });
  it('ignores arrow tips, straight bars and frames without marks', () => {
    expect(detectFrameEdgeMarks(ringFrame({}), rectangularDrawingFrame(ringFrame({})), 7)).toEqual([]);
    const tips = ringFrame({ tips: [{ cx: 210, size: 12 }] }), bars = ringFrame({ bars: [{ cx: 100, bw: 14, depth: 12 }] });
    expect(detectFrameEdgeMarks(tips, rectangularDrawingFrame(tips), 7)).toEqual([]);
    expect(detectFrameEdgeMarks(bars, rectangularDrawingFrame(bars), 7)).toEqual([]);
  });
  it('ignores a symbol that crosses the outline, such as the alignment arrow', () => {
    const image = ringFrame({ marks: [{ cx: 210, r: 14, hollow: false, edge: 'top' }] });
    expect(detectFrameEdgeMarks(image, rectangularDrawingFrame(image), 7)).toHaveLength(1);
    // Haste do lado de fora da moldura, no mesmo ponto: é uma seta que atravessa a borda, não um furo de topo.
    for (let y = 6; y < 20; y++) for (let x = 20 + 209; x <= 20 + 211; x++) image.mask[y * image.width + x] = 1;
    expect(detectFrameEdgeMarks(image, rectangularDrawingFrame(image), 7)).toEqual([]);
  });
  it('separates half-round excursions from a traced outline but keeps square and deep notches', () => {
    const dome = (cx, r) => Array.from({ length: 9 }, (_, i) => { const a = Math.PI * (1 - i / 8); return [cx + r * Math.cos(a), r * Math.sin(a)]; });
    const rect = [[0, 0], [0, 300], [200, 300], [200, 0]];
    // semicírculo de 20 mm de diâmetro no lado Y- (y = 0), entre dois pontos da borda
    const withDome = [[0, 0], [0, 300], [200, 300], [200, 0], [110, 0], ...dome(100, 10).reverse(), [90, 0]].filter((p, i, all) => i === 0 || p.join() !== all[i - 1].join());
    const { path, marks } = separateEdgeMarks(withDome, [200, 300, 15], .6);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ side: 'Y-' });
    expect(marks[0].along).toBeCloseTo(100, 0);
    expect(path).toHaveLength(4);
    const square = [[0, 0], [0, 300], [200, 300], [200, 0], [120, 0], [120, 18], [80, 18], [80, 0]];
    expect(separateEdgeMarks(square, [200, 300, 15], .6).marks).toEqual([]);
    const deep = [[0, 0], [0, 300], [200, 300], [200, 0], [110, 0], [110, 120], [90, 120], [90, 0]];
    expect(separateEdgeMarks(deep, [200, 300, 15], .6).marks).toEqual([]);
    expect(separateEdgeMarks(rect, [200, 300, 15], .6).marks).toEqual([]);
  });
});
