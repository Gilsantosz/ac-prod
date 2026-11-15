import { describe, it, expect } from 'vitest';
import { extractRasterEvidence, compareRasterToTechnical } from './pieceRasterEvidence.mjs';

function diagram({distort=1,cropped=false,marks=true}={}) {
 const width=800,height=460,mask=new Uint8Array(width*height),x=45,y=45,w=cropped?755:704,h=Math.round(308*distort),stroke=4;
 const rect=(x0,y0,w0,h0)=>{for(let py=Math.max(0,y0);py<Math.min(height,y0+h0);py++) for(let px=Math.max(0,x0);px<Math.min(width,x0+w0);px++)mask[py*width+px]=1;};
 rect(x,y,w,stroke);rect(x,y+h-stroke,w,stroke);rect(x,y,stroke,h);rect(x+w-stroke,y,stroke,h);
 if(marks){
  for(const px of [10,330])for(const py of [20,52,115])for(let dy=-6;dy<=6;dy++)for(let dx=-6;dx<=6;dx++)if(dx*dx+dy*dy<=36)rect(x+2+px*2+dx,y+2+py*2+dy,1,1);
  rect(x+stroke,y+2+139*2-4,w-2*stroke,3);rect(x+stroke,y+2+139*2+2,w-2*stroke,3);
 }
 // Reference glyphs in the middle and B1-like text outside are never cut-outs.
 for(let i=0;i<10;i++){rect(x+330+i,y+145+i,2,2);rect(x+330+i,y+165-i,2,2);}
 rect(x+300,y-25,8,18);rect(x+310,y-25,3,18);
 // Alignment triangle crosses the top border and leaves a small nonround fragment.
 for(let i=0;i<10;i++)rect(x+470+i,y-7+i,20-i*2,1);
 return {width,height,mask};
}
describe('raster marks retain evidence without manufacturing geometry',()=>{
 it('finds six nonuniform marks and one line while excluding text and alignment symbols',()=>{
  const result=extractRasterEvidence(diagram(),[350,152,15]);
  const marks=result.annotations.filter(a=>a.type==='circular_mark');
  expect(marks).toHaveLength(6);
  expect(result.annotations.filter(a=>a.type==='linear_mark')).toHaveLength(1);
  const left=marks.filter(a=>a.x<30).sort((a,b)=>a.y-b.y);
  expect(left[1].y-left[0].y).toBeGreaterThan(left[2].y-left[1].y);
  expect(result.operations).toEqual([]);
  expect(marks.every(a=>a.diameter===null&&a.depth===null&&!a.confirmed.position)).toBe(true);
  expect(result.calibration.uncertainty.manufacturing_tolerance_mm).toBeNull();
  expect(result.calibration.source_region.width).toBeLessThan(result.calibration.source_region.x+800);
 });
 it('never transfers lateral operations to a plain bottom panel or extrudes direction glyphs',()=>{
  const result=extractRasterEvidence(diagram({marks:false}),[350,152,15]);
  expect(result.annotations).toEqual([]);expect(result.operations).toEqual([]);
 });
 it('refuses divergent crops/scales and records a rotated source',()=>{
  const crop=extractRasterEvidence(diagram({cropped:true}),[350,152,15]);
  expect(crop.calibration.status).toBe('unavailable');expect(crop.annotations).toEqual([]);
  const distorted=extractRasterEvidence(diagram({distort:1.2}),[350,152,15]);
  expect(distorted.calibration.status).toBe('unavailable');
  const rotated=extractRasterEvidence(diagram(),[152,350,15]);
  expect(rotated.calibration.status).toBe('candidate'); expect(rotated.calibration.rotation_degrees).toBe(90);
 });
 it('accepts bounded RGBA pixels and refuses malformed or oversized buffers',()=>{
  const source=diagram(),rgba=new Uint8ClampedArray(source.width*source.height*4);
  for(let i=0;i<source.mask.length;i++){rgba[i*4]=rgba[i*4+1]=rgba[i*4+2]=source.mask[i]?0:255;rgba[i*4+3]=255;}
  expect(extractRasterEvidence({...source,mask:null,data:rgba},[350,152,15]).annotations.filter(a=>a.type==='circular_mark')).toHaveLength(6);
  expect(()=>extractRasterEvidence({width:100000,height:100000,data:[]},[1,1,1])).toThrow(/limite/);
  expect(()=>extractRasterEvidence({width:10,height:10,data:[]},[1,1,1])).toThrow(/incompletos/);
 });
 it('compares native positions and reflection candidates without confirming a coordinate convention',()=>{
  const raster=extractRasterEvidence(diagram(),[350,152,15]);
  const reference={dimensions_mm:[350,152,15],operations:[20,52,115].flatMap(y=>[10,330].map(x=>({type:'hole',x,y})))};
  const result=compareRasterToTechnical(raster,reference);
  expect(result.confirmed).toBe(false);expect(result.comparisons.find(c=>c.name==='mirror_y').within_visual_uncertainty,JSON.stringify(result)).toBe(true);
  expect(result.comparisons.find(c=>c.name==='identity').within_visual_uncertainty).toBe(false);
  expect(result.comparisons.every(c=>!c.confirmed && c.manufacturing_tolerance_mm===null)).toBe(true);
 });
});
