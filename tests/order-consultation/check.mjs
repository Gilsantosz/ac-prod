import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as model from '../../src/lib/orderConsultationModel.mjs';
import * as machining from '../../src/lib/pieceMachining.mjs';
import * as pieceTraceability from '../../src/lib/pieceTraceability.mjs';
import * as lifecycle from '../../src/lib/orderConsultationLifecycle.mjs';
import * as measures from '../../src/lib/pieceMeasureSearch.mjs';
import * as readCache from '../../src/lib/consultationIdentifierReadCache.js';
import * as readApi from '../../src/lib/consultationReadApi.mjs';
import * as lotLoads from '../../src/lib/consultationLotLoads.mjs';
import * as viewRequest from '../../src/lib/orderConsultationViewRequest.js';
import * as pcpRework from '../../src/lib/pcpRework.mjs';

let passed=0;
const check=async(name,fn)=>{ await fn();passed++;console.log(`PASS ${name}`); };
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const base=(n=1,extra={})=>({id:id(n),traceability_code:String(n).padStart(8,'0'),piece_name:'Peça comum',length:500,width:300,quantity:1,is_active:true,route_steps:['cut','separation','packaging'],completed_steps:[],...extra});
const view=(pieces,filters)=>model.buildConsultationView({found:true,rows:model.decorateConsultationPieces(pieces)},filters);
await check('all named categories, accents, case and whitespace',()=>{
  const cases=[['CHAPA TAMBURATO','tamburato'],['Frente SORRENTO','sorrento'],['Portas pivotantes','pivotante'],['MÃO  FRANCESA','mao_francesa'],['mão-amiga','mao_amiga']];
  for(const [piece_name,tag] of cases) assert.ok(model.classifyConsultationPiece(base(1,{piece_name})).categories.includes(tag));
});
await check('new product cards recognize imported names, aliases, plurals and accents',()=>{
  const cases=[['PAINEL GALLARDO ZERO 6MM','gallardo'],['PUXADORES CAVA GALLARDOS','gallardo'],['PORTA MARANELO','maranello'],['FR DE GAV DIR 2D MARANELLO LONGO BRANCO TX','maranello'],['RÉGUA BATENTE','regua'],['REGUAS','regua'],['Paileo','paileo'],['PAINEL EDI','painel_edi'],['PAINÉIS-EDI','painel_edi'],['PAINEL_EDI','painel_edi']];
  for(const [piece_name,tag] of cases) {const c=model.classifyConsultationPiece(base(1,{piece_name}));assert.ok(c.categories.includes(tag),piece_name);assert.ok(c.categories.includes('joinery'),piece_name);}
  assert.ok(model.classifyConsultationPiece(base(1,{piece_name:'Peça',description:'Painel Edi'})).categories.includes('painel_edi'));
});
await check('named joinery products aggregate without changing routes or including exceptions automatically',()=>{
  const names=['Tamburato','Sorrento','Pivotante','Mão francesa','Gallardo','Maranelo','Régua','Paileo','Painel Edi','Mão amiga','Painel'];
  const pieces=names.map((piece_name,i)=>base(i+1,{piece_name,length:i===10?2400:500,width:i===10?1300:300}));
  const before=JSON.stringify(pieces);const v=view(pieces,{category:'joinery'});assert.equal(v.summary.categories.joinery,9);assert.equal(v.filtered_records,9);assert.equal(v.summary.special_quantity,11);assert.equal(v.summary.categories.mao_amiga,1);assert.equal(v.summary.categories.large,1);assert.equal(JSON.stringify(pieces),before);
  for(const piece_name of ['Mão amiga','Painel']) assert.ok(!model.classifyConsultationPiece(base(1,{piece_name,length:2400})).categories.includes('joinery'));
  assert.ok(model.classifyConsultationPiece(base(1,{piece_name:'Mão amiga',manual_joinery:true})).categories.includes('joinery'));
});
await check('new products retain material-only review and reject accidental substrings',()=>{
  for(const material of ['Gallardo','Maranello','Régua','Paileo','Painel Edi']) {const c=model.classifyConsultationPiece(base(1,{material}));assert.deepEqual(c.categories,[]);assert.equal(c.needs_review,true);}
  assert.deepEqual(model.classifyConsultationPiece(base(1,{piece_name:'gallardox maranelox regulagem paileox painel edital'})).categories,[]);
});
await check('recognized products with both oversize sides do not require panel-type review',()=>{
  for(const piece_name of ['REGUA 2400X80','PORTA MARANELLO','Paileo','Mão amiga']) {
    const c=model.classifyConsultationPiece(base(1,{piece_name,length:2400,width:1300}));assert.ok(c.categories.includes('dimensao_especial'));assert.equal(c.needs_review,false,piece_name);
  }
});
await check('product cards remain independent and count overlapping physical quantities once',()=>{
  const pieces=[base(1,{piece_name:'PAINEL GALLARDO',manual_joinery:true,length:2000,width:1300,quantity:2}),base(2,{piece_name:'REGUA',quantity:3}),base(3,{piece_name:'MARANELLO',is_replacement:true})];
  const v=view(pieces,{category:'gallardo'});assert.equal(v.summary.special_quantity,5);assert.equal(v.summary.categories.gallardo,2);assert.equal(v.summary.categories.joinery,5);assert.equal(v.summary.categories.large,2);assert.equal(v.filtered_quantity,2);assert.equal(view(pieces,{category:'regua'}).filtered_quantity,3);assert.equal(view(pieces,{population:'replacement',category:'maranello'}).filtered_quantity,1);
});
await check('strict dimension boundaries: both sides above 1200, never height',()=>{
  for(const [length,width,height] of [[1200,800,2400],[800,1200,2400],[1200,1200,2400],[1200,1500,2400],[2400,800,2400],[800,2400,2400],[1200.01,800,2400]]) assert.equal(model.classifyConsultationPiece(base(1,{piece_name:'Painel',length,width,height})).categories.length,0);
  for(const [length,width] of [[1300,1250],[1200.01,1200.01],['1258.00','1800.00']]) assert.ok(model.classifyConsultationPiece(base(1,{piece_name:'Painel',length,width})).categories.includes('painel_grande'));
});
await check('large dimensions without panel identity remain reviewable',()=>{
  const c=model.classifyConsultationPiece(base(1,{piece_name:'Fundo',length:1500,width:1300}));assert.deepEqual(c.categories,['dimensao_especial']);assert.equal(c.needs_review,true);
});
await check('raw sheet dimensions are never used as piece dimensions',()=>{
  const c=model.classifyConsultationPiece(base(1,{material:'MDF 2750X1840X18'}));assert.deepEqual(c.categories,[]);
});
await check('material-only product terms do not create confirmed category',()=>{
  const c=model.classifyConsultationPiece(base(1,{material:'SORRENTO'}));assert.deepEqual(c.categories,[]);assert.equal(c.needs_review,true);
});
await check('missing, zero, negative and non-finite dimensions require review',()=>{
  for(const length of [null,undefined,0,-1,NaN,Infinity,'NaN','Infinity','']){const c=model.classifyConsultationPiece(base(1,{length,width:500}));assert.equal(c.needs_review,true);assert.equal(c.categories.length,0);}
});
await check('one known oversize side cannot satisfy both sides and missing dimensions require review',()=>{
  const c=model.classifyConsultationPiece(base(1,{piece_name:'Painel',length:null,width:1500}));assert.deepEqual(c.categories,[]);assert.equal(c.needs_review,true);
});
await check('French support has no standalone card while its identification stays available',()=>{
  assert.ok(!model.CONSULTATION_CATEGORIES.some(([code])=>code==='mao_francesa'));assert.equal(model.CATEGORY_LABELS.mao_francesa,'Mão francesa');assert.ok(model.classifyConsultationPiece(base(1,{piece_name:'MÃO FRANCESA'})).categories.includes('mao_francesa'));
});
await check('PaiLeo uses a special box and Painel Edi uses standard packaging without changing routes',()=>{
  for(const [piece_name,code,label] of [['PaiLeo','special_box','Embalagem especial: caixa'],['PAINEL EDI','standard_packaging','Embalagem padrão']]) {
    const p=base(1,{piece_name});const before=JSON.stringify(p);const c=model.classifyConsultationPiece(p);assert.equal(c.packaging.code,code);assert.equal(c.packaging.label,label);assert.equal(JSON.stringify(p),before);assert.equal(c.needs_review,false);
  }
  assert.equal(model.classifyConsultationPiece(base()).packaging,null);
  assert.equal(model.classifyConsultationPiece(base(1,{material:'PaiLeo'})).packaging,null);
});
await check('an editable panel that mentions PaiLeo is Painel Edi with standard packaging, not a packaging conflict',()=>{
  for(const piece_name of ['PaiLeo Painel Edi','PAINEL PAILEO EDIT 450X626X15 626X450X15X450MM ROSA INFINITO']) {
    const c=model.classifyConsultationPiece(base(1,{piece_name}));assert.deepEqual(c.categories,['painel_edi','joinery']);assert.equal(c.packaging.code,'standard_packaging');assert.equal(c.needs_review,false);
  }
});
await check('manual Gallardo pieces are special even without the original five named types',()=>{
  const pieces=[6,15].map((thickness,i)=>base(i+1,{piece_name:`PAINEL GALLARDO ZERO ${thickness}MM`,length:576,width:706,thickness,manual_joinery:true,requires_joinery:true,manual_joinery_reason:'Peça especial sem código de barras — baixa manual na Marcenaria',route_steps:['joinery','cut','separation','packaging']}));
  const v=view(pieces,{category:'joinery'});assert.equal(v.summary.special_quantity,2);assert.equal(v.summary.special_pending_quantity,2);assert.equal(v.summary.categories.joinery,2);assert.equal(v.summary.categories.gallardo,2);assert.equal(v.summary.categories.large,0);assert.equal(v.filtered_records,2);assert.equal(v.summary.review_records,0);assert.match(v.rows[0].classification.reasons.find(r=>r.category==='joinery').detail,/baixa manual/);
});
await check('joinery flags and localized production routes identify special joinery independently',()=>{
  for(const extra of [{requires_joinery:true},{route_steps:['Corte','Marcenaria']},{current_stage:'joinery'},{completed_steps:['Marcenaria']}]) assert.ok(model.classifyConsultationPiece(base(1,extra)).categories.includes('joinery'));
  assert.deepEqual(model.classifyConsultationPiece(base(1,{manual_joinery:false,requires_joinery:false})).categories,[]);
  assert.equal(view([base(1,{piece_name:'Painel Pivotante',manual_joinery:true,length:2100})]).summary.special_quantity,1);
});
await check('word boundaries avoid accidental substring matches',()=>assert.deepEqual(model.classifyConsultationPiece(base(1,{piece_name:'sorrentox antitamburato'})).categories,[]));
await check('component explanations do not assert assembled sets',()=>assert.match(model.classifyConsultationPiece(base(1,{piece_name:'CHAPA TAMBURATO 6MM'})).reasons[0].detail,/não conjuntos montados/));
await check('overlapping categories counted once in special total',()=>{
  const v=view([base(1,{piece_name:'Painel Tamburato',length:1500,width:1300})]);assert.equal(v.summary.quantity,1);assert.equal(v.summary.special_quantity,1);assert.equal(v.summary.categories.tamburato,1);assert.equal(v.summary.categories.large,1);
});
await check('duplicate IDs and inactive revisions cannot inflate totals',()=>{
  const p=base();const v=view([p,{...p},base(2,{is_active:false})]);assert.equal(v.summary.quantity,1);assert.equal(v.summary.records,1);
});
await check('cancelled and replaced active rows never inflate any composition totals',()=>{
  const statuses=['cancelled','canceled',' CANCELADA ','Cancelado','replaced','Substituída','substituido'];
  const pieces=[base(1,{piece_name:'Sorrento'})];
  statuses.forEach((status,i)=>pieces.push(base(i+2,{status,piece_name:'Painel Tamburato',length:1500,width:1300,quantity:99,is_blocked:true,is_replacement:i%2===0})));
  const v=view(pieces);assert.equal(v.summary.quantity,1);assert.equal(v.summary.records,1);assert.equal(v.summary.special_quantity,1);
  assert.equal(v.summary.special_pending_quantity,1);assert.equal(v.summary.categories.tamburato,0);assert.equal(v.summary.replacement_quantity,0);
  assert.equal(view(pieces,{population:'replacement'}).summary.records,0);
  assert.equal(view(['completed','shipped','blocked'].map((status,i)=>base(i+1,{status}))).summary.quantity,3);
});
await check('replacement composition stays separate',()=>{
  const pieces=[base(),base(2,{is_replacement:true,piece_name:'Pivotante'})];assert.equal(view(pieces).summary.quantity,1);assert.equal(view(pieces).summary.replacement_quantity,1);assert.equal(view(pieces,{population:'replacement'}).summary.special_quantity,1);
});
await check('rework marker is not a new physical piece',()=>assert.equal(view([base(1,{is_rework:true})]).summary.quantity,1));
await check('invalid quantities are not invented',()=>{
  const v=view([base(1,{quantity:null}),base(2,{quantity:0}),base(3,{quantity:-2})]);assert.equal(v.summary.quantity,0);assert.equal(v.summary.invalid_quantity_records,3);
});
await check('positive quantities are aggregated, not row-counted',()=>assert.equal(view([base(1,{quantity:3}),base(2)]).summary.quantity,4));
await check('single cut never implies route completion',()=>assert.equal(model.consultationProgress(base(1,{completed_steps:['cut'],status:'completed'})).state,'pending'));
await check('standby packaging and shipping are excluded from production completion',()=>assert.equal(model.consultationProgress(base(1,{route_steps:['cut','separation','packaging','shipping'],completed_steps:['cut','separation']})).state,'completed'));
await check('localized finish stages and mixed-language completion use canonical aliases',()=>{
  const p=base(1,{route_steps:['Corte','Bordo','Furação','Usinagem CNC','Marcenaria','Separação','Embalagem','Expedição'],completed_steps:['cut','edge','drill','cnc','joinery','separation']});
  const progress=model.consultationProgress(p);assert.equal(progress.state,'completed');
  assert.deepEqual(progress.required_steps,['cut','edge','drill','cnc','joinery','separation']);assert.deepEqual(progress.pending_steps,[]);
  assert.equal(model.consultationProgress({...p,route_steps:['cut','edge','packaging','shipping'],completed_steps:['Corte','Borda']}).state,'completed');
  const v=view([{...p,piece_name:'Tamburato'}]);assert.equal(v.summary.special_pending_quantity,0);
});
await check('unknown route is not silently completed',()=>assert.equal(model.consultationProgress(base(1,{route_steps:[]})).state,'unknown'));
await check('blocked state remains visible even after recorded steps',()=>assert.equal(model.consultationProgress(base(1,{completed_steps:['cut','separation'],is_blocked:true})).state,'blocked'));
await check('summary covers all rows, not only first page',()=>{
  const p=Array.from({length:125},(_,i)=>base(i+1));const v=view(p,{page:2});assert.equal(v.summary.quantity,125);assert.equal(v.rows.length,50);assert.equal(v.rows[0].traceability_code,'00000051');
});
await check('filtering does not change scope summary and page clamps safely',()=>{
  const v=view([base(),base(2,{piece_name:'Sorrento'})],{category:'sorrento',page:10});assert.equal(v.summary.quantity,2);assert.equal(v.filtered_records,1);assert.equal(v.page,1);
});
await check('barcodes retain leading zeros',()=>assert.equal(view([base()]).rows[0].traceability_code,'00000001'));
await check('target validation rejects invalid identifiers and modes',()=>{
  assert.equal(model.isConsultationTarget('order',id(1)),true);assert.equal(model.isConsultationTarget('admin',id(1)),false);assert.equal(model.isConsultationTarget('order','1'),false);
});

