import test from 'node:test';
import assert from 'node:assert/strict';
import {attachManualDeliveryMessage,deliveryAbsenceNames,deliveryLayout,deliverySelectedLots,fetchManualDeliverySource} from '../../supabase/functions/_shared/productionReports/manualDeliveryMessage.mjs';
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

test('lista do dia (v2): nomes, afastamento em aberto e retorno, também sem relatório salvo',()=>{
 const list=[
  {name:'Pessoa falta',type:'falta',reason:'Sem aviso',cell_id:'cut',cell_name:'Corte',shift:'1º Turno',started_on:date,ended_on:'2026-10-26'},
  {name:'Pessoa afastada',type:'afastamento',reason:'Licença registrada',cell_id:'cut',cell_name:'Corte',shift:'2º Turno',started_on:'2026-10-01',ended_on:'2027-01-10'},
  {name:'Sem data',type:'afastamento',reason:'',cell_name:'Corte',shift:'1º Turno',started_on:'2026-10-20',ended_on:null},
  {name:'PRIVATE-OTHER-CELL',type:'afastamento',reason:'PRIVATE',cell_id:'pack',cell_name:'Embalagem',shift:'1º Turno'},
 ];
 // Com relatório salvo: as ausências velhas de dentro do relatório não são usadas quando a lista vem.
 const withReport=attachManualDeliveryMessage(snapshot,{...structuredClone(saved),absences:list,absenceDetails:true},cells);
 assert.ok(withReport.manualMessageText.includes('🔴 *ABSENTEÍSMO* — 1 ocorrência\n▪️ *Pessoa falta*\n  Corte · 1º Turno\n  Falta · Sem aviso\n'));
 assert.ok(withReport.manualMessageText.includes('🟠 *AFASTAMENTOS* — 2 pessoas\n▪️ *Pessoa afastada*\n  Corte · 2º Turno\n  Motivo: Licença registrada\n  Retorno: 10/01/2027\n▪️ *Sem data*\n  Corte · 1º Turno\n  Motivo: Motivo não informado\n  Retorno: sem data registrada'));
 assert.doesNotMatch(JSON.stringify(withReport),/PRIVATE|Retorno: 26\/10\/2026/);
 assert.equal(withReport.manualSource.revision,2);
 // Sem relatório salvo: a produção vem só dos apontamentos e o afastamento aparece do mesmo jeito.
 const onlyLeaves=attachManualDeliveryMessage(snapshot,{id:null,revision:null,updated_at:null,report:null,absences:list,absenceDetails:true},cells);
 assert.equal(onlyLeaves.manualSource,null);
 assert.match(onlyLeaves.manualMessageText,/Pessoa afastada/);assert.doesNotMatch(onlyLeaves.manualMessageText,/demais apontamentos|Supervisor/);
 // Sem autorização para detalhes (agenda desligou os nomes): só a contagem.
 const counts=attachManualDeliveryMessage(snapshot,{...structuredClone(saved),absences:[{cell_name:'Corte',shift:'1º Turno',type:'falta',count:1},{cell_name:'Corte',shift:'2º Turno',type:'afastamento',count:1}],absenceDetails:false},cells);
 assert.ok(counts.manualMessageText.includes('🔴 *ABSENTEÍSMO* — 2 ocorrências\n▪️ Corte · 1º Turno: 1 ocorrência\n▪️ Corte · 2º Turno: 1 ocorrência'));
 assert.doesNotMatch(counts.manualMessageText,/Pessoa/);
});

