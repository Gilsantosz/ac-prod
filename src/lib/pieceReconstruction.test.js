import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { decodeMonoBmp } from './pcpDiagram.mjs';
import { reconstructDrawing } from './pieceDrawingHoles.mjs';
import { pieceToPixel, pixelToPiece } from './pieceDrawingContour.mjs';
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
    expect(ray(result.geometry,item.dimensions,120,74)).toBe(9);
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
 });
 it('uses the real back-panel BMP, preserving its rectangular outline and annotations',()=>{
  const bytes=readFileSync('tests/fixtures/piece-reconstruction/10138495.bmp');
  const r=reconstructDrawing(decodeMonoBmp(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length)),null,[2180,620,6]);
  expect(r.profile.path).toHaveLength(4);expect(r.annotations).toEqual([]);expect(r.calibration.clipped_stroke).toBe(true);
  const built=buildPieceTechnicalGeometry(pieceFor([2180,620,6],r));expect(built.appliedOperationIds).toEqual(['drawing-outline']);built.geometry.dispose();
 });
});
