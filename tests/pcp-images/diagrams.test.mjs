import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeMonoBmp, analyzeDiagram, traceDiagram, edgeMeters, diagramMeters } from '../../src/lib/pcpDiagram.mjs';
// Golden BMPs from the supplied Promob samples; includes the footer legend.
const fixtures=JSON.parse(fs.readFileSync(new URL('./diagram-fixtures.json',import.meta.url),'utf8'));
for(const fixture of fixtures) test(`${fixture.name}: actual B1 sides, orientation and faithful vector coverage`,()=>{
  const bytes=gunzipSync(Buffer.from(fixture.bmp_gzip_base64,'base64'));
  const image=decodeMonoBmp(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  const rows=[{width:fixture.dimensions[0],height:fixture.dimensions[1]}];
  const analysis=analyzeDiagram(image,rows);
  assert.deepEqual(analysis.sides,fixture.sides);
  assert.equal(analysis.status,fixture.sides.length?'detected':'pending');
  if(fixture.axis!==null)assert.equal(analysis.horizontal_axis,fixture.axis);
  // Reconstruct uncropped trace; exact black-pixel count, including holes, must survive.
  const traced=traceDiagram(image);
  assert.equal(traced.rects.reduce((n,r)=>n+r[2]*r[3],0),image.mask.reduce((a,b)=>a+b,0));
  if(fixture.name==='BAS00270787A')assert.equal(diagramMeters(analysis,rows),.42);
  if(fixture.name==='GAV00347453A')assert.equal(diagramMeters(analysis,[...rows,...rows,...rows]),1.2876);
  if(!fixture.sides.length)assert.equal(diagramMeters(analysis,rows),null);
});
test('millimeters, quantity, confirmed zero and missing information remain distinct',()=>{
 assert.equal(edgeMeters(['top','bottom'],214.6,144.33,3),1.2876);
 assert.equal(edgeMeters(['top','bottom','left','right'],650,540),2.38);
 assert.equal(edgeMeters([],650,540),0);
 assert.equal(edgeMeters(['top'],0,540),null);
 assert.equal(diagramMeters({status:'pending',sides:[],horizontal_axis:0},[{width:650,height:540}]),null);
});
test('same filename with different dimensions is not automatically quantified',()=>{
 const bytes=gunzipSync(Buffer.from(fixtures[0].bmp_gzip_base64,'base64'));
 const image=decodeMonoBmp(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
 assert.equal(analyzeDiagram(image,[{width:210,height:540},{width:250,height:540}]).status,'pending');
});
