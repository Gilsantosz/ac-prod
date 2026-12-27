import { describe, expect, it } from 'vitest';
import { buildOperationalCapacity } from './peopleOperationalCapacity';
import { vacationConflicts, vacationStage } from './peopleVacationStatus';
const day='2026-10-27';
const filters={from:day,to:day};
const data=()=>({sector_id:'s',cells:[{id:'c',name:'Corte',active:true},{id:'b',name:'Bordo',active:true}],
 employees:[{id:'a',name:'Ana',source_details:{cell_name:'Corte',shift:'1º Turno'}},{id:'b',name:'Bia',source_details:{cell_name:'Corte',shift:'1º Turno'}}],
 vacations:[],absences:[],goalContext:{goals:[{id:'g',date:'2026-10-01',cell_name:'Corte',shift:'1º Turno',metric_unit:'sheets',target:80,capacity:100}],calendar:[]}});
describe('automatic operational cell capacity',()=>{
 it('uses registered cells and inherited native goals even without models or daily schedules',()=>{
   const rows=buildOperationalCapacity(data(),filters),cut=rows.find(r=>r.cell==='Corte');
   expect(cut).toMatchObject({goal:80,nominal_capacity:100,registered_people:2,available_people:2,estimated_capacity:100,goal_date:'2026-10-01',unit:'sheets'});
   expect(rows.find(r=>r.cell==='Bordo')).toMatchObject({goal:null,nominal_capacity:null,estimated_capacity:null,registered_people:0});
 });
 it('separates planning from confirmed availability and deducts each person once',()=>{
   const d=data(); d.vacations=[{id:'v',employee_id:'a',start_date:day,end_date:day,status:'draft'},{id:'v2',employee_id:'b',start_date:day,end_date:day,status:'approved'}];
   d.absences=[{employee_id:'b',starts_at:day+'T00:00:00-03:00',ends_at:'2026-10-28T00:00:00-03:00',type:'ausencia',source:'manual_daily_report',interval_basis:'work_date',status:'confirmed'}];
   expect(buildOperationalCapacity(d,filters)[0]).toMatchObject({registered_people:2,available_people:1,estimated_capacity:50,planned_capacity:0});
 });
 it('keeps unknown capacity unknown and does not substitute the target',()=>{
   const d=data(); delete d.goalContext.goals[0].capacity;
   expect(buildOperationalCapacity(d,filters)[0]).toMatchObject({goal:80,nominal_capacity:null,estimated_capacity:null});
   d.goalError='Consulta de metas indisponível';
   expect(buildOperationalCapacity(d,filters)[0]).toMatchObject({goal:null,estimated_capacity:null,issue:d.goalError});
 });
 it('does not overstate capacity when a partial absence has no individual work schedule',()=>{
   const d=data();d.absences=[{employee_id:'a',type:'falta_parcial',status:'confirmed',starts_at:day+'T09:00:00-03:00',ends_at:day+'T11:00:00-03:00'}];
   expect(buildOperationalCapacity(d,filters)[0]).toMatchObject({estimated_capacity:null,planned_capacity:null,issue:'Falta parcial: confira a jornada na análise por horas.'});
 });
 it('respects cell and shift filters and excludes other-sector goals',()=>{
   const d=data();d.goalContext.goals.push({...d.goalContext.goals[0],id:'foreign',sector_id:'other',target:9999});
   expect(buildOperationalCapacity(d,{...filters,cells:['c'],shifts:['1º Turno']})).toHaveLength(1);
   expect(buildOperationalCapacity(d,filters)[0].goal).toBe(80);
   expect(buildOperationalCapacity(d,{...filters,from:'invalid'})).toEqual([]);
 });
 it('indexes schedules once for the whole period instead of scanning them for every person and cell',()=>{
   const d=data();
   const schedules=[{id:'schedule-a',employee_id:'a',work_date:day,cell_id:'c',shift:'1º Turno'}];
   let iterations=0;
   schedules[Symbol.iterator]=function*(){iterations+=1;yield* Array.prototype.values.call(this);};
   d.schedules=schedules;
   const rows=buildOperationalCapacity(d,{...filters,to:'2026-10-31'});
   expect(rows.length).toBeGreaterThan(5);
   expect(iterations).toBe(1);
   expect(rows.find(r=>r.cell==='Corte'&&r.date===day)).toMatchObject({registered_people:2,available_people:2});
 });
});
describe('vacation stages and conflicts',()=>{
 const team=[{id:'a',cell_name:'Corte',shift:'1º Turno'},{id:'b',cell_name:'Corte',shift:'1º Turno'},{id:'c',cell_name:'Corte',shift:'2º Turno'}];
 const events=[{id:'a',employee_id:'a',name:'Ana',category:'vacation',starts:'2026-10-26',ends:day,status:'draft'},{id:'b',employee_id:'b',name:'Bia',category:'vacation',starts:day,ends:'2026-11-02',status:'approved'},{id:'c',employee_id:'c',name:'Outro turno',category:'vacation',starts:day,ends:day,status:'draft'}];
 it('shows inclusive overlaps for the same cell and shift and never includes hidden people',()=>{
   expect(vacationConflicts(events,team,filters)).toEqual([expect.objectContaining({names:'Ana e Bia',start:day,end:day})]);
   expect(vacationConflicts(events,team.slice(0,1),filters)).toEqual([]);
 });
 it('does not label imported unvalidated schedules as definitive',()=>{
   expect(vacationStage({status:'approved',imported_schedule:true})).toBe('Importadas · conferir');
   expect(vacationStage({status:'approved'})).toBe('Definitivas');
   expect(vacationStage({status:'draft',control_confirmed:true})).toBe('Reservadas na equipe');
 });
});


it('does not promise full capacity in two cells for the same person after filtering', () => {
  const d = data();
  d.allocations = [{ employee_id: 'a', cell_id: 'c', shift: '1', valid_from: '2026-01-01' },
    { employee_id: 'a', cell_id: 'b', shift: '1º Turno', valid_from: '2026-01-01' }];
  expect(buildOperationalCapacity(d, { ...filters, cells: ['c'] })[0]).toMatchObject({ registered_people: 2, estimated_capacity: null, issue: 'Confira a lotação única de cada pessoa.' });
});
it('keeps headcount visible but does not treat a split shift as a full shift in each cell', () => {
  const d = data();
  d.allocations = [{ employee_id: 'a', cell_id: 'c', shift: '1', valid_from: '2026-01-01', allocation_fraction: 0.5 },
    { employee_id: 'a', cell_id: 'b', shift: '1º Turno', valid_from: '2026-01-01', allocation_fraction: 0.5 }];
  expect(buildOperationalCapacity(d, { ...filters, cells: ['c'] })[0]).toMatchObject({ registered_people: 2, available_people: 2, estimated_capacity: null, issue: 'Equipe com participação parcial: confira a capacidade na análise por horas.' });
});
