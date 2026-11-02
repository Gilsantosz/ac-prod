import {describe,it,expect} from 'vitest';
import {vacationCoverage,vacationCoverageCounts} from './peopleVacationReferenceData';
const vacation={id:'plan',employee_id:'Ana',start_date:'2026-11-01',end_date:'2026-11-03',status:'draft'};
const fixture=minimum=>({employees:['Ana','Bruno'].map(id=>({id,name:id,active:true,source_details:{cell_name:'Corte',shift:'1º Turno'}})),vacations:[vacation],schedules:['2026-11-01','2026-11-02','2026-11-03'].flatMap(date=>['Ana','Bruno'].map(employee_id=>({employee_id,work_date:date,cell_name:'Corte',shift:'1º Turno',starts_at:date+'T09:00:00Z',ends_at:date+'T17:00:00Z'}))),capacity_models:minimum==null?[]:[{id:'model',cell_name:'Corte',shift:'1º Turno',valid_from:'2026-01-01',validation_status:'validated',min_staff:minimum}]});
describe('vacation list coverage facts',()=>{
 it('requires a validated minimum before claiming a conflict-free period',()=>{
  const data=fixture(null);expect(vacationCoverage(data,vacation)).toMatchObject({status:'pending'});
  expect(vacationCoverageCounts(data,[vacation],{})).toEqual({clear:0,conflict:0,pending:1});
 });
 it('compares real projected staffing against the registered minimum, preserving the source',()=>{
  const data=fixture(2),original=structuredClone(data);
  expect(vacationCoverage(data,vacation)).toMatchObject({status:'conflict'});
  expect(data).toEqual(original);
  data.capacity_models[0].min_staff=1;
  expect(vacationCoverage(data,vacation)).toMatchObject({status:'clear'});
 });
 it('keeps a validated model pending when the individual schedules are missing',()=>{
  const data=fixture(1);data.schedules=[];expect(vacationCoverage(data,vacation)).toMatchObject({status:'pending'});
 });
 it('leaves resource-specific coverage to the capacity engine instead of summing its people',()=>{
  const data=fixture(1);data.capacity_models[0].machine_id='machine';expect(vacationCoverage(data,vacation)).toMatchObject({status:'pending'});
 });
 it('does not classify an unknown historical cell as safe coverage',()=>{
  const data=fixture(1);data.employees[0].source_details={};data.schedules=data.schedules.filter(row=>row.employee_id!=='Ana');
  expect(vacationCoverage(data,vacation)).toMatchObject({status:'pending'});
 });
});
