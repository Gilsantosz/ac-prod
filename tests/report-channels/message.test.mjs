import test from 'node:test';
import assert from 'node:assert/strict';
import {attachManualDeliveryMessage} from '../../supabase/functions/_shared/productionReports/manualDeliveryMessage.mjs';
import {renderTelegramReport,reportDeliveryParts} from '../../supabase/functions/_shared/telegramTransport.mjs';
const date='2026-10-25',shifts=['1º Turno','2º Turno'];
const cells=[{id:'cut',name:'Corte',active:true},{id:'pack',name:'Embalagem',active:true}];
const snapshot={sector:{id:'sector',name:'LSM'},productiveDate:date,revision:1,reportId:'report',period:{mode:'previous_day'},filters:{shifts,cells:['Corte']},coverage:{complete:true},summary:{matrixByCell:[{cell:'Corte',metric_unit:'sheets',shifts:{'1º Turno':{realized:12},'2º Turno':{realized:0}}}]}};
const saved={id:'manual',revision:2,report:{date,supervisors:{'1º Turno':'Jader','2º Turno':''},notes:'PRIVATE_NOTE',customMessages:{'1º Turno':'PRIVATE_CUSTOM'},atrLots:'PRIVATE_GLOBAL',rows:[{key:'s1',cell_id:'cut',label:'Biesse 1',section:'Seccionadora',kind:'production',unit:'sheets',values:{'1º Turno':'10','2º Turno':'0'},total:'10'},{key:'emb',cell_id:'pack',label:'PRIVATE_PACKAGING',section:'Embalagem',kind:'production',unit:'pieces',values:{'1º Turno':'800'},total:'800'},{key:'atr',label:'PRIVATE_UNSCOPED',section:'ATR',kind:'detail',unit:'pieces',values:{'1º Turno':'50'},total:'50'}],absences:[{cell_name:'Corte',shift:'1º Turno',count:2},{cell_name:'Embalagem',shift:'1º Turno',count:1}]}};
test('same validated format, exact manual quantities, remainder once and recipient scope',()=>{
 const result=attachManualDeliveryMessage(snapshot,saved,cells),text=result.manualMessageText;
 assert.match(text,/RELATÓRIO DE PRODUÇÃO/);assert.match(text,/Supervisor: Jader/);assert.match(text,/Biesse 1/);
 assert.match(text,/10 chapas/);assert.match(text,/demais apontamentos/);assert.match(text,/2 chapas/);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE_/);assert.doesNotMatch(text,/2º Turno: 0|Supervisor: Não informado/);
 assert.match(text,/Corte · 1º Turno: 2 ocorrências/);
 assert.equal(result.manualSource.revision,2);assert.equal(result.hasRecordedProduction,true);
 const parts=renderTelegramReport(result);assert.ok(parts.every(p=>p.text.length<=4096));assert.match(parts[0].text,/RELATÓRIO DE PRODUÇÃO/);
});
test('source changing between reads fails closed instead of sending contradictory quantities',()=>{
 const changed=structuredClone(snapshot);changed.summary.matrixByCell[0].shifts['1º Turno'].realized=9;
 assert.throws(()=>attachManualDeliveryMessage(changed,saved,cells),/REPORT_MANUAL_SOURCE_CHANGED/);
});
test('no manual document falls back to registered positive production in the same format',()=>{
 const result=attachManualDeliveryMessage(snapshot,null,cells);
 assert.match(result.manualMessageText,/12 chapas/);assert.doesNotMatch(result.manualMessageText,/2º Turno: 0|ABSENTEÍSMO/);
});
test('closed shift uses only the timestamp-validated canonical quantity',()=>{
 const result=attachManualDeliveryMessage({...snapshot,period:{mode:'closed_shift'}},saved,cells);
 assert.match(result.manualMessageText,/12 chapas/);assert.doesNotMatch(result.manualMessageText,/Biesse 1|Jader/);
});
test('new production messages keep their content and image without technical footers or photo captions',()=>{
 const result=attachManualDeliveryMessage(snapshot,saved,cells);
 result.charts=[{caption:'📊 Resumo Diário · Metas · Abrir painel interativo: https://leoflow.net/resumo-diario?report=private-id'}];
 const before=structuredClone(result),parts=reportDeliveryParts(result);
 assert.equal(parts[0].text,result.manualMessageText);
 assert.doesNotMatch(parts[0].text,/Revisão|https:\/\/|sector=|report=/);
 assert.equal(parts.at(-1).kind,'photo');assert.equal(parts.at(-1).chartIndex,0);
 assert.equal(parts.at(-1).caption,undefined);
 assert.deepEqual(result,before);
 const legacy={...result};delete legacy.deliveryPresentation;
 const oldParts=reportDeliveryParts(legacy);
 assert.match(oldParts[0].text,/Revisão 1/);assert.equal(oldParts.at(-1).caption,result.charts[0].caption);
});
