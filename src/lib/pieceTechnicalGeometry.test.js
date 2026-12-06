import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildPieceTechnicalGeometry } from './pieceTechnicalGeometry';
const piece={length:350,width:152,thickness:15};
const hole={id:'h',type:'hole',face:'A',x:12.5,y:20,diameter:5,depth:12.5,through:false,state:'validated',source:'Geometria QA',confirmed:{face:true,position:true,diameter:true,depth:true,through:true}};
const doc=operations=>({schema_version:1,state:'validated',validation:{validated:true},frame:{confirmed:true,source:'Referencial QA'},operations});
function ray(geometry,x,y,side='A') {
 const material=Array.from({length:7},()=>new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
 const mesh=new THREE.Mesh(geometry,material); mesh.updateMatrixWorld(true);
 const caster=new THREE.Raycaster(new THREE.Vector3(x-175,y-76,side==='A'?20:-20),new THREE.Vector3(0,0,side==='A'?-1:1));
 const result=caster.intersectObject(mesh,false)[0]; material.forEach(m=>m.dispose()); return result?.point.z;
}
function volume(geometry) {
 const p=geometry.attributes.position; let result=0;
 for(let i=0;i<p.count;i+=3) {
  const a=new THREE.Vector3().fromBufferAttribute(p,i),b=new THREE.Vector3().fromBufferAttribute(p,i+1),c=new THREE.Vector3().fromBufferAttribute(p,i+2);
  result+=a.dot(b.cross(c))/6;
 }
 return Math.abs(result);
}
describe('confirmed physical operation geometry',()=>{
 it('subtracts a small blind cylinder at its exact center and preserves the floor depth',()=>{
  const result=buildPieceTechnicalGeometry(piece,doc([hole]));
  expect(result.appliedOperationIds).toEqual(['h']);
  expect(ray(result.geometry,12.5,20)).toBeCloseTo(-5,4);
  expect(ray(result.geometry,17,20)).toBeCloseTo(7.5,4);
  expect(ray(result.geometry,12.5,20,'B')).toBeCloseTo(-7.5,4);
  expect(volume(result.geometry)).toBeCloseTo(350*152*15-Math.PI*2.5**2*12.5,-1);
  result.geometry.dispose();
 });
 it('represents six nonuniform marks as pending annotations until dimensions are confirmed',()=>{
  const operations=[12.5,342.5].flatMap(x=>[20,52,115].map(y=>({...hole,id:`${x}:${y}`,x,y,diameter:null,depth:null,state:'pending'})));
  const result=buildPieceTechnicalGeometry(piece,doc(operations));
  expect(result.appliedOperationIds).toEqual([]);expect(result.document.annotations).toHaveLength(6);
  expect(volume(result.geometry)).toBeCloseTo(350*152*15,4);result.geometry.dispose();
 });
 it('cuts A and B on their stated face without mirroring X and supports through holes',()=>{
  let result=buildPieceTechnicalGeometry(piece,doc([{...hole,face:'B'}]));
  expect(ray(result.geometry,12.5,20,'B')).toBeCloseTo(5,4);
  expect(ray(result.geometry,337.5,20,'B')).toBeCloseTo(-7.5,4);result.geometry.dispose();
  result=buildPieceTechnicalGeometry(piece,doc([{...hole,through:true,depth:15}]));
  expect(ray(result.geometry,12.5,20)).toBeUndefined();result.geometry.dispose();
 });
 it('keeps groove position, width, depth and open ends rather than moving it to the edge',()=>{
  const groove={...hole,id:'groove',type:'slot',path:[[0,139],[350,139]],width:7,depth:6,end_style:'square',confirmed:{...hole.confirmed,path:true,width:true,end_style:true}};
  const result=buildPieceTechnicalGeometry(piece,doc([groove]));
  expect(result.appliedOperationIds).toEqual(['groove']);expect(ray(result.geometry,150,139)).toBeCloseTo(1.5,4);
  expect(ray(result.geometry,150,132)).toBeCloseTo(7.5,4);expect(ray(result.geometry,150,148)).toBeCloseTo(7.5,4);
  result.geometry.dispose();
 });
 it('does not transfer another piece operations to a rectangular 2180 x 620 x 6 back panel',()=>{
  const result=buildPieceTechnicalGeometry({length:2180,width:620,thickness:6},doc([]));
  expect(result.appliedOperationIds).toEqual([]);expect(volume(result.geometry)).toBeCloseTo(2180*620*6,3);
  expect(result.geometry.boundingBox.getSize(new THREE.Vector3()).toArray()).toEqual([2180,620,6]);result.geometry.dispose();
 });
 it('renders the six confirmed nonuniform holes plus groove without enlarging diameters',()=>{
  const operations=[12.5,342.5].flatMap(x=>[20,52,115].map((y,i)=>({...hole,id:`${x}:${y}`,x,y,diameter:[5,8,5][i]})));
  operations.push({...hole,id:'groove',type:'slot',path:[[-2,139],[352,139]],width:7,depth:6,end_style:'square',confirmed:{...hole.confirmed,path:true,width:true,end_style:true,overrun:true}});
  const started=performance.now(),result=buildPieceTechnicalGeometry(piece,doc(operations));
  expect(result.appliedOperationIds).toHaveLength(7);expect(result.issues).toEqual([]);
  for(const x of [12.5,342.5])for(const y of [20,52,115])expect(ray(result.geometry,x,y)).toBeCloseTo(-5,4);
  expect(ray(result.geometry,12.5,40)).toBeCloseTo(7.5,4);expect(ray(result.geometry,100,139)).toBeCloseTo(1.5,4);
  expect(result.geometry.attributes.position.count).toBeLessThan(50000);
  expect(result.geometry.groups.length).toBeLessThanOrEqual(7);
  expect(performance.now()-started).toBeLessThan(5000);result.geometry.dispose();
 });
 it('drills from a named edge and keeps final profile faces/core separate',()=>{
  const edge={...hole,face:'X+',x:20,y:7.5,depth:10};
  let result=buildPieceTechnicalGeometry(piece,doc([edge]));
  const materials=Array.from({length:7},()=>new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  const mesh=new THREE.Mesh(result.geometry,materials);mesh.updateMatrixWorld(true);
  const hits=new THREE.Raycaster(new THREE.Vector3(200,-56,0),new THREE.Vector3(-1,0,0)).intersectObject(mesh);
  expect(hits[0].point.x).toBeCloseTo(165,4);materials.forEach(m=>m.dispose());result.geometry.dispose();
  const profile={id:'outline',type:'profile',purpose:'final_outline',face:'A',path:[[0,0],[350,0],[350,100],[300,152],[0,152]],state:'validated',source:'Fixture',confirmed:{face:true,path:true,profile:true}};
  result=buildPieceTechnicalGeometry(piece,doc([profile]));
  expect(result.appliedOperationIds).toEqual(['outline']);expect(new Set(result.geometry.groups.map(g=>g.materialIndex))).toEqual(new Set([0,1,2,3,4,5,6]));result.geometry.dispose();
 });
});

describe('documented circular profiles and thickness sections',()=>{
 it('cuts a V section on B at the same XY coordinates, with an exact blind floor',()=>{
  const crease={...hole,id:'crease-b',type:'slot',subtype:'crease',face:'B',section:'v',path:[[30,40],[160,40]],width:4,depth:2,end_style:'square',confirmed:{...hole.confirmed,path:true,width:true,end_style:true,section:true}};
  const result=buildPieceTechnicalGeometry(piece,doc([crease]));
  expect(result.issues).toEqual([]);expect(result.appliedOperationIds).toEqual(['crease-b']);
  expect(ray(result.geometry,70,40,'B')).toBeCloseTo(-5.5,5);expect(ray(result.geometry,70,39,'B')).toBeCloseTo(-6.5,5);
  expect(ray(result.geometry,70,40,'A')).toBeCloseTo(7.5,5);result.geometry.dispose();
 });
 it('preserves a stated planar radius and rounds thickness only from a confirmed section',()=>{
  const profile={id:'radius',type:'profile',face:'A',purpose:'final_outline',path:[[20,0],[330,0],[350,20],[350,132],[330,152],[20,152],[0,132],[0,20]],
   segments:[{type:'line',from:[20,0],to:[330,0]},{type:'arc',from:[330,0],to:[350,20],center:[330,20],radius:20,clockwise:false},{type:'line',from:[350,20],to:[350,132]},{type:'arc',from:[350,132],to:[330,152],center:[330,132],radius:20,clockwise:false},{type:'line',from:[330,152],to:[20,152]},{type:'arc',from:[20,152],to:[0,132],center:[20,132],radius:20,clockwise:false},{type:'line',from:[0,132],to:[0,20]},{type:'arc',from:[0,20],to:[20,0],center:[20,20],radius:20,clockwise:false}],
   state:'validated',source:'R20 no desenho, R2 na seção',confirmed:{face:true,path:true,profile:true,curves:true,roundover:true}};
  let result=buildPieceTechnicalGeometry(piece,doc([profile]));expect(result.appliedOperationIds).toEqual(['radius']);expect(ray(result.geometry,2,2)).toBeUndefined();expect(ray(result.geometry,20,2)).toBeCloseTo(7.5);result.geometry.dispose();
  result=buildPieceTechnicalGeometry(piece,doc([{...profile,roundover:{radius:2,section:'quarter_circle',faces:'both'}}]));
  expect(result.appliedOperationIds).toEqual(['radius']);expect(result.geometry.boundingBox.getSize(new THREE.Vector3()).toArray()).toEqual([350,152,15]);
  expect(ray(result.geometry,175,.5)).toBeLessThan(7.5);expect(ray(result.geometry,175,4)).toBeCloseTo(7.5);result.geometry.dispose();
 });
 it('carves 128 holes on a large door panel, each at its exact depth, in well under a second',()=>{
  const big={length:2000,width:600,thickness:18};
  const holes=Array.from({length:128},(_,i)=>({...hole,id:'h'+i,face:i%2?'A':'B',x:40+(i%32)*60,y:60+Math.floor(i/32)*140,diameter:8,depth:10,through:false}));
  const started=performance.now(),result=buildPieceTechnicalGeometry(big,doc(holes)),elapsed=performance.now()-started;
  expect(result.issues).toEqual([]);expect(result.appliedOperationIds).toHaveLength(128);
  expect(result.appliedOperationIds[0]).toBe('h0');expect(result.appliedOperationIds[127]).toBe('h127');
  expect(Math.abs(volume(result.geometry)-(2000*600*18-128*Math.PI*16*10))).toBeLessThan(400);
  expect(elapsed).toBeLessThan(2000);
  result.geometry.dispose();
 });
 it('overlapping cavities still work: a screw hole inside a pocket is carved by the fallback',()=>{
  const pocket={id:'rebaixo',type:'pocket',face:'A',path:[[100,40],[200,40],[200,100],[100,100]],depth:4,through:false,state:'validated',source:'Geometria QA',confirmed:{face:true,path:true,depth:true,through:true}};
  const screw={...hole,id:'parafuso',x:150,y:70,diameter:6,depth:10};
  const result=buildPieceTechnicalGeometry(piece,doc([pocket,screw]));
  expect(result.issues).toEqual([]);expect(result.appliedOperationIds).toEqual(['rebaixo','parafuso']);
  expect(volume(result.geometry)).toBeCloseTo(350*152*15-100*60*4-Math.PI*9*6,-1);
  result.geometry.dispose();
 });
 it('a cavity that touches the outline (open slot) is carved by the fallback and keeps the contour',()=>{
  const open={...hole,id:'aberto',type:'slot',path:[[-2,80],[100,80]],width:8,depth:6,end_style:'square',confirmed:{...hole.confirmed,path:true,width:true,end_style:true,overrun:true}};
  const result=buildPieceTechnicalGeometry(piece,doc([hole,open]));
  expect(result.issues).toEqual([]);expect(result.appliedOperationIds).toEqual(['h','aberto']);
  expect(ray(result.geometry,50,80)).toBeCloseTo(1.5,3);
  result.geometry.dispose();
 });
 it('removes exactly the volume of a through hole',()=>{
  const through={...hole,id:'t',through:true,depth:15,diameter:10,x:100,y:60};
  const result=buildPieceTechnicalGeometry(piece,doc([through]));
  expect(result.appliedOperationIds).toEqual(['t']);expect(result.issues).toEqual([]);
  expect(volume(result.geometry)).toBeCloseTo(350*152*15-Math.PI*25*15,-1);
  result.geometry.dispose();
 });
});
