import { describe, it, expect } from 'vitest';
import { REPORT_FIELDS, REPORT_SHIFTS, newDailyReport, editPackaging, validateDailyReport, reportProductionRows, buildManualReportText, lotBlockLines, buildLotReportText, lotStageRows, selectedLots, absenceBlockLines, lateRegisteredAbsences, minutesLabel, reportLots, toggleProductionLot, isProductionLot, lotProgress, MAX_PRODUCTION_LOTS } from './manualDailyReport';
import { createManualDailyReportExport } from './manualDailyReportExport';
import { parseManualProductionSource } from './manualProductionImport';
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
    // Afastamento não é falta do dia: sai num bloco próprio, uma informação por linha.
    expect(text).toContain('🟠 *AFASTAMENTOS* — 1 pessoa\n▪️ *Pessoa sintética*\n  Embalagem · 1º Turno\n  Motivo: Afastamento informado\n  Retorno: sem data registrada');
    expect(text).not.toContain('ABSENTEÍSMO');
  });
  it('keeps all original quantities and products', () => {
    const report = base();
    expect(new Set(REPORT_FIELDS.map(r=>r.key)).size).toBe(32);
    expect(report.rows.find(r=>r.key==='emb_capas')).toMatchObject({kind:'product',cell_id:'emb',unit:'volumes'});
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
    expect(volumes.find(r=>r.metric_unit==='volumes')).toMatchObject({machine_name:'',product_name:'Capas fechadas'});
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
    expect(text).toContain('🔴 *ABSENTEÍSMO* — 1 ocorrência\n▪️ *Pessoa B*\n  Embalagem · 2º Turno\n  Falta · Justificativa B');
    expect(text).toContain('🎯 *METAS*\n▪️ *Embalagem*\n  2º Turno: meta de 1.200 peças');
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

describe('metas e ausências legíveis no celular', () => {
  const report = () => {
    const value = newDailyReport('2026-12-22', cells);
    value.supervisors = { '1º Turno': 'Supervisor A', '2º Turno': 'Supervisor B' };
    const row = value.rows.find(item => item.key === 'emb'); row.values = { '1º Turno': '81', '2º Turno': '561' }; row.total = '642';
    value.absences = [
      { name: 'Pessoa Falta', type: 'falta', reason: 'Sem justificativa', cell_name: 'Embalagem', shift: '1º Turno', started_on: '2026-12-22', ended_on: '2026-12-23' },
      { name: 'Pessoa Parcial', type: 'parcial', hours: 2, reason: 'Consulta', cell_name: 'Embalagem', shift: '2º Turno', started_on: '2026-12-22', ended_on: '2026-12-23' },
      { name: 'Pessoa  Afastada', type: 'afastamento', reason: 'Licença registrada', cell_name: 'Embalagem', shift: '2º Turno', started_on: '2026-11-01', ended_on: '2027-03-15' },
      { name: 'Pessoa Sem Data', type: 'afastamento', reason: '', cell_name: 'Embalagem', shift: '1º Turno', started_on: '2026-12-01' },
    ];
    return value;
  };
  const goals = [
    { cell: 'Embalagem', shift: '1º Turno', target: 1600, metric_unit: 'pieces', efficiencyTarget: 5.0625 },
    { cell: 'Embalagem', shift: '2º Turno', target: 1400, metric_unit: 'pieces', efficiencyTarget: 40.0714 },
    { cell: 'Embalagem', shift: '2º Turno', target: 0, metric_unit: 'covers', efficiencyTarget: null },
  ];

  it('agrupa as metas por célula, um turno por linha curta', () => {
    const text = buildManualReportText(report(), { withGoals: true, goals });
    expect(text).toContain('🎯 *METAS*\n▪️ *Embalagem*\n  1º Turno: 5,06% de 1.600 peças\n  2º Turno: 40,07% de 1.400 peças\n');
    expect(text).not.toContain('Atingimento:');
    for (const line of text.split('\n')) expect(line.length).toBeLessThanOrEqual(60);
  });

  it('separa faltas de afastamentos, com uma pessoa por tópico e o retorno só no afastamento', () => {
    const text = buildManualReportText(report());
    expect(text).toContain([
      '🔴 *ABSENTEÍSMO* — 2 ocorrências',
      '▪️ *Pessoa Falta*', '  Embalagem · 1º Turno', '  Falta · Sem justificativa',
      '▪️ *Pessoa Parcial*', '  Embalagem · 2º Turno', '  Falta parcial (2 h) · Consulta',
      '📋 1 falta · 1 falta parcial',
      '',
      '🟠 *AFASTAMENTOS* — 2 pessoas',
      '▪️ *Pessoa Afastada*', '  Embalagem · 2º Turno', '  Motivo: Licença registrada', '  Retorno: 15/03/2027',
      '▪️ *Pessoa Sem Data*', '  Embalagem · 1º Turno', '  Retorno: sem data registrada',
    ].join('\n'));
    // A falta guarda "fim = dia seguinte" no banco; isso não é data de retorno.
    expect(text).not.toContain('Retorno: 23/12/2026');
    expect(text.match(/Retorno:/g)).toHaveLength(2);
  });

  it('mostra só a contagem quando a fonte não traz nomes e mistura sem inventar detalhes', () => {
    const value = report();
    value.absences = [{ cell_name: 'Embalagem', shift: '2º Turno', type: 'falta', count: 2 }, value.absences[2]];
    const text = buildManualReportText(value);
    expect(text).toContain('🔴 *ABSENTEÍSMO* — 2 ocorrências\n▪️ Embalagem · 2º Turno: 2 ocorrências\n');
    expect(text).toContain('🟠 *AFASTAMENTOS* — 1 pessoa\n▪️ *Pessoa Afastada*');
    const summary = buildManualReportText(report(), { absenceSummaryOnly: true });
    expect(summary).toContain('🔴 *ABSENTEÍSMO* — 4 ocorrências\n▪️ Embalagem · 1º Turno: 2 ocorrências\n▪️ Embalagem · 2º Turno: 2 ocorrências');
    expect(summary).not.toContain('Pessoa');
  });

  it('a mensagem nova volta pela importação sem virar produção nem perder ausência', () => {
    const source = report();
    const text = buildManualReportText(source, { withGoals: true, goals, sectorName: 'LSM' });
    const analysis = parseManualProductionSource(text, { rows: newDailyReport('2026-12-22', cells).rows, sectorName: 'LSM' });
    expect(analysis.errors).toEqual([]);
    expect(analysis.warnings).toEqual([]);
    expect(analysis.entries.map(entry => [entry.rowKey, entry.shift, entry.value])).toEqual([['emb', '1º Turno', '81'], ['emb', '2º Turno', '561']]);
    expect(analysis.absences.map(item => [item.name, item.cell_name, item.type, item.shift, item.reason, item.hours, item.ended_on])).toEqual([
      ['Pessoa Falta', 'Embalagem', 'falta', '1º Turno', 'Sem justificativa', '', null],
      ['Pessoa Parcial', 'Embalagem', 'parcial', '2º Turno', 'Consulta', '2', null],
      ['Pessoa Afastada', 'Embalagem', 'afastamento', '2º Turno', 'Licença registrada', '', '2027-03-15'],
      ['Pessoa Sem Data', 'Embalagem', 'afastamento', '1º Turno', 'Ocorrência informada no relatório de produção; motivo não informado.', '', null],
    ]);
  });
});

describe('resumo por célula e setor', () => {
  const report = () => {
    const value = newDailyReport('2026-12-22', cells);
    value.supervisors = { '1º Turno': 'Supervisor A', '2º Turno': 'Supervisor B' };
    const set = (key, first, second) => { const row = value.rows.find(item => item.key === key); row.values = { ...(first ? { '1º Turno': String(first) } : {}), ...(second ? { '2º Turno': String(second) } : {}) }; row.total = String((first || 0) + (second || 0)); };
    set('emb', 81, 561); set('emb_capas', 4, 5); set('emb_leomob', 15, 0);
    set('c_homag1', 1200, 980); set('c_stefani', 800, 0); set('s1', 42, 38); set('s1_sob', 3, 2);
    value.absences = [{ name: 'Pessoa Afastada', type: 'afastamento', reason: 'Licença registrada', cell_name: 'Embalagem', shift: '2º Turno', started_on: '2026-11-01', ended_on: '2027-03-15' }];
    return value;
  };

  it('soma as máquinas de cada célula por turno e fecha o setor por unidade, sem misturar unidades', () => {
    const text = buildManualReportText(report(), { sectorName: 'LSM', cells, layout: 'cells' });
    expect(text).toContain('🏭 *PRODUÇÃO POR CÉLULA — DO DIA*');
    expect(text).toContain('▪️ *Bordo*\n  1º Turno: 2.000 metros\n  2º Turno: 980 metros\n  Total: 2.980 metros');
    expect(text).toContain('▪️ *Corte*\n  1º Turno: 42 chapas\n  2º Turno: 38 chapas\n  Total: 80 chapas');
    expect(text).toContain('▪️ *Embalagem (peças)*\n  1º Turno: 81 peças\n  2º Turno: 561 peças\n  Total: 642 peças');
    expect(text).toContain('▪️ *Embalagem (volumes)*\n  1º Turno: 4 volumes\n  2º Turno: 5 volumes\n  Total: 9 volumes');
    // Cada unidade veio de uma célula só: o total do setor repetiria os tópicos e não aparece.
    expect(text).not.toContain('TOTAL DO SETOR');
    // Duas células na mesma unidade: aí o setor fecha por unidade, com todas as unidades.
    const both = report(); const cnc = both.rows.find(item => item.key === 'ur'); cnc.cell_id = 'bordo'; cnc.unit = 'pieces'; cnc.values = { '1º Turno': '19' }; cnc.total = '19';
    const summed = buildManualReportText(both, { sectorName: 'LSM', cells, layout: 'cells' });
    expect(summed).toContain('🧮 *TOTAL DO SETOR*\n▪️ *Metros*\n  1º Turno: 2.000 metros');
    // Embalagem é a última etapa: a peça usinada (aqui na célula Bordo) é a mesma que é embalada e não soma de novo.
    expect(summed).toContain('▪️ *Peças*\n  Última etapa: Embalagem\n  1º Turno: 81 peças\n  2º Turno: 561 peças\n  Total: 642 peças');
    expect(summed).not.toContain('661');
    // Dia em que só as etapas anteriores produziram: a última etapa continua sendo a Embalagem.
    const early = report(); for (const key of ['emb']) { const row = early.rows.find(item => item.key === key); row.values = {}; row.total = ''; }
    for (const [key, cell] of [['ur', 'Usinagem CNC'], ['ub', 'Furação']]) { const row = early.rows.find(item => item.key === key); row.cell = cell; row.unit = 'pieces'; row.values = { '1º Turno': '50' }; row.total = '50'; }
    expect(buildManualReportText(early, { cells, layout: 'cells', flowCells: ['Embalagem'] })).toContain('▪️ *Peças*\n  Última etapa: Embalagem\n  Sem apontamento');
    // Máquinas, sobras e Leo Mob são detalhes do formato por máquina.
    for (const detail of ['Homag 1', 'Stefani', 'Biesse 1', 'Sobra', 'Leo Mob', 'Coladeira', 'Seccionadora']) expect(text).not.toContain(detail);
    // Cabeçalho e afastamentos continuam iguais ao formato por máquina.
    expect(text).toContain('👤 Supervisor: Supervisor A');
    expect(text).toContain('🟠 *AFASTAMENTOS* — 1 pessoa\n▪️ *Pessoa Afastada*\n  Embalagem · 2º Turno\n  Motivo: Licença registrada\n  Retorno: 15/03/2027');
  });

  it('no formato de um turno mostra só aquele turno, sem linha de total repetida', () => {
    const text = buildManualReportText(report(), { sectorName: 'LSM', cells, layout: 'cells', messageMode: 'shift', shift: '2º Turno' });
    expect(text).toContain('🏭 *PRODUÇÃO POR CÉLULA — DO TURNO*');
    expect(text).toContain('▪️ *Bordo*\n  2º Turno: 980 metros\n▪️ *Corte*');
    expect(text).not.toContain('1º Turno');
    expect(text).not.toContain('Total: ');
  });

  it('com uma célula só não repete o total; as metas entram no mesmo bloco de sempre', () => {
    const value = newDailyReport('2026-12-22', cells);
    const row = value.rows.find(item => item.key === 'emb'); row.values = { '1º Turno': '81' }; row.total = '81';
    const text = buildManualReportText(value, { cells, layout: 'cells', withGoals: true, goals: [{ cell: 'Embalagem', shift: '1º Turno', target: 1600, metric_unit: 'pieces', efficiencyTarget: 5.0625 }] });
    expect(text).toContain('▪️ *Embalagem*\n  1º Turno: 81 peças\n\n🎯 *METAS*\n▪️ *Embalagem*\n  1º Turno: 5,06% de 1.600 peças');
    expect(text).not.toContain('TOTAL DO SETOR');
  });

  it('o formato por máquina não muda e um formato desconhecido é recusado', () => {
    expect(buildManualReportText(report(), { sectorName: 'LSM', cells, layout: 'machines' })).toBe(buildManualReportText(report(), { sectorName: 'LSM', cells }));
    expect(() => buildManualReportText(report(), { cells, layout: 'outro' })).toThrow('Confira o formato da mensagem.');
  });

  it('o resumo não é aceito na importação como se fosse lançamento por máquina', () => {
    const text = buildManualReportText(report(), { sectorName: 'LSM', cells, layout: 'cells' });
    const analysis = parseManualProductionSource(text, { rows: newDailyReport('2026-12-22', cells).rows, sectorName: 'LSM' });
    expect(analysis.entries).toEqual([]);
    expect(analysis.errors).toEqual(['Esta mensagem é um resumo por célula e setor. Para importar, use a mensagem detalhada por máquina.']);
  });
});

const openLots = [
  { batch_id: 'b1', code: ' 16153 ', cells: [], planned: 1750, completed: 1701, percent: 97.44, customers: 4, orders: 14, status: 'in_progress', imported_on: '2026-12-11', customer: 'Cliente Exemplo' },
  { batch_id: 'b2', code: 'QA2013', cells: [{ cell: 'Corte', shifts: ['1º Turno'] }], planned: 24, completed: 24, percent: 100, customers: 1, orders: 3, started_on: '2026-12-20', completed_on: '2026-12-22', status: 'closed' },
  { batch_id: 'b3', code: '16189', cells: [], planned: 2854, completed: 0, percent: 0, customers: 5, orders: 31, status: 'scheduled', imported_on: '2026-12-22' },
  { batch_id: 'b4', code: '16190', cells: [], planned: 0, completed: 0, percent: 0, status: 'scheduled' },
];
const stageData = { b1: [
  { stage_code: 'packaging', required_pieces: 1750, effective_completed_pieces: 1701, replacement_pending_pieces: 3 },
  { stage_code: 'cut', required_pieces: 1750, effective_completed_pieces: 1750, replacement_pending_pieces: 0 },
  { stage_code: 'joinery', required_pieces: 0, effective_completed_pieces: 0 },
  { stage_code: 'edge', required_pieces: 40000, effective_completed_pieces: 39999 },
  { stage_code: 'drill', required_pieces: 300, effective_completed_pieces: 0 },
  { stage_code: 'desconhecida', required_pieces: 5, effective_completed_pieces: 1 },
] };
const dayReport = () => {
  const value = newDailyReport('2026-12-22', cells);
  const row = value.rows.find(item => item.key === 'emb'); row.values = { '1º Turno': '81', '2º Turno': '561' }; row.total = '642';
  value.absences = [{ name: 'Pessoa Falta', type: 'falta', reason: 'Sem justificativa', cell_name: 'Embalagem', shift: '1º Turno', started_on: '2026-12-22', ended_on: '2026-12-23' }];
  return value;
};
const choose = (...codes) => codes.reduce((value, code) => toggleProductionLot(value, openLots.find(lot => lot.code.trim() === code), true), dayReport());

describe('lote selecionado leva metas e andamento; sem seleção vai o padrão', () => {
  it('sem lote selecionado a mensagem não tem nenhum bloco de lote nem de metas', () => {
    const text = buildManualReportText(dayReport(), { sectorName: 'LSM', lots: openLots, stages: stageData });
    expect(text).toBe(buildManualReportText(dayReport(), { sectorName: 'LSM' }));
    expect(text).not.toMatch(/LOTE|METAS|16153/);
    expect(text).toMatch(/📦 \*EMBALAGEM — PRODUÇÃO DO DIA\*[\s\S]*🔴 \*ABSENTEÍSMO\* — 1 ocorrência/);
    expect(createManualDailyReportExport(dayReport(), { sectorName: 'LSM', lots: openLots }).tables.map(table => table.id)).toEqual(['production', 'absences', 'identification']);
  });

  it('entram só os lotes selecionados, depois da produção e das metas e antes das ausências', () => {
    const goals = [{ cell: 'Embalagem', shift: '1º Turno', target: 100, metric_unit: 'pieces', efficiencyTarget: 81 }];
    const text = buildManualReportText(choose('16153', 'QA2013'), { sectorName: 'LSM', lots: openLots, goals, withGoals: true });
    expect(text).toContain([
      '📦 *ANDAMENTO DOS LOTES* — 2 lotes',
      '▪️ *Lote 16153*', '  Andamento: 97,44%', '  Produzidas: 1.701 de 1.750 peças', '  Faltam: 49 peças',
      '▪️ *Lote QA2013*', '  Andamento: 100%', '  Produzidas: 24 de 24 peças', '  Faltam: nenhuma peça', '  Encerrado em 22/12/2026', '',
    ].join('\n'));
    expect(['EMBALAGEM', '🎯 *METAS*', 'ANDAMENTO DOS LOTES', 'ABSENTEÍSMO'].map(part => text.indexOf(part))).toEqual([...['EMBALAGEM', '🎯 *METAS*', 'ANDAMENTO DOS LOTES', 'ABSENTEÍSMO'].map(part => text.indexOf(part))].sort((x, y) => x - y));
    expect(text).not.toMatch(/Cliente Exemplo|16189|PROGRAMADOS|EM OPERAÇÃO/);
    expect(text.split('\n').every(line => line.length <= 60)).toBe(true);
  });

  it('com o detalhe ligado, cada etapa do roteiro vira uma linha curta', () => {
    const report = { ...choose('16153'), lotStages: true };
    expect(buildManualReportText(report, { lots: openLots, stages: stageData })).toContain([
      '📦 *ANDAMENTO DO LOTE*', '▪️ *Lote 16153*', '  Andamento: 97,44%', '  Produzidas: 1.701 de 1.750 peças', '  Faltam: 49 peças',
      '  ✅ Corte: 1.750 de 1.750', '  🟨 Bordo: 39.999 de 40.000 · faltam 1', '  ⬜ Furação: 0 de 300 · faltam 300', '  🟨 Embalagem: 1.701 de 1.750 · faltam 49', '',
    ].join('\n'));
    // Etapa que o roteiro não pede ou que o sistema não conhece fica de fora; quase pronto não vira 100%.
    expect(lotStageRows(stageData.b1).map(stage => [stage.code, stage.percent])).toEqual([['cut', 100], ['edge', 99.99], ['drill', 0], ['packaging', 97.2]]);
    expect(buildManualReportText({ ...report, lotStages: false }, { lots: openLots, stages: stageData })).not.toContain('Furação');
  });

  it('a mensagem volta pela importação sem virar produção', () => {
    const text = buildManualReportText({ ...choose('16153'), lotStages: true, atrLots: '15937 / 15940' }, { sectorName: 'LSM', lots: openLots, stages: stageData });
    const analysis = parseManualProductionSource(text, { rows: newDailyReport('2026-12-22', cells).rows, sectorName: 'LSM' });
    expect(analysis.errors).toEqual([]);
    expect(analysis.entries.map(entry => [entry.rowKey, entry.shift, entry.value])).toEqual([['emb', '1º Turno', '81'], ['emb', '2º Turno', '561']]);
    expect(analysis.absences.map(item => item.name)).toEqual(['Pessoa Falta']);
    expect(analysis.atrLots).toBe('15937 / 15940');
  });

  it('o documento ganha a tabela do lote e a das etapas', () => {
    const tables = createManualDailyReportExport({ ...choose('16153'), lotStages: true }, { sectorName: 'LSM', lots: openLots, stages: stageData }).tables;
    expect(tables.map(table => table.id)).toEqual(['production', 'production_lots', 'lot_stages', 'absences', 'identification']);
    expect(tables[1].rows).toEqual([{ code: '16153', status: 'Em produção', percent: 97.44, completed: 1701, remaining: 49, planned: 1750 }]);
    expect(tables[2].rows[3]).toEqual({ code: '16153', stage: 'Embalagem', completed: 1701, required: 1750, remaining: 49, percent: 97.2, replacement: 3 });
    // Etapas ainda não lidas não derrubam o documento.
    expect(createManualDailyReportExport({ ...choose('16153'), lotStages: true }, { sectorName: 'LSM', lots: openLots }).tables.map(table => table.id)).toEqual(['production', 'production_lots', 'absences', 'identification']);
  });

  it('seleciona e retira pelo id do lote, sem repetir, e a validação recusa seleção inválida', () => {
    const report = toggleProductionLot(choose('16153', '16189'), openLots[0], true);
    expect(report.productionLots).toEqual([{ batch_id: 'b3', code: '16189' }, { batch_id: 'b1', code: '16153' }]);
    expect([isProductionLot(report, openLots[0]), isProductionLot(report, openLots[1])]).toEqual([true, false]);
    expect(toggleProductionLot(report, openLots[0], false).productionLots).toEqual([{ batch_id: 'b3', code: '16189' }]);
    // Lote que saiu da lista de abertos continua na mensagem, só com o código.
    expect(lotBlockLines(selectedLots({ productionLots: [{ batch_id: 'bx', code: '16100' }] }, openLots))).toEqual(['📦 *ANDAMENTO DO LOTE*', '▪️ *Lote 16100*', '']);
    expect(lotProgress({ planned: 10, completed: 12, percent: 100 })).toEqual({ planned: 10, completed: 12, remaining: 0, percent: 100 });
    expect(lotProgress({ planned: 0 })).toBeNull();
    expect(reportLots(openLots, '3º Turno').map(lot => [lot.code, lot.cells])).toEqual([['16153', []], ['QA2013', []], ['16189', []], ['16190', []]]);
    expect(() => validateDailyReport(choose('16153'))).not.toThrow();
    for (const productionLots of ['b2', [{ code: '' }], Array.from({ length: MAX_PRODUCTION_LOTS + 1 }, (_, i) => ({ code: String(i) }))])
      expect(() => validateDailyReport({ ...dayReport(), productionLots })).toThrow(/lotes para o relatório/);
  });
});

describe('relatório do lote por etapa produtiva', () => {
  const text = (report, options) => buildManualReportText(report, { sectorName: 'LSM', lots: openLots, stages: stageData, messageMode: 'lots', position: '30/12 às 14:32', ...options });
  it('um lote: situação, andamento e uma etapa por tópico, com o que falta e a reposição', () => {
    expect(text(choose('16153'))).toBe([
      '📦 *RELATÓRIO DO LOTE 16153*', '📅 Data: 22/12/2026', 'Setor: LSM', '🕐 Posição de 30/12 às 14:32', '',
      '📊 *ANDAMENTO*', '  Situação: Em produção', '  Andamento: 97,44%', '  Produzidas: 1.701 de 1.750 peças', '  Faltam: 49 peças', '  Clientes: 4 · Pedidos: 14', '  Importado em 11/12/2026', '',
      '🔧 *ETAPAS PRODUTIVAS*',
      '✅ *Corte*', '  1.750 de 1.750 peças (100%)',
      '🟨 *Bordo*', '  39.999 de 40.000 peças (99,99%)', '  Falta 1 peça',
      '⬜ *Furação*', '  0 de 300 peças (0%)', '  Faltam 300 peças',
      '🟨 *Embalagem*', '  1.701 de 1.750 peças (97,2%)', '  Faltam 49 peças', '  Em reposição: 3 peças',
    ].join('\n'));
  });
  it('vários lotes ficam separados; sem roteiro ou sem leitura a mensagem diz isso', () => {
    const several = text(choose('16153', '16190'), { stages: { ...stageData, b4: [] } });
    expect(several).toMatch(/^📦 \*RELATÓRIO DOS LOTES\* — 2 lotes/);
    expect(several).toContain('📊 *LOTE 16190*\n  Situação: Programado\n  Andamento: sem peças planejadas\n\n🔧 *ETAPAS DO LOTE 16190*\n  Lote sem roteiro por etapa.');
    expect(text(choose('16153'), { stages: {} })).toContain('🔧 *ETAPAS PRODUTIVAS*\n  Etapas não disponíveis agora.');
    expect(several.split('\n').every(line => line.length <= 60)).toBe(true);
  });
  it('sem lote selecionado explica o que fazer, na mensagem e no documento', () => {
    expect(() => text(dayReport())).toThrow('Selecione o lote no cartão "Lotes em operação" para gerar este relatório.');
    expect(() => buildLotReportText([], { date: '2026-12-22' })).toThrow(/Selecione o lote/);
    expect(() => createManualDailyReportExport(dayReport(), { sectorName: 'LSM', lots: openLots, messageMode: 'lots' })).toThrow(/Selecione o lote/);
    const definition = createManualDailyReportExport(choose('16153'), { sectorName: 'LSM', lots: openLots, stages: stageData, messageMode: 'lots', position: '30/12 às 14:32' });
    expect([definition.title, definition.subtitle, definition.tables.map(table => table.id)]).toEqual(['Relatório do Lote', 'LSM · Lote 16153', ['production_lots', 'lot_stages']]);
  });
  it('importar esse relatório avisa que ele não traz produção', () => {
    const analysis = parseManualProductionSource(text(choose('16153')), { rows: newDailyReport('2026-12-22', cells).rows, sectorName: 'LSM' });
    expect([analysis.entries, analysis.errors]).toEqual([[], ['Este é o relatório do lote, com o andamento por etapa. Ele não traz produção para importar.']]);
  });
});

describe('o que aconteceu em cada ausência cadastrada', () => {
  const person = (name, occurrences, extra = {}) => ({ name, type: 'ausencia', source: 'hr_absence', cell_name: 'Embalagem', shift: '2º Turno', started_on: '2026-12-29', occurrences, ...extra });
  const block = (...absences) => absenceBlockLines(absences).join('\n');
  it('atraso leva tipo, horário e duração, no lugar de "Ausência cadastrada"', () => {
    expect(block(person('Pessoa Atraso', [{ kind: 'atraso', from: '14:15', until: '15:30', minutes: 75 }])))
      .toBe('🔴 *ABSENTEÍSMO* — 1 ocorrência\n▪️ *Pessoa Atraso*\n  Embalagem · 2º Turno\n  Atraso: chegou às 15:30 (1h15)\n');
  });
  it('saída antecipada, horas no meio, falta e banco de horas, com o resumo dos tipos no fim', () => {
    const text = block(
      person('Pessoa A', [{ kind: 'saida_antecipada', from: '21:00', until: '23:00', minutes: 120 }]),
      person('Pessoa B', [{ kind: 'parcial', from: '17:00', until: '17:45', minutes: 45 }]),
      person('Pessoa C', [{ kind: 'falta', from: '14:15', until: '23:00', minutes: 525 }]),
      person('Pessoa D', [{ kind: 'falta', from: '14:15', until: '23:00', minutes: 525, time_bank: 480 }]),
      person('Pessoa E', [{ kind: 'atraso', from: '14:15', until: '15:00', minutes: 45, time_bank: 45 }]),
      person('Pessoa F', [{ kind: 'falta', time_bank: 0 }]));
    for (const line of ['Saída antecipada: saiu às 21:00 (2h)', 'Falta parcial: das 17:00 às 17:45 (45 min)', '  Falta\n', 'Banco de horas: turno inteiro (8h)', 'Banco de horas: chegou às 15:00 (45 min)', 'Banco de horas: turno inteiro\n']) expect(text).toContain(line);
    expect(text).toContain('📋 1 falta · 1 saída antecipada\n  1 falta parcial · 3 por banco de horas');
    expect(text).not.toMatch(/saldo|Ausência cadastrada/i);
    expect(text.split('\n').every(line => line.length <= 60)).toBe(true);
  });
  it('dois lançamentos no mesmo dia saem em duas linhas; afastamento vai para o bloco dele', () => {
    const text = block(person('Pessoa G', [{ kind: 'atraso', from: '14:15', until: '15:00', minutes: 45 }, { kind: 'saida_antecipada', from: '22:00', until: '23:00', minutes: 60 }]),
      person('Pessoa H', [{ kind: 'afastamento', return_on: '2027-02-04' }]));
    expect(text).toContain('  Atraso: chegou às 15:00 (45 min)\n  Saída antecipada: saiu às 22:00 (1h)');
    expect(text).toContain('🟠 *AFASTAMENTOS* — 1 pessoa\n▪️ *Pessoa H*\n  Embalagem · 2º Turno\n  Retorno: 04/02/2027');
  });
  it('a duração é escrita sem casa decimal', () => {
    expect([0, 45, 60, 75, 480].map(minutesLabel)).toEqual(['', '45 min', '1h', '1h15', '8h']);
  });
  it('lançada depois do último salvamento entra; retirada de propósito continua fora', () => {
    const row = { ...person('Pessoa Atraso'), id: 'r1', cell_id: 'emb', employee_id: 'p1', temporal_basis: 'registered_schedule', source_refs: [{ id: 'h1', revision: 1 }] };
    delete row.occurrences;
    const data = registered_at => ({ updated_at: '2026-12-29T20:00:00Z', registered_absences: { rows: [row], details: { r1: { registered_at, occurrences: [] } } } });
    expect(lateRegisteredAbsences({ absences: [] }, data('2026-12-29T21:00:00Z'))).toEqual([row]);
    expect(lateRegisteredAbsences({ absences: [] }, data('2026-12-29T19:00:00Z'))).toEqual([]);
    expect(lateRegisteredAbsences({ absences: [{ id: 'm1', employee_id: 'p1', name: 'Pessoa Atraso', shift: '2º Turno', type: 'parcial' }] }, data('2026-12-29T21:00:00Z'))).toEqual([]);
    expect(lateRegisteredAbsences({ absences: [] }, { ...data('2026-12-29T21:00:00Z'), updated_at: null })).toEqual([]);
  });
});

describe('capas fechadas contam na célula Capas Fechadas', () => {
  const withCovers = [...cells, { id: 'capas', name: 'Capas Fechadas' }];
  const filled = (list) => {
    const value = newDailyReport('2026-12-23', list);
    const set = (key, first, second) => { const row = value.rows.find(item => item.key === key); row.values = { '1º Turno': String(first), '2º Turno': String(second) }; row.total = String(first + second); };
    set('emb', 81, 561); set('emb_capas', 4, 5);
    return value;
  };

  it('a linha aponta para a célula Capas Fechadas quando o setor tem essa célula; senão segue em Embalagem', () => {
    const row = newDailyReport('2026-12-23', withCovers).rows.find(item => item.key === 'emb_capas');
    expect(row).toMatchObject({ kind: 'product', unit: 'volumes', section: 'Embalagem', cell_id: 'capas' });
    expect(row).not.toHaveProperty('fallbackAliases');
    expect(newDailyReport('2026-12-23', cells).rows.find(item => item.key === 'emb_capas').cell_id).toBe('emb');
    expect(newDailyReport('2026-12-23', []).rows.find(item => item.key === 'emb_capas').cell_id).toBe('');
    // Nome com espaço ou acento diferente no cadastro continua sendo a mesma célula.
    expect(newDailyReport('2026-12-23', [{ id: 'x', name: ' capas fechadas ' }]).rows.find(item => item.key === 'emb_capas').cell_id).toBe('x');
    // As outras linhas da Embalagem não mudam de célula.
    for (const key of ['emb', 'emb_leomob']) expect(newDailyReport('2026-12-23', withCovers).rows.find(item => item.key === key).cell_id).toBe('emb');
  });

  it('os apontamentos gerados saem na célula certa e a mensagem por máquina não muda', () => {
    const entries = reportProductionRows(filled(withCovers), withCovers);
    expect(entries.filter(entry => entry.metric_unit === 'volumes').map(entry => [entry.cell, entry.shift, Number(entry.covers_quantity ?? entry.produced ?? entry.realized_quantity)])).toEqual([['Capas Fechadas', '1º Turno', 4], ['Capas Fechadas', '2º Turno', 5]]);
    expect(entries.filter(entry => entry.metric_unit === 'pieces').every(entry => entry.cell === 'Embalagem')).toBe(true);
    expect(buildManualReportText(filled(withCovers), { sectorName: 'LSM', cells: withCovers })).toBe(buildManualReportText(filled(cells), { sectorName: 'LSM', cells }));
  });

  it('no resumo por célula as capas viram um tópico da célula Capas Fechadas', () => {
    const text = buildManualReportText(filled(withCovers), { sectorName: 'LSM', cells: withCovers, layout: 'cells' });
    expect(text).toContain('▪️ *Embalagem*\n  1º Turno: 81 peças\n  2º Turno: 561 peças\n  Total: 642 peças\n▪️ *Capas Fechadas*\n  1º Turno: 4 volumes\n  2º Turno: 5 volumes\n  Total: 9 volumes');
    expect(text).not.toContain('Embalagem (volumes)');
  });

  it('a meta em volumes sai ao lado do realizado e o relatório antigo, em capas, continua legível', () => {
    const goals = [{ cell: 'Capas Fechadas', shift: '1º Turno', target: 10, metric_unit: 'volumes', efficiencyTarget: 40 }];
    expect(buildManualReportText(filled(withCovers), { cells: withCovers, withGoals: true, goals }))
      .toContain('🎯 *METAS*\n▪️ *Capas Fechadas*\n  1º Turno: 40% de 10 volumes');
    const old = filled(withCovers); old.rows.find(row => row.key === 'emb_capas').unit = 'covers';
    expect(buildManualReportText(old, { cells: withCovers })).toContain('▪️ *Capas fechadas*\n  1º Turno: 4 capas\n  2º Turno: 5 capas\n  Total: 9 capas');
  });
});
