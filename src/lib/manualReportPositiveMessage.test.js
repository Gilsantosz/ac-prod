import { describe, expect, it } from 'vitest';
import { buildManualReportText, newDailyReport } from './manualDailyReport';
describe('messages contain only recorded positive quantities', () => {
  it('omits empty and zero items and shifts while preserving the saved values', () => {
    const report = newDailyReport('2026-10-25');
    report.rows[0].values = { '1º Turno':'0', '2º Turno':'12.5' }; report.rows[0].total = '12.5';
    report.rows[1].values = { '1º Turno':'0' }; report.rows[1].total = '0';
    const before = structuredClone(report), text = buildManualReportText(report);
    expect(text).toContain('12,5 metros'); expect(text).not.toContain('1º Turno: 0');
    expect(text).not.toContain('*Homag 2*'); expect(text).not.toContain('🔄 Turno: 1º');
    expect(report).toEqual(before);
  });
  it('summarizes absences without disclosing names, reasons or individual hours', () => {
    const report = newDailyReport('2026-10-25');
    report.absences = [{ name:'PRIVATE_PERSON',reason:'PRIVATE_MEDICAL_REASON',hours:2,type:'parcial',cell_name:'Corte',shift:'1º Turno' }];
    const text = buildManualReportText(report,{absenceSummaryOnly:true});
    expect(text).toContain('Corte · 1º Turno: 1 ocorrência'); expect(text).not.toMatch(/PRIVATE_|2 h/);
  });
});
