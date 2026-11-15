import { describe, expect, it } from 'vitest';
import { normalizeTechnicalDocument, technicalAppearance, technicalFacePoint, technicalOperationIssues, technicalModelSignature, technicalPolygonIssues, transformTechnicalSource, technicalTextureMapping } from './pieceTechnicalModel.mjs';
const piece = { length: 350, width: 152, thickness: 15, material: 'MDF OFF WHITE SUAVE 2F' };
const hole = { id:'hole-1',type:'hole',face:'A',x:12.5,y:20,diameter:5,depth:12.5,through:false,state:'validated',source:'Fixture dimensional conferida',confirmed:{face:true,position:true,diameter:true,depth:true,through:true} };
const document = { schema_version:1,state:'validated',validation:{validated:true},frame:{confirmed:true,source:'Referencial QA'},operations:[hole] };
describe('technical source and validation model', () => {
 it('requires each diameter/depth/face and preserves exact nonuniform centers', () => {
  const operations = [12.5,342.5].flatMap(x => [20,52,115].map((y,i) => ({...hole,id:`${x}:${y}`,x,y,diameter:[5,8,5][i]})));
  expect(normalizeTechnicalDocument(piece,{...document,operations}).operations.map(op=>[op.x,op.y,op.diameter])).toEqual(operations.map(op=>[op.x,op.y,op.diameter]));
  for (const key of ['diameter','depth','face','position','through']) {
   const result=normalizeTechnicalDocument(piece,{...document,operations:[{...hole,confirmed:{...hole.confirmed,[key]:false}}]});
   expect(result.operations).toHaveLength(0); expect(result.annotations).toHaveLength(1);
  }
 });
 it('never validates an operation from a pending frame or revoked document', () => {
  expect(normalizeTechnicalDocument(piece,{...document,validation:{validated:false}}).operations).toHaveLength(0);
  expect(normalizeTechnicalDocument(piece,{...document,frame:{confirmed:false,source:'Origem'}}).operations).toHaveLength(0);
  expect(normalizeTechnicalDocument(piece,{...document,frame:{confirmed:true,source:'Origem',dimension_conflict:true}}).operations).toHaveLength(0);
  expect(normalizeTechnicalDocument(piece,{...document,frame:{confirmed:true,source:'Origem',units:'inch'}}).operations).toHaveLength(0);
 });
 it('keeps A/B source coordinates without silently mirroring the piece', () => {
  expect(technicalFacePoint('A',[350,152,15],12.5,20,0)).toEqual([-162.5,-56,7.5]);
  expect(technicalFacePoint('B',[350,152,15],12.5,20,0)).toEqual([-162.5,-56,-7.5]);
  expect(technicalFacePoint('X+',[350,152,15],20,5,4)).toEqual([171,-56,-2.5]);
 });
 it('rejects unknown profiles, missing slot end shape and inconsistent blind holes', () => {
  expect(technicalOperationIssues({...hole,depth:20},[350,152,15]).join(' ')).toMatch(/incompatível/);
  expect(technicalOperationIssues({...hole,type:'escareado'},[350,152,15]).join(' ')).toMatch(/não suportado/);
  expect(technicalOperationIssues({...hole,type:'slot',path:[[0,139],[350,139]],width:7,confirmed:{...hole.confirmed,path:true,width:true}},[350,152,15]).join(' ')).toMatch(/extremidades/);
  expect(technicalPolygonIssues([[0,0],[20,20],[0,20],[20,0]]).length).toBeGreaterThan(0);
 });
 it('keeps material, woodgrain and geometry validation independent', () => {
  expect(technicalAppearance(piece,{}).baseColor).toBe('#e6e5d9');
  expect(technicalAppearance(piece,{}).generated.surface).toBe('plain');
  const wood={...piece,material:'MDF ITAPUA EW ULTRA 2F'};
  expect(technicalAppearance(wood,{}).generated).toMatchObject({surface:'wood',directionKnown:false});
  expect(technicalAppearance(wood,{}).grain.state).toBe('unknown');
  const grain={state:'validated',mode:'transverse',source:'Legenda conferida'};
  expect(technicalAppearance(wood,{grain}).grain.angle).toBe(90);
  expect(technicalAppearance(wood,{grain}).generated.directionKnown).toBe(true);
  expect(technicalAppearance(wood,{grain}).label).toMatch(/Catálogo digital Duratex 2026/);
  const material={state:'validated',source:'Catálogo autorizado',texture_url:'https://example.invalid/sample.png',texture_source:'Fabricante',texture_authorized:true,texture_width_mm:1200,texture_height_mm:800,grain_axis_degrees:0};
  expect(technicalAppearance(wood,{material}).textureEnabled).toBe(false);
  expect(technicalAppearance(wood,{material,grain}).textureEnabled).toBe(true);
  expect(technicalAppearance(wood,{material:{...material,texture_width_mm:null},grain}).texture).toBeNull();
 });
 it('invalidates a cached shape on source/operation/material/grain revision', () => {
  const signature=technicalModelSignature(piece,document);
  expect(technicalModelSignature(piece,{...document,source_revision:2})).not.toBe(signature);
  expect(technicalModelSignature(piece,{...document,operations:[{...hole,diameter:8}]})).not.toBe(signature);
  expect(technicalModelSignature(piece,{...document,grain:{state:'validated',mode:'longitudinal',source:'QA'}})).not.toBe(signature);
  expect(technicalModelSignature({...piece,material:'Material diferente'},document)).not.toBe(signature);
  expect(technicalModelSignature(piece,{...document,annotations:[{id:'mark',face:'A',x:10,y:10}]})).not.toBe(signature);
 });
 it('maps native coordinates explicitly for 0/90/180/270 without compounding repeated mapping',()=>{
  const expected=[[12.5,20],[132,12.5],[337.5,132],[20,337.5]];
  for(const [i,rotation_degrees] of [0,90,180,270].entries()) {
   const options={rotation_degrees,mirror_x:false,mirror_y:false,source_origin:'bottom-left'};
   const changed=transformTechnicalSource(document,[350,152,15],options);
   expect([changed.operations[0].x,changed.operations[0].y]).toEqual(expected[i]);
   expect(changed.validation.validated).toBe(false);expect(changed.frame.confirmed).toBe(false);
   expect(changed.operations[0].confirmed.position).toBe(false);
   expect(transformTechnicalSource(changed,[350,152,15],options).operations).toEqual(changed.operations);
  }
  const changed=transformTechnicalSource(document,[350,152,15],{rotation_degrees:0,mirror_x:true,mirror_y:false,source_origin:'top-left'});
  expect([changed.operations[0].x,changed.operations[0].y]).toEqual([337.5,132]);expect(document.operations[0]).toEqual(hole);
 });
 it('transforms arc centres and winding together while retaining their literal radius',()=>{
  const segment={type:'arc',from:[10,0],to:[20,10],center:[10,10],radius:10,clockwise:false};
  const source={...document,operations:[{...hole,type:'profile',path:[[10,0],[20,10],[10,10]],segments:[segment],confirmed:{curves:true}}]};
  const options={rotation_degrees:0,source_origin:'top-left',mirror_x:false,mirror_y:false};
  const mapped=transformTechnicalSource(source,[350,152,15],options);
  expect(mapped.operations[0].segments[0]).toEqual({...segment,from:[10,152],to:[20,142],center:[10,142],clockwise:true});
  expect(mapped.operations[0].confirmed.curves).toBe(false);
  expect(transformTechnicalSource(mapped,[350,152,15],options).operations).toEqual(mapped.operations);
  expect(source.operations[0].segments[0]).toEqual(segment);
 });
 it('keeps documented slot overrun only after explicit review without clamping coordinates',()=>{
  const op={...hole,type:'slot',path:[[-2,139],[352,139]],width:7,depth:6,end_style:'square',confirmed:{...hole.confirmed,path:true,width:true,end_style:true}};
  expect(technicalOperationIssues(op,[350,152,15]).join(' ')).toMatch(/Sobrecurso/);
  op.confirmed.overrun=true;expect(technicalOperationIssues(op,[350,152,15])).toEqual([]);expect(op.path).toEqual([[-2,139],[352,139]]);
 });
 it('maps the physical sample scale and registered grain axis consistently between sessions',()=>{
  for(const angle of [0,90,180,270]) {
   const appearance={texture:{width:1200,height:800,axis:90},grain:{state:'validated',mode:'angle',angle}};
   expect(technicalTextureMapping(appearance)).toEqual({repeat:[1/1200,1/800],rotation_radians:(90-angle)*Math.PI/180});
   expect(technicalTextureMapping(JSON.parse(JSON.stringify(appearance)))).toEqual(technicalTextureMapping(appearance));
  }
  expect(technicalTextureMapping({texture:{width:1200,height:800,axis:0},grain:{state:'unknown'}})).toBeNull();
 });
 it('accepts bounded private PNG previews and refuses SVG or oversized inline textures',()=>{
  const base={state:'validated',source:'Material conferido',texture_source:'Amostra cadastrada',texture_authorized:true,texture_width_mm:600,texture_height_mm:600,grain_axis_degrees:0};
  const grain={state:'validated',mode:'none',source:'Acabamento conferido'};
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3foAAAAASUVORK5CYII=';
  expect(technicalAppearance(piece,{material:{...base,texture_url:png},grain}).textureEnabled).toBe(true);
  for(const texture_url of ['data:image/svg+xml;base64,PHN2Zy8+','data:image/png;base64,iVBORw0KGgo'+'A'.repeat(180000)])expect(technicalAppearance(piece,{material:{...base,texture_url},grain}).texture).toBeNull();
 });
});