// Link the real service module to an in-memory query adapter. No external requests or credentials.
let currentSector=id(900),calls=0,failAt=-1,changeAt=-1;
let tables={};
class Query {
  constructor(table){this.table=table;this.filters=[];this.limitN=Infinity;this.count=false;this.head=false;this.single=false;}
  select(columns,opts={}){this.columns=columns.split(',').map(column=>column.includes(':') ? column.split(':')[0] : column);this.count=opts?.count==='exact';this.head=Boolean(opts?.head);return this;}
  eq(k,v){this.filters.push(r=>k.split('.').reduce((value,key)=>value?.[key],r)===v);return this;}
  or(expression){
    if(expression==='piece_code.is.null,piece_code.eq.""')this.filters.push(r=>r.piece_code==null || r.piece_code==='');
    else if(expression===`status.is.null,status.not.in.(${model.CONSULTATION_EXCLUDED_STATUSES.join(',')})`)this.filters.push(r=>r.status==null || !model.CONSULTATION_EXCLUDED_STATUSES.includes(r.status));
    else if(expression.startsWith('and(')){
      const pairs=[...expression.matchAll(/and\(pcp_import_batch_id\.eq\.("(?:[^"\\]|\\.)*"),order_number\.eq\.("(?:[^"\\]|\\.)*")\)/g)];
      assert.equal(pairs.map(match=>match[0]).join(','),expression);
      this.filters.push(row=>pairs.some(([,batch,order])=>row.pcp_import_batch_id===JSON.parse(batch) && row.order_number===JSON.parse(order)));
    } else {
      const clauses=[...expression.matchAll(/([a-z_]+)\.(eq|ilike|in)\.("(?:[^"\\]|\\.)*"|\((?:"(?:[^"\\]|\\.)*",?)+\))(?=,|$)/g)];
      assert.equal(clauses.map(match=>match[0]).join(','),expression,'raw filter literals must remain inside the quoted grammar');
      const predicates=clauses.map(([,field,operator,literal])=>{
        const value=JSON.parse(operator==='in' ? literal.replace(/^\(|\)$/g,part=>part==='(' ? '[' : ']') : literal), query=new Query(this.table);
        if(operator==='eq')query.eq(field,value);else if(operator==='in')query.in(field,value);else query.ilike(field,value);
        return query.filters[0];
      });
      this.filters.push(row=>predicates.some(predicate=>predicate(row)));
    }
    return this;
  }
  is(k,v){this.filters.push(r=>v===null ? r[k]===null || r[k]===undefined : r[k]===v);return this;}
  in(k,vs){this.filters.push(r=>vs.includes(r[k]));return this;}
  gt(k,v){this.filters.push(r=>r[k]>v);return this;}
  ilike(k,pattern){
    let re='';for(let i=0;i<pattern.length;i++){const ch=pattern[i];if(ch==='\\' && i+1<pattern.length){re+=pattern[++i].replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}else if(ch==='%') re+='.*';else if(ch==='_') re+='.';else re+=ch.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
    const rx=new RegExp(`^${re}$`,'i');this.filters.push(r=>rx.test(String(r[k]||'')));return this;
  }
  order(k,opts){this.orderK=k;this.ascending=opts?.ascending;return this;}
  limit(n){this.limitN=n;return this;}
  range(first,last){this.offset=first;this.limitN=last+1;return this;}
  maybeSingle(){this.single=true;return this;}
  async abortSignal(signal){
    calls++;if(signal?.aborted) return {error:{message:'aborted'}};
    if(calls===failAt) return {error:{code:'NETWORK'}};
    if(calls===changeAt) currentSector=id(901);
    let rows=(tables[this.table]||[]).filter(r=>!r.sector_id || r.sector_id===currentSector).filter(r=>this.filters.every(f=>f(r)));
    if(this.head && this.table==='production_pieces' && this.count && tables.__changeCount) rows=rows.slice(1);
    const count=this.count ? rows.length : null;
    if(this.orderK) rows.sort((a,b)=>String(a[this.orderK]).localeCompare(String(b[this.orderK]))*(this.ascending ? 1 : -1));
    rows=rows.slice(this.offset||0,this.limitN).map(r=>Object.fromEntries(this.columns.filter(k=>k in r).map(k=>[k,r[k]])));
    return {data:this.head ? null : this.single ? rows[0]||null : rows,count,error:null};
  }
}
let pageAccess=true, accessError=null,bundleReply=null,bundleCalls=0,mobileSearch=async()=>({rows:[],has_more:false});
const client={from:table=>new Query(table),rpc:name=>{if(name==='get_general_lot_consultation_v1')return {abortSignal:async()=>{bundleCalls++;return bundleReply?{data:bundleReply,error:null}:{data:null,error:{code:'PGRST202'}};}};assert.equal(name,'can_view_order_consultation');return {abortSignal:async()=>({data:pageAccess,error:accessError})};}};
const context=vm.createContext({console,DOMException,AbortController,URL,Date,Map,Set,Number,String,Array,Promise,Error});
const source=await readFile(new URL('../../src/lib/orderConsultationService.js',import.meta.url),'utf8');
const service=new vm.SourceTextModule(source,{context});
await service.link(async spec=>{
  let exports;
  if(spec==='@/lib/supabaseClient') exports={supabase:client};
  else if(spec==='@/lib/sectorWorkspaceRuntime.mjs') exports={getWorkspaceContext:()=>({id:currentSector})};
  else if(spec==='./orderConsultationModel.mjs') exports=model;
  else if(spec==='./pieceMachining.mjs') exports=machining;
  else if(spec==='./pieceTraceability.mjs') exports=pieceTraceability;
  else if(spec==='./pcpRework.mjs') exports=pcpRework;
  else if(spec==='./orderConsultationLifecycle.mjs') exports=lifecycle;
  else if(spec==='./pieceMeasureSearch.mjs') exports=measures;
  else if(spec==='./consultationIdentifierReadCache') exports=readCache;
  else if(spec==='./consultationReadApi.mjs') exports=readApi;
  else if(spec==='./orderConsultationViewRequest') exports=viewRequest;
  else if(spec==='./consultationLotLoads.mjs') exports=lotLoads;
  else if(spec==='./mobilePieceSearchService') exports={MOBILE_PIECE_SEARCH_MAX_OFFSET:300,searchMobilePieces:async(...args)=>mobileSearch(...args)};
  else throw new Error(`Unexpected import ${spec}`);
  return new vm.SyntheticModule(Object.keys(exports),function(){for(const [key,value] of Object.entries(exports))this.setExport(key,value);},{context});
});
await service.evaluate();
const api=service.namespace;
const setup=(count=2)=>{
  currentSector=id(900);calls=0;bundleReply=null;bundleCalls=0;failAt=-1;changeAt=-1;pageAccess=true;accessError=null;
  tables={production_orders:[{id:id(800),order_number:'143364',order_code:'143364',customer_name:'Cliente de teste',created_at:'2026-01-01',sector_id:id(900)}],
    production_lots:[{id:id(801),lot_code:'143364',order_number:'143364',production_order_id:id(800),order_id:id(800),pcp_import_batch_id:id(802),created_at:'2026-01-01',sector_id:id(900)}],
    promob_import_batches:[{id:id(802),general_lot_code:'15855',file_name:'teste.csv',created_at:'2026-01-01',sector_id:id(900)}],
    production_pieces:Array.from({length:count},(_,i)=>base(i+1,{production_order_id:id(800),lot_id:id(801),pcp_import_batch_id:id(802),sector_id:id(900)}))};
};
await check('searches exact load codes and joins orders within the correct batch and sector',async()=>{
  setup();
  tables.pcp_order_load_assignments=[
    {batch_id:id(802),order_number:'143364',load_code:'004',sector_id:id(900)},
    {batch_id:id(803),order_number:'143364',load_code:'004',sector_id:id(901)},
    {batch_id:id(804),order_number:'143364',load_code:'0041',sector_id:id(900)},
  ];
  tables.production_lots.push(
    {...tables.production_lots[0],id:id(811),pcp_import_batch_id:id(803)},
    {...tables.production_lots[0],id:id(812),pcp_import_batch_id:id(804)},
    {...tables.production_lots[0],id:id(813),order_number:'143365'},
  );
  const result=await api.searchOrderConsultation({mode:'load',text:'004'},id(900));
  assert.deepEqual(Array.from(result.options,row=>[row.id,row.code,row.kind]),[[id(801),'004','lot']]);
  assert.equal((await api.searchOrderConsultation({mode:'load',text:'4'},id(900))).options.length,0);
});
await check('load search paginates orders without discarding the following page',async()=>{
  setup();
  const orders=Array.from({length:21},(_,i)=>String(i+100));
  tables.pcp_order_load_assignments=orders.map(order_number=>({batch_id:id(802),order_number,load_code:'005'}));
  tables.production_lots=orders.map((order_number,i)=>({id:id(i+901),order_number,pcp_import_batch_id:id(802),sector_id:id(900)}));
  const first=await api.searchOrderConsultation({mode:'load',text:'005'},id(900));
  const second=await api.searchOrderConsultation({mode:'load',text:'005',after:first.next_after},id(900));
  assert.equal(first.options.length,20);
  assert.equal(second.options.length,1);
  assert.equal(second.has_more,false);
  assert.ok(!first.options.some(option=>option.id===second.options[0].id));
});
await check('consolidated load includes orders beyond the results page, with exact sector and batch membership',async()=>{
  setup(1002);
  const orderNumbers=Array.from({length:21},(_,i)=>String(i+100));
  tables.pcp_order_load_assignments=orderNumbers.map((order_number,i)=>({batch_id:i<20?id(802):id(805),order_number,load_code:'00_6',sector_id:id(900)}));
  tables.pcp_order_load_assignments.push(
    {batch_id:id(803),order_number:'100',load_code:'00_6',sector_id:id(901)},
    {batch_id:id(804),order_number:'100',load_code:'00A6',sector_id:id(900)});
  tables.production_lots=orderNumbers.map((order_number,i)=>({
    id:id(i+801),order_number,pcp_import_batch_id:i<20?id(802):id(805),sector_id:id(900)}));
  tables.production_lots.push(
    {id:id(822),order_number:'100',pcp_import_batch_id:id(803),sector_id:id(901)},
    {id:id(823),order_number:'100',pcp_import_batch_id:id(804),sector_id:id(900)});
  tables.production_pieces.push(
    base(1101,{lot_id:id(821),pcp_import_batch_id:id(805),sector_id:id(900)}),
    base(1102,{lot_id:id(822),pcp_import_batch_id:id(803),sector_id:id(901)}),
    base(1103,{lot_id:id(823),pcp_import_batch_id:id(804),sector_id:id(900)}),
    base(1104,{lot_id:id(821),pcp_import_batch_id:id(805),sector_id:id(900),status:'cancelled'}));
  const result=await api.loadOrderConsultation({kind:'load',id:'00_6'},id(900));
  assert.equal(result.target.code,'00_6');
  assert.equal(result.target.description,'21 pedidos vinculados');
  assert.deepEqual(Array.from(result.target.load_orders),orderNumbers);
  assert.equal(result.rows.length,1003);
  assert.equal(result.rows.find(row=>row.id===id(1101))?.order_number,'120');
  assert.equal(result.rows.every(row=>row.pcp_order_load_code==='00_6'),true);
  assert.equal(model.buildConsultationView(result,{page:21}).filtered_records,1003);
});
await check('consolidated load rejects missing links and respects consultation access and sector changes',async()=>{
  setup();
  tables.pcp_order_load_assignments=[{batch_id:id(802),order_number:'143364',load_code:'0004'}];
  pageAccess=false;
  await assert.rejects(api.loadOrderConsultation({kind:'load',id:'0004'},id(900)),/Acesso não autorizado/);
  assert.equal(calls,0);
  pageAccess=true;
  changeAt=1;
  await assert.rejects(api.loadOrderConsultation({kind:'load',id:'0004'},id(900)),/setor mudou/);
  currentSector=id(900);
  changeAt=-1;
  tables.production_lots=[];
  await assert.rejects(api.loadOrderConsultation({kind:'load',id:'0004'},id(900)),/vínculos dos pedidos da carga mudaram/);
});
await check('a finished load and its closed lots remain consultable read-only',async()=>{
  setup(1);
  tables.pcp_order_load_assignments=[{batch_id:id(802),order_number:'143364',load_code:'0004'}];
  tables.production_lots[0].status='completed';
  const result=await api.loadOrderConsultation({kind:'load',id:'0004'},id(900));
  assert.equal(result.found,true);
  assert.equal(result.target.production_closed,true);
  assert.equal(result.rows.length,1);
  const lot=await api.loadOrderConsultation({kind:'lot',id:id(801)},id(900));
  assert.equal(lot.found,true);assert.equal(lot.target.production_closed,true);
});
await check('service reads every page beyond 500, without truncation',async()=>{
  setup(601);const s=await api.loadOrderConsultation({kind:'order',id:id(800)},id(900));assert.equal(s.rows.length,601);assert.equal(model.buildConsultationView(s).summary.quantity,601);
});
await check('service loads manual joinery evidence from selected database fields',async()=>{
  setup();Object.assign(tables.production_pieces[0],{piece_name:'PAINEL GALLARDO ZERO 6MM',manual_joinery:true,manual_joinery_reason:'Baixa manual de peça especial',requires_joinery:true});
  const s=await api.loadOrderConsultation({kind:'order',id:id(800)},id(900));const v=model.buildConsultationView(s,{category:'joinery'});assert.equal(v.summary.special_quantity,1);assert.equal(v.filtered_records,1);assert.equal(v.rows[0].requires_joinery,true);assert.equal(v.rows[0].classification.reasons.find(r=>r.category==='joinery').detail,'Baixa manual de peça especial');
});
await check('service follows lot fallback when direct order link is missing',async()=>{
  setup();tables.production_pieces[0].production_order_id=null;const s=await api.loadOrderConsultation({kind:'order',id:id(800)},id(900));assert.equal(s.rows.length,2);
});
await check('general lot includes all linked orders without duplicating fallback pieces',async()=>{
  setup();tables.production_pieces[0].pcp_import_batch_id=null;const s=await api.loadOrderConsultation({kind:'general_lot',id:id(802)},id(900));assert.equal(s.rows.length,2);assert.equal(s.rows[0].general_lot_code,'15855');
  assert.equal(s.target.completion_batches.length,1);assert.equal(s.target.completion_batches[0].id,id(802));
});
await check('order completion choices come from its authorized import UUIDs, not another batch with the same lot code',async()=>{
  setup();tables.promob_import_batches.push({id:id(803),general_lot_code:'15855',file_name:'outro-setor.csv',sector_id:id(901)});
  const s=await api.loadOrderConsultation({kind:'order',id:id(800)},id(900));
  assert.equal(s.target.completion_batches.length,1);assert.equal(s.target.completion_batches[0].id,id(802));
  assert.equal(s.target.completion_batches[0].file_name,'teste.csv');
});
await check('machining code uses P/Q programs and never invents a program from the imported Item',async()=>{
  setup();Object.assign(tables.production_pieces[0],{piece_code:'ITEM-N',machining_side_a:'000123.USI'});tables.production_pieces[1].pcp_item={product_code:'SOR03.000019541'};
  const s=await api.loadOrderConsultation({kind:'order',id:id(800)},id(900));
  assert.equal(s.rows[0].machining_code,'000123.USI');assert.equal(s.rows[1].machining_code,null);
});
await check('closed retained PCP imports open read-only from the normal lookup and from the PCP shortcut',async()=>{
  setup();tables.promob_import_batches[0].production_archived=true;
  const normal=await api.loadOrderConsultation({kind:'general_lot',id:id(802)},id(900));
  assert.equal(normal.found,true);assert.equal(normal.target.production_closed,true);assert.equal(normal.rows.length,2);
  const historical=await api.loadOrderConsultation({kind:'general_lot',id:id(802),source:'pcp'},id(900));
  assert.equal(historical.found,true);assert.equal(historical.target.production_closed,true);assert.equal(historical.rows.length,2);
  assert.equal(tables.promob_import_batches[0].production_archived,true);
});
await check('orders inherit PCP closure without mistaking an ordinary completed import for closed production',async()=>{
  setup();tables.promob_import_batches[0].production_closed_at='2026-10-21T10:00:00Z';
  const normal=await api.loadOrderConsultation({kind:'order',id:id(800)},id(900));assert.equal(normal.found,true);assert.equal(normal.target.production_closed,true);assert.equal(normal.rows.length,2);
  const historical=await api.loadOrderConsultation({kind:'order',id:id(800),source:'pcp'},id(900));assert.equal(historical.rows.length,2);assert.equal(historical.target.production_closed,true);
  setup();tables.promob_import_batches[0].status='completed';
  const open=await api.loadOrderConsultation({kind:'general_lot',id:id(802)},id(900));assert.equal(open.found,true);assert.equal(open.target.production_closed,false);
});
await check('piece search finds measures or descriptions in every lot, closed ones included, with bounded pages',async()=>{
  setup();const calls=[];
  const found=(n,extra={})=>({id:id(n),traceability_code:'000'+n,piece_name:'LATERAL',length:450,width:96,thickness:15,order_number:'15921',general_lot_code:'0015921',machining_side_a:'000123.USI',is_replacement:false,is_active:true,status:'completed',...extra});
  mobileSearch=async(request)=>{calls.push(request);return {has_more:true,rows:[{...found(950),traceability_code:'00012345'},found(951,{is_active:false}),found(952,{status:'cancelled'}),found(953,{status:'replaced'})]};};
  const byMeasure=await api.searchOrderConsultation({mode:'piece',text:'450x96x15',attempt:1},id(900));
  assert.equal(JSON.stringify(calls[0]),JSON.stringify({query:'',filters:{measure_search:'450x96x15'},limit:20,offset:0,sectorId:id(900)}));
  // Inactive, cancelled and replaced revisions cannot be opened: never offered.
  assert.equal(byMeasure.options.length,1);
  assert.equal(byMeasure.options[0].kind,'piece');assert.equal(byMeasure.options[0].code,'00012345');
  assert.match(byMeasure.options[0].context,/450 x 96 x 15 mm/);assert.match(byMeasure.options[0].context,/Lote 0015921/);
  assert.equal(byMeasure.next_after,20);
  await api.searchOrderConsultation({mode:'piece',text:'lateral',after:20,attempt:2},id(900));
  assert.equal(JSON.stringify(calls[1]),JSON.stringify({query:'lateral',filters:{},limit:20,offset:20,sectorId:id(900)}));
  await assert.rejects(api.searchOrderConsultation({mode:'piece',text:'ab',attempt:3},id(900)),/3 caracteres/);
  mobileSearch=async()=>{throw Object.assign(new Error('raw'),{code:'42501'});};
  await assert.rejects(api.searchOrderConsultation({mode:'piece',text:'lateral',attempt:4},id(900)),/Acesso não autorizado/);
  mobileSearch=async()=>({rows:[],has_more:false});
});
await check('service selects registered material and color without extra requests',async()=>{
  setup();Object.assign(tables.production_pieces[0],{material:'MDF GIANDUIA TRAMA',color:'COR CAVA TITANIO TRAMA'});
  const s=await api.loadOrderConsultation({kind:'order',id:id(800)},id(900));
  assert.equal(s.rows[0].material,'MDF GIANDUIA TRAMA');assert.equal(s.rows[0].color,'COR CAVA TITANIO TRAMA');
});
await check('label metadata uses the real customer of each piece order, not the first customer in the load',async()=>{
  setup();Object.assign(tables.production_pieces[0],{module_name:'MOD-001',edge_front:'B1',grain_direction:'horizontal'});
  const s=await api.loadOrderConsultation({kind:'order',id:id(800)},id(900));
  assert.equal(s.rows[0].customer_name,'Cliente de teste');assert.equal(s.rows[0].module_name,'MOD-001');assert.equal(s.rows[0].edge_front,'B1');
});
await check('label source enrichment groups physical identifiers by batch, without reading an entire import',async()=>{
  setup(101);tables.pcp_import_rows=tables.production_pieces.map((p,i)=>({batch_id:id(802),barcode_normalized:p.traceability_code,row_number:i+1,raw_cells:['PCP'],normalized_payload:{lineSequence:String(i+1)}}));
  const pieces=tables.production_pieces.map(p=>({...p,pcp_import_batch_id:id(802)}));
  const sources=await api.loadPieceLabelSources(pieces,id(900));assert.equal(sources.length,101);assert.equal(calls,2);
});
await check('label source reads fail closed after permission denial or an in-flight workspace switch',async()=>{
  setup();pageAccess=false;await assert.rejects(api.loadPieceLabelSources([],id(900)),/Acesso não autorizado/);assert.equal(calls,0);
  setup();changeAt=1;await assert.rejects(api.loadPieceLabelSources([{pcp_import_batch_id:id(802),traceability_code:'00000001'}],id(900)),/setor mudou/);
});
await check('barcode search uses full string, including leading zeros',async()=>{
  setup();const s=await api.searchOrderConsultation({mode:'barcode',text:'00000001'},id(900));assert.equal(s.options[0].id,id(1));assert.equal(s.options[0].kind,'piece');
  assert.equal(s.options[0].traceability_code,'00000001','search cards receive the real physical identifier with leading zeros');
  const exact=await api.loadOrderConsultation(s.options[0],id(900));assert.deepEqual(Array.from(exact.rows,p=>p.id),[id(1)]);assert.equal(exact.target.kind,'piece');assert.equal(exact.target.order_id,id(800));assert.equal(exact.rows[0].order_number,'143364');
  const absent=await api.searchOrderConsultation({mode:'barcode',text:'1'},id(900));assert.equal(absent.options.length,0);
});
await check('a scanned label finds the original piece and its rework piece, and nothing else',async()=>{
  setup();tables.production_pieces.push({...tables.production_pieces[0],id:id(71),traceability_code:'00000001-AT1'},{...tables.production_pieces[0],id:id(72),traceability_code:'00000011'});
  const s=await api.searchOrderConsultation({mode:'barcode',text:'00000001'},id(900));assert.deepEqual(Array.from(s.options,p=>p.traceability_code),['00000001','00000001-AT1']);
});
await check('exact machining searches use sides A and B and preserve Item lookup without guessing programs',async()=>{
  setup(4);Object.assign(tables.production_pieces[0],{piece_code:'MOD.001',pcp_item:{product_code:'MOD.001'}});
  Object.assign(tables.production_pieces[1],{machining_side_a:'MOD.001'});
  Object.assign(tables.production_pieces[2],{piece_code:'OTHER',pcp_item:{product_code:'MOD.001'}});
  Object.assign(tables.production_pieces[3],{piece_code:'',machining_side_b:'MOD.001'});
  const result=await api.searchOrderConsultation({mode:'barcode',text:'MOD.001'},id(900));assert.deepEqual(Array.from(result.options,p=>p.id),[id(1),id(2),id(4)]);
  for(const option of result.options){assert.equal(option.kind,'piece');assert.match(option.context,/Pedido 143364/);}
  for(const text of ['MOD','%','_','*','MOD.0010']) assert.equal((await api.searchOrderConsultation({mode:'barcode',text},id(900))).options.length,0);
});
await check('shared machining codes paginate without skipping, duplicating or selecting an arbitrary piece',async()=>{
  setup(61);for(const p of tables.production_pieces)p.machining_side_b='SHARED.01';
  const first=await api.searchOrderConsultation({mode:'barcode',text:'SHARED.01'},id(900));assert.equal(first.options.length,30);assert.equal(first.has_more,true);
  const second=await api.searchOrderConsultation({mode:'barcode',text:'SHARED.01',after:first.next_after},id(900));assert.equal(second.options.length,30);assert.equal(second.has_more,true);
  const third=await api.searchOrderConsultation({mode:'barcode',text:'SHARED.01',after:second.next_after},id(900));assert.equal(third.options.length,1);assert.equal(third.has_more,false);
  const ids=[...first.options,...second.options,...third.options].map(p=>p.id);assert.equal(new Set(ids).size,61);assert.deepEqual(ids,Array.from({length:61},(_,i)=>id(i+1)));
});
await check('piece queries preserve active-state, workspace and permission boundaries',async()=>{
  setup();tables.production_pieces[0].is_active=false;assert.equal((await api.searchOrderConsultation({mode:'barcode',text:'00000001'},id(900))).options.length,0);
  assert.equal((await api.loadOrderConsultation({kind:'piece',id:id(1)},id(900))).found,false);
  setup();currentSector=id(901);assert.equal((await api.loadOrderConsultation({kind:'piece',id:id(1)},id(901))).found,false);
  assert.equal((await api.searchOrderConsultation({mode:'barcode',text:'00000001'},id(901))).options.length,0);
  setup();pageAccess=false;await assert.rejects(api.loadOrderConsultation({kind:'piece',id:id(1)},id(900)),/Acesso não autorizado/);assert.equal(calls,0);
});
await check('cancelled records do not hide a valid exact code beyond the first search page',async()=>{
  setup(61);for(const p of tables.production_pieces){p.machining_side_a='VALID.01';p.status='cancelled';}tables.production_pieces[60].status='planned';
  const result=await api.searchOrderConsultation({mode:'barcode',text:'VALID.01'},id(900));assert.deepEqual(Array.from(result.options,p=>p.id),[id(61)]);assert.equal(result.has_more,false);
});
await check('replacement and unlinked pieces load only themselves without opening an entire order',async()=>{
  setup();Object.assign(tables.production_pieces[0],{is_replacement:true,lot_id:null,production_order_id:null,pcp_import_batch_id:null});
  const exact=await api.loadOrderConsultation({kind:'piece',id:id(1)},id(900));assert.equal(exact.rows.length,1);assert.equal(exact.rows[0].is_replacement,true);assert.equal(exact.target.order_id,undefined);
});
await check('wildcards in input are literal, not an unrestricted search',async()=>{
  setup();assert.equal((await api.searchOrderConsultation({mode:'order',text:'%'},id(900))).options.length,0);
});
await check('order aliases use two bounded reads and physical code aliases one instead of four repeated reads',async()=>{
  setup();await api.searchOrderConsultation({mode:'order',text:'143364'},id(900));assert.equal(calls,2);
  setup();tables.production_pieces[0].order_number='143364';await api.searchOrderConsultation({mode:'barcode',text:'00000001'},id(900));assert.equal(calls,1);
});
await check('an older exact primary order number remains visible ahead of newer partial alias matches',async()=>{
  setup();const exact={...tables.production_orders[0],created_at:'2020-01-01'};
  tables.production_orders=Array.from({length:40},(_,i)=>({...exact,id:id(1000+i),order_number:'999'+i,order_code:'999'+i,customer_order_number:'143364-'+i,created_at:'2026-01-01'}));
  tables.production_orders.push(exact);
  const result=await api.searchOrderConsultation({mode:'order',text:'143364'},id(900));assert.equal(result.options[0].id,exact.id);assert.equal(result.options[0].code,'143364');assert.equal(result.has_more,true);
});
await check('reserved PostgREST punctuation and LIKE wildcards remain literal values',async()=>{
  for(const code of ['ITEM,(42).A','ITEM"quoted','ITEM\\path','ITEM%_()']) {
    setup();tables.production_pieces[0].machining_side_a=code;
    const result=await api.searchOrderConsultation({mode:'barcode',text:code},id(900));assert.equal(result.options.length,1);assert.equal(result.options[0].id,id(1));
    tables.production_orders[0].order_number=code;
    assert.equal((await api.searchOrderConsultation({mode:'order',text:code},id(900))).options.length,1);
  }
});
await check('repeated order-code matches are deduplicated',async()=>{
  setup();assert.equal((await api.searchOrderConsultation({mode:'order',text:'143364'},id(900))).options.length,1);
});
await check('unavailable sector-scoped target exposes no composition',async()=>{
  setup();currentSector=id(901);const s=await api.loadOrderConsultation({kind:'order',id:id(800)},id(901));assert.equal(s.found,false);assert.equal(s.rows,undefined);
});
await check('client workspace change discards in-flight results',async()=>{
  setup();changeAt=1;await assert.rejects(api.loadOrderConsultation({kind:'order',id:id(800)},id(900)),/setor mudou/);
});
await check('network failure never becomes a partial total',async()=>{
  setup(601);failAt=6;await assert.rejects(api.loadOrderConsultation({kind:'order',id:id(800)},id(900)),/Não foi possível/);
});
await check('changed record counts are detected before totals are returned',async()=>{
  setup();tables.__changeCount=true;await assert.rejects(api.loadOrderConsultation({kind:'order',id:id(800)},id(900)),/dados mudaram/);
});
await check('aborted reads stop before any data is used',async()=>{
  setup();const ac=new AbortController();ac.abort();await assert.rejects(api.loadOrderConsultation({kind:'order',id:id(800)},id(900),ac.signal),/cancelada/);assert.equal(calls,0);
});

