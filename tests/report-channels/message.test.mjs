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

test('scoped individual absences include the recorded person and reason only in authorized cells and shifts',()=>{
 const source=structuredClone(saved);source.absenceDetails=true;
 source.report.absences=[
  {id:'PRIVATE-ABSENCE-ID',employee_id:'PRIVATE-EMPLOYEE-ID',operator_id:'PRIVATE-OPERATOR-ID',registration:'PRIVATE-REGISTRATION',cell_id:'cut',cell_name:'Corte',shift:'1º Turno',name:'Ana\nSouza',type:'afastamento',reason:'Acompanhamento\r\nfamiliar',started_on:date,ended_on:'2026-10-28'},
  {cell_id:'cut',cell_name:'Corte',shift:'1º Turno',name:'Bruno Lima',type:'parcial',reason:'Compromisso informado',hours:2.5},
  {cell_id:'pack',cell_name:'Embalagem',shift:'1º Turno',name:'PRIVATE-OTHER-CELL',type:'falta',reason:'PRIVATE-OTHER-REASON'},
  {cell_id:'cut',cell_name:'Corte',shift:'3º Turno',name:'PRIVATE-OTHER-SHIFT',type:'falta',reason:'PRIVATE-SHIFT-REASON'},
 ];
 const before=structuredClone(source),result=attachManualDeliveryMessage(snapshot,source,cells);
 // Falta e afastamento em blocos separados; cada pessoa num tópico, um dado por linha.
 assert.ok(result.manualMessageText.includes('🔴 *ABSENTEÍSMO* — 1 ocorrência\n▪️ *Bruno Lima*\n  Corte · 1º Turno\n  Falta parcial (2,5 h) · Compromisso informado'));
 assert.ok(result.manualMessageText.includes('🟠 *AFASTAMENTOS* — 1 pessoa\n▪️ *Ana Souza*\n  Corte · 1º Turno\n  Motivo: Acompanhamento familiar\n  Retorno: 28/10/2026'));
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE|Ana\nSouza/);
 assert.deepEqual(Object.keys(result.manualDocument.absences[0]).sort(),['cell_name','ended_on','name','reason','shift','started_on','type']);
 assert.deepEqual(source,before);
});

test('legacy source does not disclose individual fields without the scoped details contract',()=>{
 const source=structuredClone(saved);
 source.report.absences=[{cell_name:'Corte',shift:'1º Turno',type:'falta',name:'PRIVATE-PERSON',reason:'PRIVATE-REASON',count:2}];
 const result=attachManualDeliveryMessage(snapshot,source,cells);
 assert.match(result.manualMessageText,/Corte · 1º Turno: 2 ocorrências/);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);
});

test('missing reasons and registered absences stay explicit without inventing a diagnosis or partial hours',()=>{
 const source=structuredClone(saved);source.absenceDetails=true;
 source.report.absences=[
  {cell_name:'Corte',shift:'1º Turno',name:'Pessoa cadastrada',type:'ausencia',reason:null},
  {cell_name:'Corte',shift:'1º Turno',name:'Pessoa com falta parcial',type:'parcial',reason:'',hours:null},
  {cell_name:'Corte',shift:'1º Turno',count:2},
 ];
 const result=attachManualDeliveryMessage(snapshot,source,cells);
 assert.ok(result.manualMessageText.includes('🔴 *ABSENTEÍSMO* — 4 ocorrências'));
 assert.ok(result.manualMessageText.includes('▪️ *Pessoa cadastrada*\n  Corte · 1º Turno\n  Ausência cadastrada · Motivo não informado'));
 assert.ok(result.manualMessageText.includes('▪️ *Pessoa com falta parcial*\n  Corte · 1º Turno\n  Falta parcial · Motivo não informado'));
 // Linha sem nome continua agregada: a fonte não trouxe os detalhes individuais.
 assert.ok(result.manualMessageText.includes('▪️ Corte · 1º Turno: 2 ocorrências'));
 assert.doesNotMatch(result.manualMessageText,/undefined|NaN|\(0 h\)|diagnóstico|atestado/i);
});

test('an exact forbidden cell or ambiguous alias cannot expose a name through a permitted alias',()=>{
 const source=structuredClone(saved);source.absenceDetails=true;
 source.report.absences=[
  {cell_id:'pack',cell_name:'Corte',shift:'1º Turno',name:'PRIVATE-ID-CONFLICT',type:'falta',reason:'PRIVATE-REASON'},
  {cell_name:'Seccionadora',shift:'1º Turno',name:'PRIVATE-EXACT-CELL',type:'falta',reason:'PRIVATE-REASON'},
  {cell_name:'córte',shift:'1º Turno',name:'PRIVATE-AMBIGUOUS-ALIAS',type:'falta',reason:'PRIVATE-REASON'},
 ];
 const registry=[...cells,{id:'other-cut',name:'Seccionadora',active:true}];
 const result=attachManualDeliveryMessage(snapshot,source,registry);
 assert.equal(result.manualDocument.absences.length,0);
 assert.doesNotMatch(result.manualMessageText,/PRIVATE|ABSENTEÍSMO/);
});