test('fonte do Telegram: pede a v3 com ou sem nomes e volta à v2 e à v1 se o banco ainda não as tem',async()=>{
 const period={mode:'previous_day',date};
 const calls=[];
 const client=answers=>({rpc:async(name,args)=>{calls.push([name,args]);return answers[name];}});
 const missing={data:null,error:{code:'PGRST202'}};
 assert.deepEqual(await fetchManualDeliverySource(client({telegram_manual_report_v3:{data:{id:'m',absences:[],lots:[]}}}),period,{details:true}),{id:'m',absences:[],lots:[]});
 assert.deepEqual(calls,[['telegram_manual_report_v3',{p_date:date,p_details:true}]]);
 calls.length=0;
 assert.deepEqual(await fetchManualDeliverySource(client({telegram_manual_report_v3:missing,telegram_manual_report_v2:{data:{id:'m',absences:[]}}}),period,{details:true}),{id:'m',absences:[]});
 assert.deepEqual(calls,[['telegram_manual_report_v3',{p_date:date,p_details:true}],['telegram_manual_report_v2',{p_date:date,p_details:true}]]);
 calls.length=0;
 assert.deepEqual(await fetchManualDeliverySource(client({telegram_manual_report_v3:missing,telegram_manual_report_v2:missing,telegram_manual_report_v1:{data:{id:'old'}}}),period),{id:'old'});
 assert.deepEqual(calls.map(call=>call[0]),['telegram_manual_report_v3','telegram_manual_report_v2','telegram_manual_report_v1']);
 assert.equal(calls[0][1].p_details,false);
 await assert.rejects(fetchManualDeliverySource(client({telegram_manual_report_v3:{data:null,error:{code:'42501'}}}),period),/REPORT_MANUAL_SOURCE_UNAVAILABLE/);
 calls.length=0;
 assert.equal(await fetchManualDeliverySource(client({}),{mode:'closed_shift',date}),null);assert.equal(calls.length,0);
 // Nomes ligados por padrão; só o "não" explícito da agenda desliga.
 assert.equal(deliveryAbsenceNames({filter_snapshot:{}}),true);assert.equal(deliveryAbsenceNames({}),true);
 assert.equal(deliveryAbsenceNames({filter_snapshot:{include_absence_names:false}}),false);
});
// Resumo por célula e setor: mesmo retrato, sem as linhas de máquina.
const goal=(cell,shift,unit,realized,target,extra={})=>({cell,shift,metric_unit:unit,realized,target,efficiencyTarget:target?realized/target*100:null,missingTargets:0,measurementPending:0,...extra});
const wide={...snapshot,filters:{shifts,cells:[]},summary:{
 matrixByCell:[{cell:'Corte',metric_unit:'sheets',shifts:{'1º Turno':{realized:12},'2º Turno':{realized:8}}},{cell:'Embalagem',metric_unit:'pieces',shifts:{'1º Turno':{realized:800},'2º Turno':{realized:0}}},{cell:'Embalagem',metric_unit:'covers',shifts:{'1º Turno':{realized:4},'2º Turno':{realized:5}}}],
 byCellShift:[goal('Corte','1º Turno','sheets',12,24),goal('Corte','2º Turno','sheets',8,16,{measurementPending:1}),goal('Embalagem','1º Turno','pieces',800,1600),goal('Embalagem','2º Turno','pieces',0,1600),goal('Embalagem','1º Turno','covers',4,null),goal('Embalagem','2º Turno','covers',5,10,{missingTargets:1})]}};
