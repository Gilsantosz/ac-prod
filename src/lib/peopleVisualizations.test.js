import { describe, it, expect } from 'vitest';
import { buildPeopleVisualizations } from './peopleVisualizations';
const data={employees:[{id:'a',active:true,source_details:{cell_name:'ADM'}},{id:'b',active:true},{id:'c',active:false}],
  vacations:[{employee_id:'a',start_date:'2026-10-20',end_date:'2026-11-02',status:'draft'},
    {employee_id:'a',start_date:'2026-10-23',end_date:'2026-10-27',status:'draft'},
    {employee_id:'b',start_date:'2026-10-01',end_date:'2026-10-03',status:'completed'},
    {employee_id:'b',start_date:'2026-10-10',end_date:'2026-10-13',status:'cancelled'}]};
const filters={from:'2026-10-01',to:'2026-11-01',cells:[],shifts:[]};
describe('people chart measurement', () => {
  it('counts records in bars and distinct people per intersected month in lines', () => {
    const result=buildPeopleVisualizations(data,filters); expect(result.status.find(s=>s.id==='draft').value).toBe(2);
    expect(result.months.map(m=>[m.planned,m.confirmed])).toEqual([[1,1],[1,0]]);
    expect(result.months[1].to).toBe('2026-11-01');
  });
  it('retains RH-only cells and unavailable allocation labels rather than inventing production cells', () => expect(buildPeopleVisualizations(data,filters).cells).toEqual([{label:'ADM',value:1,cellId:undefined},{label:'Sem lotação informada',value:1,cellId:undefined}]));
  it('applies person and date selection and does not count cancelled plans', () => {
    const r=buildPeopleVisualizations(data,{...filters,employee:'b',from:'2026-10-09'});
    expect(r.status.every(s=>s.value===0)).toBe(true); expect(r.months[0].confirmed).toBe(0);
  });
});
