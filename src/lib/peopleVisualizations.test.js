import { describe, it, expect } from 'vitest';
import { buildPeopleVisualizations, buildPeopleReferenceGroups } from './peopleVisualizations';
const data={employees:[{id:'a',active:true,source_details:{cell_name:'ADM'}},{id:'b',active:true},{id:'c',active:false}],
  vacations:[{employee_id:'a',start_date:'2026-10-20',end_date:'2026-11-02',status:'draft'},
    {employee_id:'a',start_date:'2026-10-23',end_date:'2026-10-27',status:'draft'},
    {employee_id:'b',start_date:'2026-10-01',end_date:'2026-10-03',status:'completed'},
    {employee_id:'b',start_date:'2026-10-10',end_date:'2026-10-13',status:'cancelled'}]};
const filters={from:'2026-10-01',to:'2026-11-01',cells:[],shifts:[]};
describe('people chart measurement', () => {
  it('a série mensal usa os mesmos três critérios do período e preserva separadamente a série anterior por pessoas', () => {
    const range={...filters,from:'2026-10-30',to:'2026-11-02'};
    const scoped={employees:[{id:'a'}],vacations:[
      {employee_id:'a',status:'approved',start_date:'2026-10-30',end_date:'2026-11-02'},
      {employee_id:'a',status:'approved',start_date:'2026-11-01',end_date:'2026-11-02'},
      {employee_id:'a',status:'requested',control_confirmed:true,start_date:'2026-10-30',end_date:'2026-11-02'},
    ],absences:[{employee_id:'a',status:'confirmed',starts_at:'2026-10-31T12:00:00Z',ends_at:'2026-11-01T12:00:00Z'}]};
    const result=buildPeopleVisualizations(scoped,range,{reference:true});
    for(const month of result.referenceMonths){
      const group=buildPeopleReferenceGroups(scoped,{...range,from:month.from,to:month.to});
      expect([month.confirmed,month.review,month.unavailable]).toEqual(group.map(row=>row.value));
    }
    expect(result.referenceMonths.map(row=>[row.confirmed,row.review,row.unavailable])).toEqual([[1,1,1],[2,1,1]]);
    expect(result.referenceStatus.map(row=>row.value)).toEqual([2,1,1]);
    expect(result.months.map(row=>row.confirmed)).toEqual([1,1]);
    expect(buildPeopleVisualizations({...scoped,absences:undefined},range,{reference:true}).referenceMonths.every(row=>row.unavailable===null)).toBe(true);
  });
  it('agrupa a referência em três origens reais sem confirmar solicitações e respeita limites civis exclusivos', () => {
    const scoped={sector_id:'lsm',timezone:'America/Sao_Paulo',employees:[{id:'a'},{id:'b'}],
      vacations:['approved','in_progress','completed','draft','requested','under_review','cancelled'].map((status,index)=>({id:String(index),employee_id:'a',status,control_confirmed:status==='requested',start_date:'2026-10-05',end_date:'2026-10-05'})),
      absences:[
        {employee_id:'a',status:'confirmed',starts_at:'2026-10-04T09:00:00Z',ends_at:'2026-10-05T03:00:00Z'},
        {employee_id:'a',status:'closed',starts_at:'2026-10-05T02:59:00Z',ends_at:'2026-10-05T03:01:00Z'},
        {employee_id:'a',status:'confirmed',starts_at:'2026-10-06T03:00:00Z',ends_at:'2026-10-06T04:00:00Z'},
        {employee_id:'a',status:'confirmed',starts_at:'2026-10-06T03:00:00Z',ends_at:null},
        {employee_id:'b',status:'confirmed',starts_at:'2026-10-05T09:00:00Z',ends_at:'2026-10-05T10:00:00Z'},
        {employee_id:'a',sector_id:'other',status:'confirmed',starts_at:'2026-10-05T09:00:00Z',ends_at:'2026-10-05T10:00:00Z'},
        {employee_id:'a',status:'draft',starts_at:'2026-10-05T09:00:00Z',ends_at:'2026-10-05T10:00:00Z'},
      ]};
    const result=buildPeopleVisualizations(scoped,{...filters,employee:'a',from:'2026-10-05',to:'2026-10-05'},{reference:true});
    expect(result.referenceStatus.map(row=>[row.label,row.value])).toEqual([['Confirmadas',3],['Em análise',3],['Indisponíveis',1]]);
    expect(result.referenceVacationDetails.find(row=>row.id==='requested').value).toBe(2);
    expect(result.referenceVacationDetails.find(row=>row.id==='approved').value).toBe(1);
    expect(buildPeopleVisualizations(scoped,filters).status).toHaveLength(5);
  });
  it('distingue zero confirmado de origem ausente ou situação de ausência pendente', () => {
    const scoped={employees:[{id:'a'}],vacations:[],absences:[]};
    const group=input=>buildPeopleVisualizations(input,filters,{reference:true}).referenceStatus.find(row=>row.id==='unavailable');
    expect(group(scoped).value).toBe(0);
    expect(group({...scoped,absences:undefined}).value).toBeNull();
    expect(group({...scoped,absences:[{employee_id:'a',status:'open',starts_at:'2026-10-05T09:00:00Z',ends_at:null}]}).value).toBeNull();
  });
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
