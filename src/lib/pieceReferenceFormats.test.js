import { describe, it, expect } from 'vitest';
import { analyzeReference, parseCixReference, parseKdtPanelXml, parseLeoFlowReference } from './pieceReferenceFormats.mjs';

const panel = '<PANEL><PanelLength>350</PanelLength><PanelWidth>152</PanelWidth><PanelThickness>15</PanelThickness></PANEL>';
const cad = values => '<CAD>' + Object.entries(values).map(([key,value]) => `<${key}>${value}</${key}>`).join('') + '</CAD>';
const hole = { TypeNo:1, TypeName:'Vertical Hole',Depth:12.5,X1:12.5,Y1:20,Diameter:5,HoleNo:1,IntervalX:0,IntervalY:0 };
const header = 'BEGIN ID CID3\nREL=5.0\nEND ID\nBEGIN MAINDATA\nLPX=350\nLPY=152\nLPZ=15\nEND MAINDATA\n';
const macro = (name,params) => `BEGIN MACRO\nNAME=${name}\n${Object.entries(params).map(([key,value]) => `PARAM,NAME=${key},VALUE=${value}`).join('\n')}\nEND MACRO\n`;
const drilling = { SIDE:0, CRN:'"1"', X:7.5,Y:20,Z:0,DP:12.5,DIA:5,THR:0,NRP:0,OPT:1 };
const context = { name:'anonymous.xml',relativePath:'machine/anonymous.xml',sha256:'source-hash',dimensions_mm:[350,152,15] };

describe('literal technical references', () => {
 it('keeps nonuniform source positions, diameter and depth without trusting import validation', () => {
  const input = `<KDTPanelFormat>${panel}${[20,52,115].flatMap(y => [12.5,342.5].map(x=>cad({...hole,X1:x,Y1:y}))).join('')}${cad({TypeNo:3,TypeName:'Line',BeginX:0,BeginY:139,EndX:350,EndY:139,Width:7,Depth:6,UseSaw:1,Correction:0,Enable:1})}</KDTPanelFormat>`;
  const result = parseKdtPanelXml(input,context);
  expect(result.status).toBe('review_required'); expect(result.operations).toHaveLength(7);
  expect(result.operations.filter(op=>op.type==='hole').map(op=>op.y)).toEqual([20,20,52,52,115,115]);
  expect(result.operations[0]).toMatchObject({diameter:5,depth:12.5,face:null,state:'pending',confirmed:{position:false,diameter:false,face:false}});
  expect(result.operations.at(-1)).toMatchObject({type:'slot',width:7,depth:6,path:[[0,139],[350,139]]});
  expect(result.operations[0].source).toMatchObject({sha256:'source-hash',relative_path:'machine/anonymous.xml'});
 });
 it('keeps missing technical parameters unknown and blocks dimensions/unknown CAD conflicts', () => {
  const absent = parseKdtPanelXml(`<KDTPanelFormat>${panel}${cad({...hole,Diameter:'',Depth:''})}</KDTPanelFormat>`,context);
  expect(absent.operations[0]).toMatchObject({diameter:null,depth:null,through:null});
  const wrong = parseKdtPanelXml(`<KDTPanelFormat>${panel}</KDTPanelFormat>`,{...context,dimensions_mm:[2180,620,6]});
  expect(wrong.status).toBe('conflict');
  expect(parseKdtPanelXml(`<KDTPanelFormat>${panel}${cad({...hole,UnknownTransform:1})}</KDTPanelFormat>`,context).status).toBe('unsupported');
  expect(parseKdtPanelXml(`<KDTPanelFormat>${panel}${cad({...hole,TypeNo:99})}</KDTPanelFormat>`,context).operations).toEqual([]);
 });
 it('does not extract XML entities, repeated scalar values or executable constructs', async () => {
  const data = new TextEncoder().encode('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><KDTPanelFormat/>');
  expect((await analyzeReference(data,context)).status).toBe('unsupported');
  expect(()=>parseKdtPanelXml(`<KDTPanelFormat>${panel}<CAD><TypeNo>1</TypeNo><TypeNo>3</TypeNo></CAD></KDTPanelFormat>`,context)).toThrow(/repetidos/);
 });
 it('reads explicit CIX geometry but never resolves its face/corner/mirror convention', () => {
  const text = header+[20,52,115].flatMap(y=>[7.5,337.5].map(x=>macro('BV',{...drilling,X:x,Y:y}))).join('')+macro('CUT_X',{SIDE:0,CRN:'"1"',X:-2,Y:139,Z:0,DP:6,L:354,TH:7,NRP:0,OPT:1,CRC:0});
  const result = parseCixReference(text,{...context,name:'anonymous.cix'});
  expect(result.operations).toHaveLength(7); expect(result.unsupported).toEqual([]);
  expect(result.operations[0]).toMatchObject({x:7.5,y:20,diameter:5,through:false,native_frame:{side:'0',corner:'"1"',confirmed:false}});
  expect(result.operations.at(-1).path).toEqual([[-2,139],[352,139]]);
  expect(result.operations.every(op=>!op.confirmed.position)).toBe(true);
 });
 it('does not execute or approximate CIX formulas, cycles and additional commands', () => {
  for (const text of [header+macro('BV',{...drilling,X:'LPX-12.5'}),header+macro('CUSTOM',{...drilling}),header+macro('BV',{...drilling,NRP:4}),header+macro('BV',{...drilling,AZ:90}),header+macro('BV',{...drilling,Z:2})]) {
   const result=parseCixReference(text,context); expect(result.status).toBe('unsupported');expect(result.operations).toEqual([]);
  }
  expect(parseCixReference(header+macro('BV',drilling).replace('END MACRO','RUN "/bin/command"\nEND MACRO'),context).status).toBe('unsupported');
 });
 it('imports a data-only editable JSON source while discarding self-declared validation', () => {
  const text=JSON.stringify({format:'leoflow-piece-reference',version:1,units:'mm',dimensions_mm:[350,152,15],operations:[{type:'hole',face:'A',x:12,y:20,diameter:5,depth:10,confirmed:{position:true},state:'validated'}],grain:{mode:'longitudinal',confirmed:true}});
  const result=parseLeoFlowReference(text,context);
  expect(result.operations[0].confirmed.position).toBe(false); expect(result.operations[0].state).toBe('pending');
  expect(result.grain.confirmed).toBe(false);
  expect(()=>parseLeoFlowReference(text.replace('"mm"','"inch"'),context)).toThrow(/units mm/);
 });
 it('reports opaque dialects explicitly instead of guessing machine instructions', async () => {
  const result=await analyzeReference(new TextEncoder().encode('opaque binary or native project'),{name:'source.pgm'});
  expect(result.status).toBe('unsupported');expect(result.operations).toEqual([]);
 });
});