await check('explicitly denied consultation performs no production table reads',async()=>{
  setup();pageAccess=false;
  await assert.rejects(api.searchOrderConsultation({mode:'order',text:'143364'},id(900)),/Acesso não autorizado/);
  await assert.rejects(api.loadOrderConsultation({kind:'order',id:id(800)},id(900)),/Acesso não autorizado/);
  assert.equal(calls,0);
});
await check('access validation fails closed without displaying stale data',async()=>{
  setup();accessError={code:'NETWORK'};
  await assert.rejects(api.loadOrderConsultation({kind:'order',id:id(800)},id(900)),/validar a permissão/);
  assert.equal(calls,0);
});
await check('one complete server bundle preserves the original composition and parent context without sequential table reads',async()=>{
 setup(1201);const legacy=await api.loadOrderConsultation({kind:'general_lot',id:id(802)},id(900));
 calls=0;bundleCalls=0;bundleReply={version:1,complete:true,found:true,sector_id:id(900),batch_id:id(802),record:tables.promob_import_batches[0],lots:tables.production_lots,pieces:tables.production_pieces.map(({sector_id,...piece})=>piece),orders:tables.production_orders,batches:tables.promob_import_batches,piece_count:1201};
 const fast=await api.loadOrderConsultation({kind:'general_lot',id:id(802)},id(900));
 assert.deepEqual(fast.rows,legacy.rows);assert.deepEqual(fast.target,legacy.target);assert.equal(calls,0);assert.equal(bundleCalls,1);
});
await check('an incomplete or foreign server bundle never becomes a partial consultation total',async()=>{
 setup();bundleReply={version:1,complete:false,found:true,sector_id:id(900),batch_id:id(802)};
 await assert.rejects(api.loadOrderConsultation({kind:'general_lot',id:id(802)},id(900)),/consulta completa/);assert.equal(calls,0);
 bundleReply={...bundleReply,complete:true,sector_id:id(901)};
 await assert.rejects(api.loadOrderConsultation({kind:'general_lot',id:id(802)},id(900)),/consulta completa/);assert.equal(calls,0);
});
console.log(`\n${passed} checks passed. No production data or external services were modified.`);


