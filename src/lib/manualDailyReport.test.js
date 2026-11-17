import { describe, it, expect } from 'vitest';
import { REPORT_FIELDS, REPORT_SHIFTS, newDailyReport, editPackaging, validateDailyReport, reportProductionRows, buildManualReportText } from './manualDailyReport';
import { createManualDailyReportExport } from './manualDailyReportExport';
const cells = [{id:'corte',name:'Corte'},{id:'bordo',name:'Bordo'},{id:'emb',name:'Embalagem'}];
const base = () => newDailyReport('2026-10-21',cells);
describe('validated HTML production report rules', () => {
  it('reproduz o cabeçalho e a contagem de absenteísmo do padrão de mensagem', () => {
    const report = newDailyReport('2026-10-21', cells);
    report.supervisors['1º Turno'] = 'Supervisor A';
    report.rows.find(row => row.key === 'emb').values['1º Turno'] = '2279';
    report.absences = [{ id: 'absence', name: 'Pessoa sintética', type: 'afastamento', cell_name: 'Embalagem', shift: '1º Turno', reason: 'Afastamento informado' }];
    const text = buildManualReportText(report);
    expect(text).toContain('📊 *RELATÓRIO DE PRODUÇÃO*\n📅 Data: 21/10/2026\n🔄 Turno: 1º\n👤 Supervisor: Supervisor A');
    expect(text).toContain('📦 *EMBALAGEM — PRODUÇÃO DO DIA*');
    expect(text).toContain('▪️ Embalagem: 1 afastamento — Pessoa sintética');
    expect(text).toContain('📋 *Total: 1 ocorrência*\n1 afastamento');
  });
  it('keeps all original quantities and products', () => {
    const report = base();
    expect(new Set(REPORT_FIELDS.map(r=>r.key)).size).toBe(32);
    expect(report.rows.find(r=>r.key==='emb_capas')).toMatchObject({kind:'product',cell_id:'emb',unit:'covers'});
    expect(report.rows.find(r=>r.key==='emb_leomob').kind).toBe('detail');
    expect(report.rows.find(r=>r.key==='c_homag1').cell_id).toBe('bordo');
  });
  it('infers the other shift from total and one shift', () => {
    let row = base().rows.find(r=>r.key==='emb');
    row=editPackaging(row,'total','500');
    row=editPackaging(row,REPORT_SHIFTS[0],'180');
    expect(row.values[REPORT_SHIFTS[1]]).toBe('320');
    expect(row.total).toBe('500');
  });
  it('preserves clearing and allows another calculation', () => {
    let row = base().rows.find(r=>r.key==='emb');
    row=editPackaging(row,REPORT_SHIFTS[0],'100'); row=editPackaging(row,REPORT_SHIFTS[1],'200');
    row=editPackaging(row,REPORT_SHIFTS[0],'');
    expect(row.values[REPORT_SHIFTS[0]]).toBe(''); expect(row.total).toBe('200');
    row=editPackaging(row,REPORT_SHIFTS[0],'50'); expect(row.total).toBe('250');
  });
  it('apagar o total limpa só o turno calculado e o novo total recalcula sem apagar à mão', () => {
    let row = base().rows.find(r=>r.key==='emb');
    row=editPackaging(row,REPORT_SHIFTS[0],'100'); row=editPackaging(row,'total','300');
    expect(row.values[REPORT_SHIFTS[1]]).toBe('200'); expect(row.autoShift).toBe(REPORT_SHIFTS[1]);
    row=editPackaging(row,'total','');
    expect(row.values[REPORT_SHIFTS[1]]).toBe(''); expect(row.values[REPORT_SHIFTS[0]]).toBe('100'); expect(row.total).toBe('');
    row=editPackaging(row,'total','350'); expect(row.values[REPORT_SHIFTS[1]]).toBe('250');
    row=editPackaging(row,'total','400'); expect(row.values[REPORT_SHIFTS[1]]).toBe('300');
    row=editPackaging(row,REPORT_SHIFTS[0],'150'); expect(row.values[REPORT_SHIFTS[1]]).toBe('250'); expect(row.total).toBe('400');
    row=editPackaging(row,REPORT_SHIFTS[1],'260'); expect(row.autoShift).toBeUndefined(); expect(row.total).toBe('410');
    row=editPackaging(row,'total',''); expect(row.values[REPORT_SHIFTS[1]]).toBe('260');
  });
  it('total menor que o turno digitado não cria valor negativo nem mantém cálculo antigo', () => {
    let row = base().rows.find(r=>r.key==='emb');
    row=editPackaging(row,REPORT_SHIFTS[0],'100'); row=editPackaging(row,'total','300');
    row=editPackaging(row,'total','50');
    expect(row.values[REPORT_SHIFTS[1]]).toBe(''); expect(row.autoShift).toBeUndefined(); expect(row.total).toBe('50');
  });
  it('validates several people with independent reasons, partial hours, and duplicates', () => {
    const report=base();
    report.absences=[{id:'a',name:'Ana',cell_name:'Corte',shift:REPORT_SHIFTS[0],type:'falta',reason:'Imprevisto'},
      {id:'b',name:'Bruno',cell_name:'Corte',shift:REPORT_SHIFTS[0],type:'parcial',hours:'2',reason:'Saída antecipada'}];
    expect(()=>validateDailyReport(report)).not.toThrow();
    report.absences[1].reason=''; expect(()=>validateDailyReport(report)).toThrow('justificativa');
    report.absences[1]={...report.absences[0],id:'b'}; expect(()=>validateDailyReport(report)).toThrow('já está');
  });
  it('never counts detail lines, daily totals or products twice in operational volumes', () => {
    const report=base();
    for(const row of report.rows) row.values[REPORT_SHIFTS[0]]='10';
    const volumes=reportProductionRows(report,cells);
    expect(volumes.filter(r=>r.cell==='Corte').reduce((a,r)=>a+r.realized_quantity,0)).toBe(50);
    expect(volumes.filter(r=>r.cell==='Embalagem'&&r.metric_unit==='pieces')).toHaveLength(1);
    expect(volumes.find(r=>r.metric_unit==='covers')).toMatchObject({machine_name:'',product_name:'Capas fechadas'});
  });
  it('omits empty shifts and preserves individual reasons in text and PDF/Excel definition', () => {
    const report=base();
    report.rows.find(r=>r.key==='emb').values[REPORT_SHIFTS[0]]='123';
    report.absences=[{name:'Ana',cell_name:'Corte',shift:REPORT_SHIFTS[0],type:'falta',reason:'Motivo individual A'},{name:'Bruno',cell_name:'Corte',shift:REPORT_SHIFTS[0],type:'afastamento',reason:'Motivo individual B',started_on:report.date}];
    const text=buildManualReportText(report,{sectorName:'LSM'});
    expect(text).toContain('Motivo individual A'); expect(text).toContain('Motivo individual B'); expect(text).not.toContain('🔄 2º Turno');
    expect(text).not.toContain('informado manualmente');
    const exported=createManualDailyReportExport(report,{sectorName:'LSM',withGoals:false});
    expect(exported.tables.find(t=>t.id==='absences').rows.map(r=>r.reason)).toEqual(['Motivo individual A','Motivo individual B']);
    expect(exported.tables.some(t=>t.id==='goals')).toBe(false);
    expect(createManualDailyReportExport(report,{sectorName:'LSM',withGoals:true}).tables.some(t=>t.id==='goals')).toBe(true);
  });
  it('rejects negative quantities and inconsistent totals', () => {
    const report=base(); const row=report.rows.find(r=>r.key==='emb');
    row.values[REPORT_SHIFTS[0]]='-1'; expect(()=>validateDailyReport(report)).toThrow('quantidade');
    row.values[REPORT_SHIFTS[0]]='5'; row.total='4'; expect(()=>validateDailyReport(report)).toThrow('soma');
  });
});

