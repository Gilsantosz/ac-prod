import { describe, it, expect } from 'vitest';
import { REPORT_FIELDS, REPORT_SHIFTS, newDailyReport, editPackaging, validateDailyReport, reportProductionRows, buildManualReportText } from './manualDailyReport';
import { createManualDailyReportExport } from './manualDailyReportExport';
const cells = [{id:'corte',name:'Corte'},{id:'bordo',name:'Bordo'},{id:'emb',name:'Embalagem'}];
const base = () => newDailyReport('2026-10-21',cells);
describe('validated HTML production report rules', () => {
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
