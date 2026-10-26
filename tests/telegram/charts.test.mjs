import test from 'node:test';
import assert from 'node:assert/strict';
import {renderReportCharts,chartRows,frozenChartBytes,dashboardMetrics,REPORT_CHART_DESIGN,REPORT_CHART_VERSION} from '../../supabase/functions/_shared/reportChart.mjs';
import {sendTelegramPhoto,reportDeliveryParts} from '../../supabase/functions/_shared/telegramTransport.mjs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {REPORT_LOGO_PNG_BASE64,REPORT_LOGO_SHA256} from '../../supabase/functions/_shared/reportChartBrand.mjs';
const snapshot=()=>({reportId:'synthetic',revision:1,sector:{id:'synthetic-sector',name:'LSM'},productiveDate:'2026-10-08',generatedAt:'2026-10-09T15:00:00Z',timezone:'America/Sao_Paulo',period:{mode:'last_productive_day'},filters:{cells:['Corte','Bordo','Embalagem'],shifts:['1º Turno']},coverage:{complete:true,eligibleRows:3},observations:[],summary:{byCell:[
 {cell:'Corte',unitLabel:'peças',target:150,realized:136,efficiencyTarget:136/150*100,entries:1},
 {cell:'Bordo',unitLabel:'metros',target:10,realized:12,efficiencyTarget:120,entries:1},
 {cell:'Embalagem',unitLabel:'peças',target:100,realized:0,efficiencyTarget:null,entries:0},
 {cell:'Serra',unitLabel:'chapas',target:2,realized:0,efficiencyTarget:null,entries:1,measurementPending:true},
],totalsByUnit:[]}});
test('chart preserves canonical goals, attainment and units without plotting absent measurements as zero',()=>{
 const rows=chartRows(snapshot());
 assert.deepEqual(rows[0],{cell:'Corte',unit:'peças',target:150,realized:136,attainment:136/150*100,note:null});
 assert.equal(rows[1].unit,'metros');assert.equal(rows[1].attainment,120);
 assert.equal(rows[2].realized,null);assert.equal(rows[2].attainment,null);assert.equal(rows[2].note,'Sem apontamentos');
 assert.equal(rows[3].realized,null);assert.equal(rows[3].attainment,null);assert.equal(rows[3].note,'Medição física pendente');
 const pending=snapshot();pending.summary.byCell[3].efficiencyTarget=100;
 assert.equal(chartRows(pending)[3].attainment,null,'pending physical measurement must not produce a goal bar');
 assert.throws(()=>chartRows({...snapshot(),coverage:{complete:false}}),/REPORT_QUERY_INCOMPLETE/);
});
test('frozen PNG has bounded dimensions and detects altered bytes; photo parts retain stable indexes',async()=>{
 const started=performance.now(),snap=snapshot();snap.charts=await renderReportCharts(snap);
 const chart=snap.charts[0],bytes=await frozenChartBytes(chart);
 assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 assert.equal(bytes.readUInt32BE(16),1000);assert.equal(bytes.readUInt32BE(20),908);
 assert.equal(chart.design,REPORT_CHART_DESIGN);assert.equal(chart.version,REPORT_CHART_VERSION);
 assert.equal(chart.logoSha256,REPORT_LOGO_SHA256);assert.match(chart.caption,/Abrir painel interativo/);
 assert.match(chart.caption,/sector=synthetic-sector&report=synthetic/);assert.ok(Array.from(chart.caption).length<=1024);
 assert.equal(REPORT_CHART_VERSION,'production-goals-chart-v1','cosmetic redesign must not resend accepted automatic closings');
 assert.ok(bytes.length<500000);assert.match(chart.caption,/08\/10\/2026/);
 await assert.rejects(frozenChartBytes({...chart,sha256:'0'.repeat(64)}),/REPORT_CHART_INVALID/);
 const parts=reportDeliveryParts(snap);assert.equal(parts.at(-1).kind,'photo');assert.equal(parts.at(-1).index,parts.length-1);assert.equal(parts.at(-1).chartIndex,0);
 assert.deepEqual(parts,reportDeliveryParts(snap));assert.equal('pngBase64' in parts.at(-1),false);
 console.log(JSON.stringify({chartPngBytes:bytes.length,renderMs:Math.round(performance.now()-started)}));
});
test('Telegram dashboard embeds the same official logo bytes used by the system',async()=>{
 const original=await readFile(new URL('../../src/assets/leo-madeiras-logo.png',import.meta.url));
 assert.deepEqual(Buffer.from(REPORT_LOGO_PNG_BASE64,'base64'),original);
 assert.equal(createHash('sha256').update(original).digest('hex'),REPORT_LOGO_SHA256);
});
test('dashboard distinguishes cells from unit comparisons and never averages mixed physical units',()=>{
 const rows=chartRows(snapshot());rows.push({...rows[0],unit:'chapas',attainment:null,realized:null,note:'Sem apontamentos'});
 const metrics=dashboardMetrics(rows);
 assert.equal(metrics.cells,4);assert.equal(metrics.measuredCells,2);assert.equal(metrics.comparableGoals,2);assert.equal(metrics.metGoals,1);
 assert.equal(metrics.highlight.cell,'Bordo');assert.equal(metrics.highlight.attainment,120);assert.equal(metrics.highlight.unit,'metros');
 const missing=dashboardMetrics(rows.map(r=>({...r,realized:null,attainment:null})));
 assert.equal(missing.highlight,null);assert.equal(missing.measuredCells,0);assert.equal(missing.metGoals,0);assert.equal(missing.comparableGoals,0);
});
test('dashboard paginates, preserves percentages above the visible scale and bounds the all-missing panel',async()=>{
 const snap=snapshot();snap.summary.byCell=Array.from({length:9},(_,i)=>({...snap.summary.byCell[0],cell:'Célula com um nome longo '+i,realized:450,efficiencyTarget:300}));
 const charts=await renderReportCharts(snap);assert.equal(charts.length,2);assert.equal(charts[0].height,1268);assert.equal(charts[1].height,638);
 assert.match(charts[0].caption,/percentual real exibido/);assert.equal(chartRows(snap)[0].attainment,300);
 for(const chart of charts)assert.ok((await frozenChartBytes(chart)).length<500000);
 snap.summary.byCell=snapshot().summary.byCell.map(r=>({...r,entries:0,efficiencyTarget:null}));
 assert.ok((await frozenChartBytes((await renderReportCharts(snap))[0])).length<500000);
});
test('oversize chart fails before allocation and normal reports without the option retain text delivery',async()=>{
 const snap=snapshot();snap.summary.byCell=Array.from({length:33},()=>snap.summary.byCell[0]);
 await assert.rejects(renderReportCharts(snap),/REPORT_CHART_TOO_LARGE/);
 assert.ok(reportDeliveryParts(snapshot()).every(p=>!p.kind));
});
const response=(status,data)=>new Response(JSON.stringify(data),{status});
test('photo uploads use private selected chat, actual PNG multipart and verified message identity',async()=>{
 const chart=(await renderReportCharts(snapshot()))[0],bytes=await frozenChartBytes(chart);let form;
 const sent=await sendTelegramPhoto('123:TEST_ONLY',{chat_id:'-100123',thread_id:4},bytes,chart.caption,{transport:async(url,options)=>{
  assert.ok(url.endsWith('/sendPhoto'));form=options.body;assert.ok(form instanceof FormData);assert.equal(options.headers,undefined);
  return response(200,{ok:true,result:{message_id:44,chat:{id:-100123}}});
 }});
 assert.equal(sent.messageId,'44');assert.equal(form.get('chat_id'),'-100123');assert.equal(form.get('message_thread_id'),'4');assert.equal(form.get('allow_paid_broadcast'),'false');
 assert.equal(form.get('photo').type,'image/png');assert.deepEqual(Buffer.from(await form.get('photo').arrayBuffer()),bytes);
 await assert.rejects(sendTelegramPhoto('123:TEST_ONLY',{chat_id:'-1'},bytes,chart.caption,{transport:async()=>response(200,{ok:true,result:{message_id:45,chat:{id:-2}}})}),e=>e.uncertain);
 await assert.rejects(sendTelegramPhoto('123:TEST_ONLY',{chat_id:'-1'},bytes,chart.caption,{transport:async()=>response(429,{ok:false,error_code:429,parameters:{retry_after:20}})}),e=>e.retryAfter===20&&!e.uncertain);
 await assert.rejects(sendTelegramPhoto('123:TEST_ONLY',{chat_id:'-1'},bytes,chart.caption,{transport:async()=>{throw Error('network');}}),e=>e.uncertain);
});
test('photo uploads accept an omitted caption without losing image, topic or destination',async()=>{
 const chart=(await renderReportCharts(snapshot()))[0],bytes=await frozenChartBytes(chart);let form;
 const sent=await sendTelegramPhoto('123:TEST_ONLY',{chat_id:'-100123',thread_id:4},bytes,undefined,{transport:async(_url,options)=>{
  form=options.body;return response(200,{ok:true,result:{message_id:46,chat:{id:-100123}}});
 }});
 assert.equal(sent.messageId,'46');assert.equal(form.has('caption'),false);
 assert.equal(form.get('chat_id'),'-100123');assert.equal(form.get('message_thread_id'),'4');
 assert.deepEqual(Buffer.from(await form.get('photo').arrayBuffer()),bytes);
 await assert.rejects(sendTelegramPhoto('123:TEST_ONLY',{chat_id:'-100123'},bytes,'x'.repeat(1025)),/REPORT_CHART_INVALID/);
});