describe('consolidated report message', () => {
  it('uses only configured supervisor names and does not invent a roster', () => {
    expect(base().supervisors).toEqual({'1º Turno':'','2º Turno':'','3º Turno':''});
    expect(newDailyReport('2026-10-21',cells,{supervisors:{'1º Turno':'Responsável cadastrado'}}).supervisors['1º Turno']).toBe('Responsável cadastrado');
  });
  it('prints each informed shift and totals for every resource, keeping product units separate', () => {
    const report=base();
    report.supervisors={'1º Turno':'Supervisor A','2º Turno':'Supervisor B'};
    report.rows.find(row=>row.key==='emb').values={'1º Turno':'2279','2º Turno':'1089'};
    report.rows.find(row=>row.key==='emb_leomob').values={'2º Turno':'586'};
    report.rows.find(row=>row.key==='c_homag1').values={'1º Turno':'10.25','2º Turno':'0'};
    const text=buildManualReportText(report,{sectorName:'Setor sintético'});
    expect(text).toContain('Data: 21/10/2026');
    expect(text).toContain('🔄 Turno: 1º\n👤 Supervisor: Supervisor A');
    expect(text).toContain('🔄 Turno: 2º\n👤 Supervisor: Supervisor B');
    expect(text).not.toContain('3º Turno');
    expect(text).toContain('1º Turno: 2.279 peças'); expect(text).toContain('2º Turno: 1.089 peças'); expect(text).toContain('Total: 3.368 peças');
    expect(text).toContain('Leo Mob embalado*\n  2º Turno: 586 un\n  Total: 586 un');
    expect(text).not.toContain('2º Turno: 0 metros'); expect(text).toContain('Total: 10,25 metros'); expect(text).not.toContain('3.954 peças');
    const exported=createManualDailyReportExport(report,{sectorName:'Setor sintético'});
    expect(exported.tables[0].rows.find(row=>row.label==='Peças embaladas')).toMatchObject({shift0:2279,shift1:1089,total:3368,unit:'peças'});
  });
  it('rejects a second occurrence for the same person on the same date, even under another shift', () => {
    const report=base();
    report.absences=[{id:'a',employee_id:'p',name:'Ana',cell_name:'Corte',shift:'1º Turno',type:'falta',reason:'Motivo A'},
      {id:'b',employee_id:'p',name:'Ana',cell_name:'Corte',shift:'2º Turno',type:'falta',reason:'Motivo B'}];
    expect(()=>validateDailyReport(report)).toThrow('já está na lista desta data');
  });
});

