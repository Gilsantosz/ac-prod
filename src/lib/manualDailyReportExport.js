import { createReportDefinition } from '@/lib/reports/reportDefinition';
import { ABSENCE_KINDS, REPORT_SHIFTS, REPORT_UNITS, rowTotal, validateDailyReport, manualReportDocument, buildManualReportText, REPORT_MESSAGE_MODES, selectedLots, lotProgress, presentedAbsence } from '@/lib/manualDailyReport';
const dateBR = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.split('-').reverse().join('/') : value;
const sentence = value => value ? value[0].toUpperCase() + value.slice(1) : '';
const LOT_STATUS = { scheduled: 'Programado', completed: 'Concluído', closed: 'Encerrado', in_progress: 'Em produção' };
// O que acompanha a produção (metas, lotes, ausências, identificação) também sai no Excel, na aba ANÁLISE,
// e no PDF, depois da tabela principal, com a justificativa inteira.
const withAttachments = tables => tables.map(table => table.primary ? table : { ...table, ...(table.rows.length ? { sheet: 'analysis' } : {}), pdfSection: 'after', wrap: true });
export function createManualDailyReportExport(source, { sectorName, generatedBy, withGoals = false, goals = [], messageMode = 'day', shift = source.shift, lots = [], stages = {}, position = '' }) {
  validateDailyReport(source);
  const report = manualReportDocument(source, { messageMode, shift });
  const shifts = messageMode === 'day' ? REPORT_SHIFTS : [shift];
  const filters = { Setor: sectorName, Formato: REPORT_MESSAGE_MODES[messageMode], ...(messageMode !== 'day' ? { Turno: shift } : {}), Metas: withGoals && messageMode !== 'custom' ? 'Com metas' : 'Sem metas' };
  if (messageMode === 'custom') return createReportDefinition({
    id: `producao-manual-${report.date}-custom`, title: 'Relatório de Produção', subtitle: `${sectorName} · ${shift} · Mensagem digitada`, generatedBy,
    period: { from: report.date, to: report.date }, filters,
    tables: [{ id: 'custom-message', title: 'Mensagem digitada', primary: true, columns: [{ key: 'text', label: 'Mensagem', type: 'text', width: 100 }], rows: [{ text: buildManualReportText(report, { messageMode, shift }) }] }],
    metadata: { messageMode, shift, methodology: ['Mensagem livre, sem conversão em quantidades. Os indicadores usam somente os campos numéricos salvos.'] },
  });
  // Só os lotes selecionados no relatório; sem seleção, o documento vai no padrão, sem tabela de lote.
  const chosen = selectedLots(source, lots, { shift: messageMode === 'shift' ? shift : null, stages });
  const lotTables = chosen.length ? [{ id:'production_lots',title:chosen.length === 1 ? '📦 Andamento do lote' : '📦 Andamento dos lotes',primary:messageMode === 'lots',columns:[{key:'code',label:'Lote'},{key:'status',label:'Situação'},{key:'percent',label:'Andamento (%)',type:'number'},{key:'completed',label:'Peças produzidas',type:'number'},{key:'remaining',label:'Peças que faltam',type:'number'},{key:'planned',label:'Peças do lote',type:'number'}],
    rows:chosen.map(lot=>{ const progress=lotProgress(lot); return {code:lot.code,status:lot.status ? LOT_STATUS[lot.status] || LOT_STATUS.in_progress : '—',percent:progress?progress.percent:null,completed:progress?progress.completed:null,remaining:progress?progress.remaining:null,planned:progress?progress.planned:null}; }) }] : [];
  const stageRows = messageMode === 'lots' || source.lotStages === true ? chosen.flatMap(lot => (lot.stages || []).map(stage => ({ code:lot.code,stage:stage.label,completed:stage.completed,required:stage.required,remaining:stage.remaining,percent:stage.percent,replacement:stage.replacement || null }))) : [];
  if (stageRows.length) lotTables.push({ id:'lot_stages',title:'🔧 Etapas produtivas',columns:[...(chosen.length > 1 ? [{key:'code',label:'Lote'}] : []),{key:'stage',label:'Etapa'},{key:'completed',label:'Peças feitas',type:'number'},{key:'required',label:'Peças previstas',type:'number'},{key:'remaining',label:'Faltam',type:'number'},{key:'percent',label:'Andamento (%)',type:'number'},{key:'replacement',label:'Em reposição',type:'number'}],rows:stageRows });
  if (messageMode === 'lots') {
    if (!chosen.length) throw new Error('Selecione o lote no cartão "Lotes em operação" para gerar este relatório.');
    const codes = chosen.map(lot => lot.code).join(', ');
    return createReportDefinition({ id: `lote-${report.date}`, title: chosen.length === 1 ? 'Relatório do Lote' : 'Relatório dos Lotes', subtitle: `${sectorName} · ${chosen.length === 1 ? 'Lote' : 'Lotes'} ${codes}`, generatedBy,
      period: { from: report.date, to: report.date }, filters: { Setor: sectorName, Lote: codes, ...(position ? { Posição: position } : {}) }, tables: withAttachments(lotTables),
      metadata: { messageMode, methodology: ['Andamento atual do lote, na mesma conta da tela de Lotes.', 'Cada etapa conta só as peças que passam por ela no roteiro.'] } });
  }
  const columns = [{ key:'section',label:'Célula / seção',type:'text' },{ key:'label',label:'Máquina / produto',type:'text' },{ key:'unit',label:'Unidade',type:'text' }, ...shifts.map(s=>({ key:`shift${REPORT_SHIFTS.indexOf(s)}`,label:s,type:'number' })),{ key:'total',label:'Total',type:'number' }];
  const tables = [{ id:'production',title:'📊 Produção informada',primary:true,columns,rows:report.rows.filter(r => rowTotal(r)>0).map(r => ({ section:r.section,label:r.label,unit:REPORT_UNITS[r.unit],total:rowTotal(r),...Object.fromEntries(REPORT_SHIFTS.map((s,i)=>[`shift${i}`,Number(r.values[s])>0 ? Number(r.values[s]) : null])) })) }];
  if (withGoals) tables.push({ id:'goals',title:'🎯 Metas vigentes por célula e turno',columns:[{key:'cell',label:'Célula'},{key:'shift',label:'Turno'},{key:'unit',label:'Unidade'},{key:'target',label:'Meta',type:'number'},{key:'realized',label:'Informado',type:'number'},{key:'attainment',label:'Atingimento (%)',type:'number'}],rows:goals.filter(g => messageMode !== 'shift' || g.shift === shift).map(g=>({cell:g.cell,shift:g.shift,unit:REPORT_UNITS[g.metric_unit],target:g.target,realized:g.realized,attainment:g.efficiencyTarget})) });
  tables.push(...lotTables);
  if(report.absences.length) tables.push({ id:'absences',title:'🔴 Absenteísmo — justificativas individuais',columns:[{key:'name',label:'Colaborador',width:30},{key:'cell',label:'Célula',width:18},{key:'shift',label:'Turno',width:12},{key:'type',label:'Ocorrência',width:18},{key:'hours',label:'Horas parciais',type:'number',width:14},{key:'reason',label:'Justificativa',width:54},{key:'start',label:'Início',width:13},{key:'return',label:'Retorno',width:15}],rows:report.absences.map(presentedAbsence).map(a=>({name:a.name,cell:a.cell_name,shift:a.shift,type:ABSENCE_KINDS[a.kind],hours:a.type==='parcial'&&Number(a.hours)>0?Number(a.hours):null,reason:[a.reason,...a.occurrences.map(item=>sentence(item.when))].filter(Boolean).join(' · '),start:dateBR(a.started_on),return:a.ended_on ? dateBR(a.ended_on) : a.type==='afastamento'?'Em andamento':'—'})) });
  tables.push({id:'identification',title:'📋 Identificação e observações',columns:[{key:'field',label:'Campo',width:30},{key:'value',label:'Informação',width:90}],rows:[...shifts.map(s=>({field:`Supervisor · ${s}`,value:report.supervisors[s]})),{field:'Linha Evidência · Padrão',value:report.evidencePattern},{field:'ATR · Lotes em operação',value:report.atrLots},{field:'Observações',value:report.notes}].filter(row=>row.value && row.value.trim())});
  return createReportDefinition({id:`producao-manual-${report.date}`,title:'Relatório de Produção',subtitle:`${sectorName} · Apontamento manual`,generatedBy,period:{from:report.date,to:report.date},filters,tables:withAttachments(tables),metadata:{messageMode, ...(messageMode === 'shift' ? { shift } : {}), methodology:['Quantidades manuais complementam a produção já coletada; a edição substitui o lançamento manual anterior.','Sobras, Linha Evidência, ATR e Leo Mob são detalhes do relatório e não repetem volumes nos indicadores.','Capas fechadas e Leo Mob são produtos; não são máquinas. Metas dos produtos permanecem opcionais.']}});
}
