import { describe, expect, it } from 'vitest';
import { hydrateDailyReport, newDailyReport, validateDailyReport, buildManualReportText } from './manualDailyReport';
import { refreshRegisteredAbsences, registeredAbsenceChanges, withRegisteredDetails } from './manualReportRegisteredAbsences';

const registered = (id, cell = 'Corte', shift = '1º Turno') => ({ id,source:'hr_absence',source_refs:[{id:'origin-'+id,revision:1}],employee_id:'person-'+id,operator_id:null,name:'Pessoa '+id,cell_id:'cell-'+cell,cell_name:cell,shift,type:'ausencia',reason:'',started_on:'2001-03-05',ended_on:null,temporal_basis:'registered_schedule' });
describe('registered absence integration', () => {
  it('autofills only a new report; a saved snapshot remains unchanged', () => {
    const row = registered('1');
    expect(hydrateDailyReport('2001-03-05',{registered_absences:{rows:[row]}}).absences).toEqual([row]);
    const historical = newDailyReport('2001-03-05');
    expect(hydrateDailyReport('2001-03-05',{report:historical,registered_absences:{rows:[row]}})).toBe(historical);
  });
  it('shows what happened from the registry beside the saved reference, never inside it', () => {
    const report={...newDailyReport('2001-03-05'),absences:[registered('1'),registered('2'),{id:'manual',name:'Outra pessoa',cell_name:'Corte',shift:'1º Turno',type:'falta',reason:'Informada'}]};
    const occurrences=[{kind:'atraso',from:'14:15',until:'15:30',minutes:75}], shown=withRegisteredDetails(report,{details:{1:{occurrences},manual:{occurrences}}});
    expect(shown.absences.map(row=>row.occurrences)).toEqual([occurrences,undefined,undefined]);
    expect(report.absences[0]).not.toHaveProperty('occurrences');
    expect(buildManualReportText(shown)).toContain('  Atraso: chegou às 15:30 (1h15)');
    for (const projection of [undefined,{},{details:{}},{details:{9:{occurrences}}}]) expect(withRegisteredDetails(report,projection)).toBe(report);
  });
  it('refreshes the selected cell and preserves manual records and other cells', () => {
    const manual={id:'manual',name:'Outra pessoa',cell_name:'Corte',shift:'1º Turno',type:'falta',reason:'Informada'};
    const before={...newDailyReport('2001-03-05'),absences:[registered('1'),registered('2','Bordo'),manual]};
    const updated={...registered('1'),source_refs:[{id:'origin-1',revision:2}]};
    const next=refreshRegisteredAbsences(before,{rows:[updated,registered('3','Bordo')]},'Corte');
    expect(next.absences).toEqual([registered('2','Bordo'),manual,updated]);
    expect(before.absences[0].source_refs[0].revision).toBe(1);
    expect(registeredAbsenceChanges(before,{rows:[updated,registered('2','Bordo')]})).toBe(1);
    expect(registeredAbsenceChanges(before,{rows:[]})).toBe(2);
  });
  it('keeps permission loss distinct from cancellation or an empty authorized source',()=>{
    const report={...newDailyReport('2001-03-05'),absences:[registered('1')]};
    expect(registeredAbsenceChanges(report,{available:false,rows:[]})).toBe(0);
    expect(()=>refreshRegisteredAbsences(report,{available:false,rows:[]})).toThrow(/preservados/);
    expect(report.absences).toHaveLength(1);
  });
  it('accepts verified reference shapes without an invented justification', () => {
    const report={...newDailyReport('2001-03-05'),absences:[registered('1')]};
    expect(validateDailyReport(report)).toBe(report);
    expect(buildManualReportText(report)).toMatch(/🔴 \*ABSENTEÍSMO\* — 1 ocorrência\n▪️ \*.+\*\n  .+ · .+ Turno\n  Ausência cadastrada(\n|$)/);
    expect(buildManualReportText(report,{absenceSummaryOnly:true})).not.toContain('Pessoa');
    const two=buildManualReportText({...report,absences:[registered('1'),registered('2')]});
    expect(two).toContain('🔴 *ABSENTEÍSMO* — 2 ocorrências');expect(two.match(/Ausência cadastrada/g)).toHaveLength(2);expect(two).not.toContain('undefined');
    expect(()=>validateDailyReport({...report,absences:[{...registered('1'),source_refs:[]}]})).toThrow(/referências/);
    expect(()=>validateDailyReport({...report,absences:[{...registered('1'),source:undefined}]})).toThrow();
  });
  it('reconciles a renamed cell by UUID for both the current label and its historical alias', () => {
    const row=registered('1');
    const report={...newDailyReport('2001-03-05'),absences:[row]};
    const current={...row,cell_name:'Seccionadora',source_refs:[{id:'origin-1',revision:2}]};
    const catalogue=[{id:row.cell_id,name:'Seccionadora'}];
    expect(refreshRegisteredAbsences(report,{rows:[current]},'Seccionadora',catalogue).absences).toEqual([current]);
    expect(refreshRegisteredAbsences(report,{rows:[current]},'Corte',catalogue).absences).toEqual([current]);
  });
  it('refuses manual duplicates and keeps separate registered productive shifts', () => {
    const hr=registered('1');
    const manual={id:'manual',employee_id:hr.employee_id,name:hr.name,cell_name:'Corte',shift:'1º Turno',type:'falta',reason:'Informada'};
    const report={...newDailyReport('2001-03-05'),absences:[hr,manual]};
    expect(()=>validateDailyReport(report)).toThrow(/mesma|cadastrada/);
    const linked={...hr,operator_id:'operator-1'};
    expect(()=>validateDailyReport({...report,absences:[linked,{...manual,employee_id:undefined,operator_id:'operator-1'}]})).toThrow(/cadastrada/);
    expect(()=>validateDailyReport({...report,absences:[hr,{...manual,employee_id:undefined,name:hr.name.toUpperCase()}]})).toThrow(/cadastrada/);
    expect(()=>validateDailyReport({...report,absences:[manual,{...manual,id:'manual2',shift:'2º Turno'}]})).toThrow(/já está/);
    expect(()=>validateDailyReport({...report,absences:[hr,{...hr,id:'registered2',shift:'2º Turno'}]})).not.toThrow();
  });
});
