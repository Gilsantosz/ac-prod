import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeMonoBmp, analyzeDiagram, traceDiagram, edgeMeters, diagramMeters, inspectDrawing } from '../../src/lib/pcpDiagram.mjs';
import { createPcpDiagramProcessor } from '../../src/lib/pcpDiagramProcessor.mjs';
// Golden BMPs from the supplied Promob samples; includes the footer legend.
const fixtures=JSON.parse(fs.readFileSync(new URL('./diagram-fixtures.json',import.meta.url),'utf8'));
test('shared worker drawing wrapper preserves the exact golden analysis and every vector rectangle', async()=>{
  for(const fixture of fixtures){
    const bytes=gunzipSync(Buffer.from(fixture.bmp_gzip_base64,'base64'));
    const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
    const image=decodeMonoBmp(buffer),rows=[{width:fixture.dimensions[0],height:fixture.dimensions[1]}];
    assert.deepEqual(await inspectDrawing({arrayBuffer:async()=>buffer},rows),{
      ...analyzeDiagram(image,rows),vector:traceDiagram(image),
    });
  }
});
test('shared worker bytes and pixels preserve exact golden SHA, B1 and vector with one file read',async()=>{
  const processor=createPcpDiagramProcessor();
  for(let i=0;i<fixtures.length;i++){
    const fixture=fixtures[i],bytes=gunzipSync(Buffer.from(fixture.bmp_gzip_base64,'base64'));
    const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),rows=[{width:fixture.dimensions[0],height:fixture.dimensions[1]}];
    let reads=0;const file={name:`${fixture.name}.bmp`,size:buffer.byteLength,arrayBuffer:async()=>{reads++;return buffer;}};
    const inspection=await processor.process({fileId:i+1,file,operation:'file'});
    assert.equal(inspection.sha256,Buffer.from(await crypto.subtle.digest('SHA-256',buffer)).toString('hex'));
    const expected=await inspectDrawing({arrayBuffer:async()=>buffer},rows);
    assert.deepEqual(await processor.process({fileId:i+1,file,rows}),analyzeDiagram(decodeMonoBmp(buffer),rows));
    assert.deepEqual(await processor.process({fileId:i+1,file,rows,includeVector:true}),expected);
    assert.equal(reads,1);
  }
});
for(const fixture of fixtures) test(`${fixture.name}: actual B1 sides, orientation and faithful vector coverage`,()=>{
  const bytes=gunzipSync(Buffer.from(fixture.bmp_gzip_base64,'base64'));
  const image=decodeMonoBmp(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  const rows=[{width:fixture.dimensions[0],height:fixture.dimensions[1]}];
  const analysis=analyzeDiagram(image,rows);
  assert.deepEqual(analysis.sides,fixture.sides);
  assert.equal(analysis.status,fixture.sides.length?'detected':'pending');
  if(fixture.axis!==null)assert.equal(analysis.horizontal_axis,fixture.axis);
  // Reconstruct uncropped trace; exact black-pixel count, including holes, must survive.
  // A recognized frame must not remove any footer or cut a line of text.
  // Passing the historical second argument also covers older callers.
  const traced=traceDiagram(image,analysis.frame);
  assert.equal(traced.rects.reduce((n,r)=>n+r[2]*r[3],0),image.mask.reduce((a,b)=>a+b,0));
  if(fixture.name==='BAS00270787A')assert.equal(diagramMeters(analysis,rows),.42);
  if(fixture.name==='GAV00347453A')assert.equal(diagramMeters(analysis,[...rows,...rows,...rows]),1.2876);
  if(!fixture.sides.length)assert.equal(diagramMeters(analysis,rows),null);
});
test('preserves legends on and below the historical frame cutoff',()=>{
  const width=240,height=220,mask=new Uint8Array(width*height);
  const rect=(x,y,w,h)=>{for(let yy=y;yy<y+h;yy++)for(let xx=x;xx<x+w;xx++)mask[yy*width+xx]=1;};
  rect(40,20,140,3);rect(40,20,3,100);rect(177,20,3,100);rect(40,117,140,3);
  // Two footer lines: the old crop ended at 160, bisecting the first and
  // dropping the second. Both now survive exactly, including their last row.
  rect(15,150,210,18);rect(35,185,170,15);
  const traced=traceDiagram({width,height,mask},{x:40,y:20,w:140,h:100});
  assert.equal(traced.width,210);assert.equal(traced.height,180);
  assert.equal(traced.rects.reduce((n,r)=>n+r[2]*r[3],0),mask.reduce((a,b)=>a+b,0));
  assert.equal(Math.max(...traced.rects.map(r=>r[1]+r[3])),180);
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

