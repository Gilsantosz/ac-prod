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
