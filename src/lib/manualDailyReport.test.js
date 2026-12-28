import { describe, it, expect } from 'vitest';
import { REPORT_FIELDS, REPORT_SHIFTS, newDailyReport, editPackaging, validateDailyReport, reportProductionRows, buildManualReportText, lotBlockLines, reportLots, MAX_REPORT_LOTS, toggleProductionLot, isProductionLot, lotProgress, MAX_PRODUCTION_LOTS } from './manualDailyReport';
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

describe('lotes em operação vindos do sistema', () => {
  const lots = [
    { batch_id: 'b1', code: ' 16153 ', cells: [], planned: 1750, completed: 1701, percent: 97.44, customers: 4, orders: 14, started_on: null, imported_on: '2026-12-11', completed_on: null, status: 'in_progress', customer: null },
    { batch_id: 'b2', code: 'QA2013', cells: [{ cell: 'Corte', shifts: ['1º Turno'] }, { cell: 'Bordo ', shifts: ['2º Turno'] }], planned: 24, completed: 24, percent: 100, customers: 1, orders: 3, started_on: '2026-12-20', imported_on: '2026-12-19', completed_on: '2026-12-22', status: 'closed', customer: 'Cliente Exemplo' },
    { batch_id: 'b3', code: '16189', cells: [], planned: 2854, completed: 0, percent: 0, customers: 5, orders: 31, started_on: null, imported_on: '2026-12-22', completed_on: null, status: 'scheduled', customer: null },
    { batch_id: 'b4', code: '16190', cells: [], planned: 0, completed: 0, percent: 0, customers: 0, orders: 0, started_on: null, imported_on: '2026-12-22', completed_on: null, status: 'scheduled', customer: null },
  ];
  const report = () => {
    const value = newDailyReport('2026-12-22', cells);
    const row = value.rows.find(item => item.key === 'emb'); row.values = { '1º Turno': '81', '2º Turno': '561' }; row.total = '642';
    value.absences = [{ name: 'Pessoa Falta', type: 'falta', reason: 'Sem justificativa', cell_name: 'Embalagem', shift: '1º Turno', started_on: '2026-12-22', ended_on: '2026-12-23' }];
    value.atrLots = '15937 / 15940';
    return value;
  };

  it('lote em andamento vira tópico (andamento, peças, clientes e pedidos, entrada, conclusão); programado vai em lista curta', () => {
    const text = buildManualReportText(report(), { sectorName: 'LSM', lots });
    expect(text).toContain([
      '📦 *LOTES EM OPERAÇÃO* — 2 lotes',
      '▪️ *Lote 16153*', '  Andamento: 97,44%', '  Peças concluídas: 1.701 de 1.750', '  Clientes: 4 · Pedidos: 14', '  Importado em 11/12/2026',
      '▪️ *Lote QA2013*', '  Leitura no dia: Corte, Bordo', '  Andamento: 100%', '  Peças concluídas: 24 de 24', '  Clientes: 1 · Pedidos: 3', '  Início: 20/12/2026', '  Encerrado em 22/12/2026',
      '',
      '⏳ *LOTES PROGRAMADOS* — 2 lotes', '  16189 · 2.854 peças', '  16190',
      '',
    ].join('\n'));
    // Nome de cliente não vai para a mensagem; a ordem é produção, lotes, ausências, texto livre.
    expect(text).not.toContain('Cliente Exemplo');
    expect(text.indexOf('LOTES EM OPERAÇÃO')).toBeGreaterThan(text.indexOf('Peças embaladas'));
    expect(text.indexOf('LOTES PROGRAMADOS')).toBeLessThan(text.indexOf('ABSENTEÍSMO'));
    expect(text).toContain('📋 ATR · Lotes em operação: 15937 / 15940');
  });

  it('o lote é do setor: em mensagem de um turno ele continua, só com as leituras daquele turno', () => {
    const text = buildManualReportText(report(), { sectorName: 'LSM', lots, messageMode: 'shift', shift: '2º Turno' });
    expect(text).toContain('📦 *LOTES EM OPERAÇÃO* — 2 lotes\n▪️ *Lote 16153*\n  Andamento: 97,44%');
    expect(text).toContain('▪️ *Lote QA2013*\n  Leitura no turno: Bordo\n  Andamento: 100%');
    expect(reportLots(lots, '3º Turno').map(lot => [lot.code, lot.cells])).toEqual([['16153', []], ['QA2013', []], ['16189', []], ['16190', []]]);
    expect(lotBlockLines(lots, { shift: '3º Turno' }).join('\n')).not.toContain('Leitura no');
  });

  it('sem lotes nada muda; dado incompleto não vira linha inventada; lista longa fecha com a contagem do resto', () => {
    expect(buildManualReportText(report(), { sectorName: 'LSM', lots: [] })).toBe(buildManualReportText(report(), { sectorName: 'LSM' }));
    expect(lotBlockLines(null)).toEqual([]);
    expect(lotBlockLines([{ code: '', cells: [{ cell: 'Corte', shifts: ['1º Turno'] }] }, { cells: [] }])).toEqual([]);
    expect(lotBlockLines([{ code: 'X2', cells: [{ cell: 'Corte', shifts: ['1º Turno'] }], planned: 0, status: 'closed', started_on: 'ontem', imported_on: null }]))
      .toEqual(['📦 *LOTES EM OPERAÇÃO* — 1 lote', '▪️ *Lote X2*', '  Leitura no dia: Corte', '  Andamento: sem peças planejadas', '  Encerrado', '']);
    expect(lotBlockLines([{ code: 'P1', status: 'scheduled', planned: 10 }])).toEqual(['⏳ *LOTES PROGRAMADOS* — 1 lote', '  P1 · 10 peças', '']);
    const many = Array.from({ length: MAX_REPORT_LOTS + 1 }, (_, index) => ({ code: `L${index}`, cells: [], planned: 10, completed: 1, percent: 10, status: 'in_progress' }));
    expect(lotBlockLines(many).at(-2)).toBe('… e mais 1 lote.');
    const waiting = Array.from({ length: MAX_REPORT_LOTS + 3 }, (_, index) => ({ code: `P${index}`, cells: [], planned: 10, status: 'scheduled' }));
    expect(lotBlockLines(waiting).slice(-2)).toEqual(['… e mais 3 lotes.', '']);
  });

  it('a mensagem com lotes volta pela importação sem virar produção e sem perder o texto livre', () => {
    const text = buildManualReportText(report(), { sectorName: 'LSM', lots });
    const analysis = parseManualProductionSource(text, { rows: newDailyReport('2026-12-22', cells).rows, sectorName: 'LSM' });
    expect(analysis.errors).toEqual([]);
    expect(analysis.entries.map(entry => [entry.rowKey, entry.shift, entry.value])).toEqual([['emb', '1º Turno', '81'], ['emb', '2º Turno', '561']]);
    expect(analysis.absences.map(item => item.name)).toEqual(['Pessoa Falta']);
    expect(analysis.atrLots).toBe('15937 / 15940');
  });

  it('o documento exportado ganha a tabela dos lotes', () => {
    const definition = createManualDailyReportExport(report(), { sectorName: 'LSM', generatedBy: 'Supervisor A', lots });
    const table = definition.tables.find(item => item.id === 'lots');
    expect(table.columns.map(column => column.label)).toEqual(['Lote', 'Situação', 'Andamento (%)', 'Peças concluídas', 'Peças do lote', 'Clientes', 'Pedidos', 'Entrada', 'Leitura no dia']);
    expect(table.rows).toEqual([
      { code: '16153', cells: '—', percent: 97.44, completed: 1701, planned: 1750, customers: 4, orders: 14, start: '2026-12-11', status: 'Em produção' },
      { code: 'QA2013', cells: 'Corte, Bordo', percent: 100, completed: 24, planned: 24, customers: 1, orders: 3, start: '2026-12-20', status: 'Encerrado' },
      { code: '16189', cells: '—', percent: 0, completed: 0, planned: 2854, customers: 5, orders: 31, start: '2026-12-22', status: 'Programado' },
      { code: '16190', cells: '—', percent: 0, completed: 0, planned: 0, customers: 0, orders: 0, start: '2026-12-22', status: 'Programado' },
    ]);
    expect(createManualDailyReportExport(report(), { sectorName: 'LSM', generatedBy: 'Supervisor A' }).tables.some(item => item.id === 'lots')).toBe(false);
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

describe('lotes com produção no dia', () => {
  const open = [
    { batch_id: 'b1', code: '16153', cells: [], planned: 1750, completed: 1701, percent: 97.44, customers: 4, orders: 14, status: 'in_progress', imported_on: '2026-12-11' },
    { batch_id: 'b2', code: '16173', cells: [], planned: 389, completed: 388, percent: 99.77, customers: 4, orders: 9, status: 'in_progress', imported_on: '2026-12-16' },
    { batch_id: 'b3', code: '16189', cells: [], planned: 2854, completed: 0, percent: 0, customers: 5, orders: 31, status: 'scheduled', imported_on: '2026-12-22' },
  ];
  it('marca e desmarca pelo id do lote, sem repetir', () => {
    let report = newDailyReport('2026-12-28');
    report = toggleProductionLot(report, open[0], true);
    report = toggleProductionLot(report, open[0], true);
    report = toggleProductionLot(report, open[2], true);
    expect(report.productionLots).toEqual([{ batch_id: 'b1', code: '16153' }, { batch_id: 'b3', code: '16189' }]);
    expect([isProductionLot(report, open[0]), isProductionLot(report, open[1])]).toEqual([true, false]);
    expect(toggleProductionLot(report, open[0], false).productionLots).toEqual([{ batch_id: 'b3', code: '16189' }]);
  });
  it('o lote marcado sai em destaque com o percentual, o produzido e o que falta, e não se repete nos outros blocos', () => {
    const text = lotBlockLines(open, { production: [{ batch_id: 'b1', code: '16153' }, { batch_id: 'b3', code: '16189' }] }).join('\n');
    expect(text).toContain('🏭 *LOTES COM PRODUÇÃO* — 2 lotes\n▪️ *Lote 16153*\n  Andamento: 97,44%\n  Produzidas: 1.701 de 1.750 peças\n  Faltam: 49 peças\n▪️ *Lote 16189*\n  Andamento: 0%\n  Produzidas: 0 de 2.854 peças\n  Faltam: 2.854 peças\n\n📦 *LOTES EM OPERAÇÃO* — 1 lote\n▪️ *Lote 16173*');
    expect(text).not.toContain('LOTES PROGRAMADOS');
    expect(text.match(/Lote 16153/g)).toHaveLength(1);
    expect(text.split('\n').every(line => line.length <= 60)).toBe(true);
  });
  it('lote marcado que saiu da lista de abertos continua na mensagem só com o código; sem marca nada muda', () => {
    expect(lotBlockLines(open, { production: [{ batch_id: 'bx', code: '16100' }] }).slice(0, 2)).toEqual(['🏭 *LOTES COM PRODUÇÃO* — 1 lote', '▪️ *Lote 16100*']);
    expect(lotBlockLines([], { production: [{ code: '16100' }] })).toEqual(['🏭 *LOTES COM PRODUÇÃO* — 1 lote', '▪️ *Lote 16100*', '']);
    expect(lotBlockLines(open, { production: [] })).toEqual(lotBlockLines(open));
    expect(lotProgress({ planned: 10, completed: 12, percent: 100 })).toEqual({ planned: 10, completed: 12, remaining: 0, percent: 100 });
    expect(lotProgress({ planned: 0 })).toBeNull();
  });
  it('o documento do relatório traz a tabela dos lotes com produção, com produzidas e faltam, fora da tabela dos demais', () => {
    const report = { ...newDailyReport('2026-12-28'), productionLots: [{ batch_id: 'b1', code: '16153' }, { batch_id: 'bx', code: '16100' }] };
    const exported = createManualDailyReportExport(report, { sectorName: 'LSM', lots: open });
    const produced = exported.tables.find(table => table.id === 'production_lots');
    expect(produced.rows).toEqual([
      { code: '16153', status: 'Em produção', percent: 97.44, completed: 1701, remaining: 49, planned: 1750 },
      { code: '16100', status: '—', percent: null, completed: null, remaining: null, planned: null }]);
    expect(exported.tables.find(table => table.id === 'lots').rows.map(row => row.code)).toEqual(['16173', '16189']);
  });
  it('o relatório leva os lotes marcados e a validação recusa marca inválida', () => {
    const report = { ...newDailyReport('2026-12-28'), productionLots: [{ batch_id: 'b2', code: '16173' }] };
    expect(buildManualReportText(report, { sectorName: 'LSM', lots: open })).toContain('🏭 *LOTES COM PRODUÇÃO* — 1 lote\n▪️ *Lote 16173*\n  Andamento: 99,77%\n  Produzidas: 388 de 389 peças\n  Faltam: 1 peça');
    expect(() => validateDailyReport(report)).not.toThrow();
    expect(() => validateDailyReport({ ...report, productionLots: 'b2' })).toThrow(/lotes com produção/);
    expect(() => validateDailyReport({ ...report, productionLots: [{ code: '' }] })).toThrow(/lotes com produção/);
    expect(() => validateDailyReport({ ...report, productionLots: Array.from({ length: MAX_PRODUCTION_LOTS + 1 }, (_, i) => ({ code: String(i) })) })).toThrow(/lotes com produção/);
  });
});
