import { describe, it, expect } from 'vitest';
import { newDailyReport, hydrateDailyReport } from './manualDailyReport';
import { mergeDailyReport, mergeDailyReportSnapshot } from './manualDailyReportMerge';
const base=()=>newDailyReport('2026-10-21',[{id:'emb',name:'Embalagem'}]);
const copies=()=>{const b=base();return[b,structuredClone(b),structuredClone(b)];};
const row=report=>report.rows.find(item=>item.key==='emb');
describe('safe concurrent daily report editing',()=>{
 it('merges independent shifts and their derived total without replacing the previous supervisor',()=>{
  const [b,local,remote]=copies();
  row(local).values={'2º Turno':'1089'};row(local).total='1089';local.supervisors['2º Turno']='Responsável B';local.shift='2º Turno';
  row(remote).values={'1º Turno':'2279'};row(remote).total='2279';remote.supervisors['1º Turno']='Responsável A';
  const merged=mergeDailyReport(b,local,remote);
  expect(row(merged)).toMatchObject({values:{'1º Turno':'2279','2º Turno':'1089'},total:'3368'});
  expect(merged.supervisors).toMatchObject({'1º Turno':'Responsável A','2º Turno':'Responsável B'});
  expect(merged.shift).toBe('2º Turno');expect(row(local).total).toBe('1089');
 });
 it.each(['quantity','supervisor','notes','configuration'])('rejects a concurrent edit in the same %s',kind=>{
  const [b,l,r]=copies();
  if(kind==='quantity'){row(l).values={'1º Turno':'5'};row(r).values={'1º Turno':'6'};}
  if(kind==='supervisor'){l.supervisors['1º Turno']='A';r.supervisors['1º Turno']='B';}
  if(kind==='notes'){l.notes='A';r.notes='B';}
  if(kind==='configuration'){row(l).cell_id='a';row(r).cell_id='b';}
  expect(()=>mergeDailyReport(b,l,r)).toThrow(/Outra pessoa também alterou/);
 });
 it('preserves deliberate clearing and detects deletion against another edit',()=>{
  const [b,l,r]=copies();row(b).values={'1º Turno':'3'};row(l).values={'1º Turno':''};row(r).values={'1º Turno':'3','2º Turno':'4'};
  expect(row(mergeDailyReport(b,l,r)).values).toEqual({'1º Turno':'','2º Turno':'4'});
  l.rows=l.rows.filter(item=>item.key!=='emb'); expect(()=>mergeDailyReport(b,l,r)).toThrow();
 });
 it('preserves new independent people and never merges two individual reasons for the same person',()=>{
  const [b,l,r]=copies();
  const absence={id:'a',employee_id:'person-a',name:'Ana',cell_name:'Embalagem',shift:'1º Turno',type:'falta',reason:'Individual A'};
  l.absences=[absence];r.absences=[{...absence,id:'b',employee_id:'person-b',name:'Bia',shift:'2º Turno',reason:'Individual B'}];
  expect(mergeDailyReport(b,l,r).absences.map(item=>item.reason)).toEqual(['Individual B','Individual A']);
  r.absences=[{...absence,id:'other',shift:'2º Turno',reason:'Divergent reason'}];
  expect(()=>mergeDailyReport(b,l,r)).toThrow('já está');
 });
 it('uses the latest leave revision but rejects a simultaneous change in its reason',()=>{
  const [b,l,r]=copies();const a={id:'a',name:'Ana',cell_name:'Corte',shift:'1º Turno',type:'afastamento',reason:'Original',revision:1};
  b.absences=[a];l.absences=[{...a,ended_on:'2026-10-21'}];r.absences=[{...a,revision:2}];
  expect(mergeDailyReport(b,l,r).absences[0]).toMatchObject({ended_on:'2026-10-21',revision:2});
  l.absences[0].reason='Local';r.absences[0].reason='Remote';expect(()=>mergeDailyReport(b,l,r)).toThrow('ausência');
 });
 it('hydrates a complete saved report without replacing its names and shares defaults only for a new day',()=>{
  const saved=base();saved.supervisors['1º Turno']='Nome histórico';
  const data={report:saved,supervisors:[{id:'profile',name:'Nome atual'}],supervisor_defaults:{'1º Turno':'Nome atual','2º Turno':'Responsável B'},preferences:{supervisors:{'2º Turno':'Preferência antiga'}}};
  expect(hydrateDailyReport(saved.date,data)).toBe(saved);
  const fresh=hydrateDailyReport('2026-10-22',{...data,report:null,cells:[]});
  expect(fresh.supervisors).toMatchObject({'1º Turno':'Nome atual','2º Turno':'Responsável B'});
  expect(()=>mergeDailyReportSnapshot(saved,saved,{...data,report:{...saved,date:'2026-10-22'}})).toThrow('data');
 });
});

describe('mensagens auditadas concorrentes por turno', () => {
 it('combina textos de turnos distintos mesmo quando a revisão antiga ainda não tinha customMessages', () => {
  const [b,l,r]=copies();delete b.customMessages;delete l.customMessages;delete r.customMessages;
  l.customMessages={'2º Turno':'Segundo turno'};r.customMessages={'1º Turno':'Primeiro turno'};
  expect(mergeDailyReport(b,l,r).customMessages).toEqual({'1º Turno':'Primeiro turno','2º Turno':'Segundo turno'});
 });
 it('não escolhe silenciosamente entre dois textos diferentes para o mesmo turno', () => {
  const [b,l,r]=copies();l.customMessages={'1º Turno':'Local'};r.customMessages={'1º Turno':'Remoto'};
  expect(()=>mergeDailyReport(b,l,r)).toThrow('a mensagem do turno');
 });
});

describe('máquinas tiradas do relatório por duas pessoas', () => {
 it('soma as retiradas e respeita quem trouxe a máquina de volta', () => {
  const [b,l,r]=copies();b.hiddenMachines=['a'];l.hiddenMachines=['a','b'];r.hiddenMachines=['c'];
  expect(mergeDailyReport(b,l,r).hiddenMachines).toEqual(['b','c']);
  const [x,y,z]=copies();expect(mergeDailyReport(x,y,z)).not.toHaveProperty('hiddenMachines');
 });
});