test('resumo por célula e setor: totais canônicos por célula e turno, sem máquinas e sem dados fora do escopo',()=>{
 const result=attachManualDeliveryMessage(wide,saved,cells,{layout:'cells'}),text=result.manualMessageText;
 assert.match(text,/PRODUÇÃO POR CÉLULA — DO DIA/);
 assert.match(text,/▪️ \*Corte\*\n  1º Turno: 12 chapas\n  2º Turno: 8 chapas\n  Total: 20 chapas/);
 assert.match(text,/▪️ \*Embalagem \(peças\)\*\n  1º Turno: 800 peças\n▪️ \*Embalagem \(capas\)\*\n  1º Turno: 4 capas\n  2º Turno: 5 capas\n  Total: 9 capas/);
 // Cada unidade veio de uma célula só: o fecho repetiria os tópicos e não aparece.
 assert.doesNotMatch(text,/TOTAL DO SETOR/);
 const twoCells=structuredClone(wide);twoCells.summary.matrixByCell.push({cell:'Furação',metric_unit:'pieces',shifts:{'1º Turno':{realized:50},'2º Turno':{realized:25}}});
 const summed=attachManualDeliveryMessage(twoCells,saved,[...cells,{id:'drill',name:'Furação',active:true}],{layout:'cells'}).manualMessageText;
 assert.match(summed,/🧮 \*TOTAL DO SETOR\*\n▪️ \*Chapas\*[^▪]*Total: 20 chapas\n▪️ \*Peças\*\n  Última etapa: Embalagem\n  1º Turno: 800 peças\n▪️ \*Capas\*/);
 // A peça furada é a mesma que é embalada: a Furação aparece no tópico dela e não soma no fecho.
 assert.match(summed,/▪️ \*Furação\*\n  1º Turno: 50 peças/);assert.doesNotMatch(summed,/850|875/);
 assert.doesNotMatch(text,/Biesse 1|demais apontamentos|Seccionadora|METAS|2º Turno: 0/);
 // Escopo completo mantém os lotes ATR do relatório; rótulos de linha, notas e mensagens livres não entram.
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE_(NOTE|CUSTOM|PACKAGING|UNSCOPED)/);
 assert.equal(result.hasRecordedProduction,true);assert.equal(result.manualSource.revision,2);
 assert.match(text,/Supervisor: Jader/);assert.match(text,/ABSENTEÍSMO/);
 assert.ok(renderTelegramReport(result).every(part=>part.text.length<=4096));
});
test('resumo de parte das células não chama o fecho de total do setor; um turno só vira resumo do turno',()=>{
 const some={...wide,filters:{shifts:['2º Turno'],cells:['Corte','Embalagem']}};
 const text=attachManualDeliveryMessage(some,null,[...cells,{id:'edge',name:'Bordo',active:true}],{layout:'cells'}).manualMessageText;
 assert.match(text,/PRODUÇÃO POR CÉLULA — DO TURNO/);assert.doesNotMatch(text,/TOTAL D|1º Turno|Total: /);
 const partial=structuredClone(some);partial.summary.matrixByCell.push({cell:'Furação',metric_unit:'covers',shifts:{'2º Turno':{realized:3}}});partial.filters.cells=['Corte','Embalagem','Furação'];
 const partialText=attachManualDeliveryMessage(partial,null,[...cells,{id:'drill',name:'Furação',active:true},{id:'edge',name:'Bordo',active:true}],{layout:'cells'}).manualMessageText;
 assert.match(partialText,/TOTAL DAS CÉLULAS SELECIONADAS\*\n▪️ \*Chapas\*\n  2º Turno: 8 chapas\n▪️ \*Capas\*\n  2º Turno: 8 capas/);assert.doesNotMatch(partialText,/TOTAL DO SETOR/);
 // Nome de célula com espaço no fim (existe no cadastro) não quebra o negrito do título.
 const spaced=structuredClone(some);spaced.filters.cells=['Corte ','Embalagem'];spaced.summary.matrixByCell[0].cell='Corte ';spaced.summary.byCellShift.forEach(item=>{if(item.cell==='Corte')item.cell='Corte ';});
 const spacedText=attachManualDeliveryMessage(spaced,chosen(null),[{id:'cut',name:'Corte ',active:true},cells[1]],{layout:'cells'}).manualMessageText;
 assert.match(spacedText,/▪️ \*Corte\*\n  2º Turno: 8 chapas/);assert.match(spacedText,/🎯 \*METAS\*\n▪️ \*Corte\*\n  2º Turno: meta de 16 chapas/);assert.doesNotMatch(spacedText,/Corte \*/);
 const one=attachManualDeliveryMessage(snapshot,null,cells,{layout:'cells'}).manualMessageText;
 assert.match(one,/▪️ \*Corte\*\n  1º Turno: 12 chapas/);assert.doesNotMatch(one,/TOTAL D/);
});
const lot=(code,cellsOfLot,extra={})=>({batch_id:'b-'+code,code,cells:cellsOfLot,planned:2800,completed:140,percent:12.5,customers:12,orders:27,started_on:null,imported_on:'2026-10-20',completed_on:null,status:'in_progress',customer:'PRIVATE_CUSTOMER',...extra});
// Relatório do dia com lote selecionado: é ele que leva metas e andamento para a mensagem.
function chosen(source,codes=['90001'],extra={}) {
 return {...(source || {id:null,revision:null,updated_at:null,report:null,absences:[],absenceDetails:true}),lots:[lot('90001',[{cell:'Corte',shifts:['1º Turno','2º Turno']}]),lot('90002',[],{planned:1127,completed:0,percent:0,status:'scheduled'}),lot('90003',[])],productionLots:codes.map(code=>({code})),...extra};
}
test('sem lote selecionado a mensagem vai no padrão: produção, absenteísmo e afastamentos',()=>{
 const none=chosen(saved,[]);
 for (const layout of ['cells','machines']) {
  const result=attachManualDeliveryMessage(wide,none,cells,{layout}),text=result.manualMessageText;
  assert.doesNotMatch(text,/METAS|LOTE|9000/);
  assert.deepEqual([result.manualDocument.goals,result.manualDocument.lots,result.manualDocument.productionLots],[undefined,undefined,undefined]);
  // Banco antigo, sem a lista de lotes: a mesma mensagem.
  assert.deepEqual(result,attachManualDeliveryMessage(wide,saved,cells,{layout}));
 }
});
test('lote selecionado: metas só com produção e meta comparável; medição pendente mostra a meta sem percentual',()=>{
 for (const layout of ['cells','machines']) {
  const result=attachManualDeliveryMessage(wide,chosen(layout==='cells'?saved:null),cells,{layout}),text=result.manualMessageText;
  assert.match(text,/🎯 \*METAS\*\n▪️ \*Corte\*\n  1º Turno: 50% de 24 chapas\n  2º Turno: meta de 16 chapas\n▪️ \*Embalagem\*\n  1º Turno: 50% de 1\.600 peças/);
  assert.doesNotMatch(text,/de 10 capas|2º Turno: [^\n]*1\.600/);
  assert.equal(result.manualDocument.goals.length,3);
 }
 const scoped=attachManualDeliveryMessage({...wide,filters:{shifts:['1º Turno'],cells:['Corte']}},chosen(null),cells).manualMessageText;
 assert.match(scoped,/🎯 \*METAS\*\n▪️ \*Corte\*\n  1º Turno: 50% de 24 chapas\n\n📦/);assert.doesNotMatch(scoped,/Embalagem|2º Turno/);
});
test('lote selecionado: entram só ele e o andamento, entre as metas e as ausências, sem nome de cliente',()=>{
 const result=attachManualDeliveryMessage(wide,chosen(saved,['90001','90002','99999','90001']),cells),text=result.manualMessageText;
 assert.deepEqual(result.manualDocument.productionLots,[{code:'90001'},{code:'90002'}]);
 assert.deepEqual(result.manualDocument.lots.map(item=>item.code),['90001','90002']);
 assert.match(text,/📦 \*ANDAMENTO DOS LOTES\* — 2 lotes\n▪️ \*Lote 90001\*\n  Andamento: 12,5%\n  Produzidas: 140 de 2\.800 peças\n  Faltam: 2\.660 peças\n▪️ \*Lote 90002\*\n  Andamento: 0%\n  Produzidas: 0 de 1\.127 peças\n  Faltam: 1\.127 peças\n/);
 assert.doesNotMatch(text,/99999|90003|PROGRAMADOS|EM OPERAÇÃO/);assert.doesNotMatch(JSON.stringify(result),/PRIVATE_CUSTOMER|b-90001/);
 assert.ok(text.indexOf('METAS')<text.indexOf('ANDAMENTO DOS LOTES')&&text.indexOf('ANDAMENTO DOS LOTES')<text.indexOf('ABSENTEÍSMO'));
 // Opção desligada na agenda, destinatário que não recebe o lote e fechamento de turno: padrão.
 const plain=attachManualDeliveryMessage(wide,saved,cells);
 assert.deepEqual(attachManualDeliveryMessage(wide,chosen(saved),cells,{lots:false}),plain);
 assert.deepEqual(attachManualDeliveryMessage(wide,chosen(saved,['90001'],{lots:[]}),cells),plain);
 assert.doesNotMatch(attachManualDeliveryMessage({...snapshot,period:{mode:'closed_shift'}},chosen(saved),cells).manualMessageText,/LOTE|METAS/);
 assert.ok(renderTelegramReport(result).every(part=>part.text.length<=4096));
});
test('lote selecionado com o detalhe por etapa: só para quem recebe todas as células do setor',()=>{
 const stages=[{stage_code:'packaging',required_pieces:2800,completed_pieces:140,replacement_pending_pieces:2,secret:'PRIVATE_STAGE'},{stage_code:'cut',required_pieces:2800,completed_pieces:2800,replacement_pending_pieces:0}];
 const source=lotStages=>chosen(saved,['90001'],{productionLots:[{code:'90001',stages}],lotStages});
 const all={...wide,filters:{...wide.filters,cells:[]}};
 const detailed=attachManualDeliveryMessage(all,source(true),cells);
 assert.match(detailed.manualMessageText,/  Faltam: 2\.660 peças\n  ✅ Corte: 2\.800 de 2\.800\n  🟨 Embalagem: 140 de 2\.800 · faltam 2\.660\n/);
 assert.doesNotMatch(JSON.stringify(detailed),/PRIVATE_STAGE/);
 assert.doesNotMatch(attachManualDeliveryMessage(all,source(false),cells).manualMessageText,/✅|🟨/);
 const scoped=attachManualDeliveryMessage({...wide,filters:{shifts,cells:['Corte']}},source(true),cells);
 assert.match(scoped.manualMessageText,/Lote 90001/);assert.doesNotMatch(JSON.stringify(scoped.manualDocument.productionLots),/stages/);assert.doesNotMatch(scoped.manualMessageText,/✅|🟨/);
});
test('ausência do cadastro leva tipo, horário, duração e banco de horas; dados internos ficam de fora',()=>{
 const person=(name,shift,occurrences)=>({name,type:'parcial',cell_id:'cut',cell_name:'Corte',shift,occurrences,employee_id:'PRIVATE_ID'});
 const source={...saved,absenceDetails:true,absences:[
  person('Pessoa Atraso','2º Turno',[{kind:'atraso',from:'14:15',until:'15:30',minutes:75,note:'PRIVATE_NOTE'}]),
  person('Pessoa Banco','1º Turno',[{kind:'falta',from:'06:00',until:'14:45',minutes:525,time_bank:480}])]};
 const result=attachManualDeliveryMessage(snapshot,source,cells),text=result.manualMessageText;
 assert.match(text,/▪️ \*Pessoa Atraso\*\n  Corte · 2º Turno\n  Atraso: chegou às 15:30 \(1h15\)\n/);
 assert.match(text,/▪️ \*Pessoa Banco\*\n  Corte · 1º Turno\n  Banco de horas: turno inteiro \(8h\)\n/);
 assert.match(text,/📋 1 atraso · 1 por banco de horas/);
 assert.doesNotMatch(text,/Motivo não informado|Ausência cadastrada|saldo/i);assert.doesNotMatch(JSON.stringify(result),/PRIVATE_/);
});
test('agenda: resumo por célula só se pedido; uma opção só para metas e lote, valendo as duas chaves antigas',()=>{
 assert.equal(deliveryLayout({}),'machines');assert.equal(deliveryLayout({filter_snapshot:{layout:'cells'}}),'cells');assert.equal(deliveryLayout({filter_snapshot:{layout:'outro'}}),'machines');
 for (const [filter_snapshot,expected] of [[undefined,true],[{},true],[{include_goals:true,include_lots:false},true],[{include_goals:false,include_lots:true},true],[{include_goals:false,include_lots:false},false],[{include_lots:false},false]])
  assert.equal(deliverySelectedLots({filter_snapshot}),expected);
 assert.throws(()=>attachManualDeliveryMessage(snapshot,saved,cells,{layout:'outro'}),/formato da mensagem/);
});
// Capas fechadas contam na célula Capas Fechadas: a linha salva aponta para ela pelo ID.
test('capas fechadas: a linha do relatório entra pela célula Capas Fechadas, no escopo e no resumo',()=>{
 const withCovers=[...cells,{id:'covers',name:'Capas Fechadas',active:true}];
 const report={date,supervisors:{'1º Turno':'Jader','2º Turno':''},rows:[
  {key:'emb',cell_id:'pack',label:'Peças embaladas',section:'Embalagem',kind:'production',unit:'pieces',values:{'1º Turno':'800'},total:'800'},
  {key:'emb_capas',cell_id:'covers',cellAliases:['Capas Fechadas'],label:'Capas fechadas',section:'Embalagem',kind:'product',unit:'volumes',values:{'1º Turno':'4','2º Turno':'5'},total:'9'}]};
 const canonical=(extra={})=>({...snapshot,filters:{shifts,cells:['Capas Fechadas']},...extra,summary:{matrixByCell:[
  {cell:'Capas Fechadas',metric_unit:'volumes',shifts:{'1º Turno':{realized:4},'2º Turno':{realized:5}}},
  {cell:'Embalagem',metric_unit:'pieces',shifts:{'1º Turno':{realized:800},'2º Turno':{realized:0}}}]}});
 // Destinatário só da célula Capas Fechadas: vê as capas e não vê as peças da Embalagem.
 const scoped=attachManualDeliveryMessage(canonical(),{id:'manual',revision:1,report},withCovers).manualMessageText;
 assert.match(scoped,/Capas fechadas\*?[^\n]*\n  1º Turno: 4 volumes\n  2º Turno: 5 volumes\n  Total: 9 volumes/);
 assert.doesNotMatch(scoped,/800|Peças embaladas|demais apontamentos/);
 // Só Embalagem: as capas não aparecem mais.
 const packing=attachManualDeliveryMessage(canonical({filters:{shifts,cells:['Embalagem']}}),{id:'manual',revision:1,report},withCovers).manualMessageText;
 assert.match(packing,/800 peças/);assert.doesNotMatch(packing,/capas|volumes/i);
 // Resumo por célula: tópico próprio da célula.
 const summary=attachManualDeliveryMessage(canonical({filters:{shifts,cells:[]}}),{id:'manual',revision:1,report},withCovers,{layout:'cells'}).manualMessageText;
 assert.match(summary,/▪️ \*Capas Fechadas\*\n  1º Turno: 4 volumes\n  2º Turno: 5 volumes\n  Total: 9 volumes\n▪️ \*Embalagem\*\n  1º Turno: 800 peças/);
});