describe('formatos independentes de mensagem', () => {
  const prepared = () => {
    const report = base(); report.shift = '2º Turno';
    report.supervisors = { '1º Turno': 'Responsável A', '2º Turno': 'Responsável B' };
    const row = report.rows.find(row => row.key === 'emb'); row.values = { '1º Turno': '2279', '2º Turno': '1089' }; row.total = '3368';
    report.rows.find(row => row.key === 'emb_leomob').values = { '1º Turno': '586' };
    report.absences = [ { name: 'Pessoa A', type: 'falta', reason: 'Justificativa A', cell_name: 'Embalagem', shift: '1º Turno' },
      { name: 'Pessoa B', type: 'falta', reason: 'Justificativa B', cell_name: 'Embalagem', shift: '2º Turno' } ];
    return report;
  };
  it('gera somente o turno escolhido e recalcula o documento sem substituir os dados do dia', () => {
    const report = prepared(), original = JSON.stringify(report);
    const options = { messageMode: 'shift', withGoals: true, goals: [
      { cell: 'Embalagem', shift: '1º Turno', target: 2500, metric_unit: 'pieces' },
      { cell: 'Embalagem', shift: '2º Turno', target: 1200, metric_unit: 'pieces' },
    ] };
    const text = buildManualReportText(report, options);
    expect(text).toContain('🔄 Turno: 2º\n👤 Supervisor: Responsável B');
    expect(text).toContain('PRODUÇÃO DO TURNO'); expect(text).toContain('Total: 1.089 peças');
    for (const forbidden of ['1º Turno', 'Responsável A', '2.279', '3.368', '586', 'Pessoa A', 'Justificativa A']) expect(text).not.toContain(forbidden);
    expect(text).toContain('Pessoa B'); expect(text).toContain('📋 *Total: 1 ocorrência*');
    const exported = createManualDailyReportExport(report, options);
    expect(exported.metadata).toMatchObject({ messageMode: 'shift', shift: '2º Turno' });
    expect(exported.tables[0].columns.map(column => column.label)).not.toContain('1º Turno');
    expect(exported.tables[0].rows).toEqual([expect.objectContaining({ total: 1089, shift1: 1089 })]);
    expect(exported.tables.find(table => table.id === 'goals').rows).toEqual([expect.objectContaining({ shift: '2º Turno', target: 1200 })]);
    expect(JSON.stringify(exported.tables)).not.toContain('2279');
    expect(JSON.stringify(report)).toBe(original);
  });
  it('mantém texto livre exato e separado do lançamento e dos totais exportados', () => {
    const report = prepared(); const numericBefore = reportProductionRows(report, cells);
    report.customMessages = { '1º Turno': 'Mensagem do primeiro turno', '2º Turno': '📊 *Meu relatório*\nTexto digitado: 9999 sem alterar indicadores.' };
    expect(buildManualReportText(report, { messageMode: 'custom', withGoals: true })).toBe(report.customMessages['2º Turno']);
    const exported = createManualDailyReportExport(report, { messageMode: 'custom', withGoals: true });
    expect(exported.metadata).toMatchObject({ messageMode: 'custom', shift: '2º Turno' });
    expect(exported.tables).toHaveLength(1);
    expect(exported.tables[0].rows).toEqual([{ text: report.customMessages['2º Turno'] }]);
    expect(exported.filters.Metas).toBe('Sem metas');
    expect(reportProductionRows(report, cells)).toEqual(numericBefore);
  });
  it.each([null, [], 'mensagem', { '4º Turno': 'fora' }, { '1º Turno': 123 }, { '2º Turno': 'a'.repeat(10001) }])('rejeita formato ou tamanho inválido de mensagens: %j', customMessages => {
    expect(() => validateDailyReport({ ...base(), customMessages })).toThrow('10.000');
  });
  it('permite o limite e apagar uma mensagem salva, mas não gera um documento vazio', () => {
    const report = base(); report.customMessages = { '1º Turno': 'a'.repeat(10000) };
    expect(validateDailyReport(report)).toBe(report);
    report.customMessages['1º Turno'] = '';
    expect(validateDailyReport(report)).toBe(report);
    expect(() => buildManualReportText(report, { messageMode: 'custom' })).toThrow('Digite uma mensagem');
  });
});
