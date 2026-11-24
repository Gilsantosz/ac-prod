import { describe, expect, it } from 'vitest';
import { batchAbonoOffer, batchReferences, batchRowIssues, batchRowsToRecords, batchTeamImpact, batchWindows, suggestBatchVacations } from './peopleVacationBatchPlanning';
export const fixture = () => ({
  sector_id: 'test', permissions: { manage_hr_records: true },
  employees: ['a','b','c'].map(id => ({ id, name: id, active: true, source_details: { cell_name:'Corte', shift:'1º Turno' } })),
  employments: ['a','b','c'].map(id => ({ id:'e'+id, employee_id:id, status:'active', admission_date:'2024-01-01' })),
  vacation_periods: ['a','b','c'].map(id => ({ id:'p'+id, employment_id:'e'+id, acquisition_start:'2025-01-01', acquisition_end:'2025-12-31', concession_end:'2026-12-31', entitlement_days:30, available_days:30, validation_status:'validated' })),
  vacations: [], absences: [], allocations: [], schedules: [], calendars: [], cells: [],
});
const window = { from:'2026-02-01', to:'2026-04-30' };
const params = data => ({ data, selected:['a','b'], ...window, today:'2026-01-01' });
const row = (extra = {}) => ({ employee_id:'a', name:'a', period_key:'pa', start_date:'2026-02-02', days:30, abono_choice:'', ...extra });
describe('group vacation planning', () => {
  it('allocates only selected people, staggers a shared team and never mutates the snapshot', () => {
    const data = fixture(), original = structuredClone(data);
    const result = suggestBatchVacations(params(data));
    expect(result.map(r => r.employee_id)).toEqual(['a','b']);
    expect(result[0].start_date).toBe('2026-02-02');
    expect(result[1].start_date > '2026-03-03').toBe(true);
    expect(data).toEqual(original);
  });
  it('accepts a multi-year permission window, splits reads and prioritizes the oldest eligible right', () => {
    expect(batchWindows('2020-01-01','2026-08-30')).toHaveLength(7);
    const result = suggestBatchVacations({ ...params(fixture()), from:'2020-01-01',to:'2026-08-30' });
    expect(result.every(r => r.start_date > '2025-12-31' && r.start_date <= '2026-08-30')).toBe(true);
  });
  it('cannot suggest after the permitted end, before acquisition or beyond concession', () => {
    const data = fixture(); data.vacation_periods[0].acquisition_end='2026-05-31';
    const result = suggestBatchVacations(params(data));
    expect(result.find(r => r.employee_id==='a').start_date).toBe('');
    expect(batchRowIssues(data,row(),window).join(' ')).toMatch(/aquisitivo|aquisição/);
    expect(batchRowIssues(fixture(),row({start_date:'2026-04-15'}),window)).toContain('Todo o descanso deve ficar dentro do período permitido.');
  });
  it('uses 0 as a deferred person, rejects fractional or excessive days and never sells 30 days', () => {
    const data = fixture();
    expect(batchRowsToRecords(data,[row({days:0})],window)).toEqual([]);
    for(const days of [-1,1.5,31,'']) expect(batchRowIssues(data,row({days}),window).length).toBeGreaterThan(0);
    expect(batchAbonoOffer({balance:30,entitlement_days:30},0)).toBe(0);
  });
  it('requires the employee choice for 20 + 10 and keeps the remaining balance when declined', () => {
    const data=fixture(), input=row({days:20});
    expect(batchRowIssues(data,input,window).join(' ')).toContain('Confirme se o colaborador quer vender');
    expect(batchRowsToRecords(data,[{...input,abono_choice:'yes'}],window)[0]).toMatchObject({abono_days:10,end_date:'2026-02-21',period_id:'pa'});
    expect(batchRowsToRecords(data,[{...input,abono_choice:'no'}],window)[0].abono_days).toBe(0);
    expect(batchAbonoOffer({balance:30,entitlement_days:30},10)).toBe(0);
    expect(batchAbonoOffer({balance:24,entitlement_days:24},16)).toBe(8);
    expect(batchAbonoOffer({balance:30,entitlement_days:30,sold:1},20)).toBe(0);
  });
  it('uses net ledger balance, preserves explicit zero and subtracts draft days only once', () => {
    const data=fixture(); data.vacation_periods[0].available_days=20;
    data.vacations=[{id:'draft',employee_id:'a',employment_id:'ea',period_id:'pa',status:'draft',start_date:'2026-01-01',end_date:'2026-01-05'}];
    expect(batchReferences(data,'a',window)[0].balance).toBe(15);
    data.vacation_periods[0].available_days=0;
    expect(batchReferences(data,'a',window)).toEqual([]);
    data.vacation_periods[0].available_days=30; data.vacation_periods[0].entitlement_days=0;
    expect(batchReferences(data,'a',window)).toEqual([]);
  });
  it('respects registered holidays and avoids existing vacations without discarding all other free dates', () => {
    const data=fixture();
    data.employments[0].calendar_id='cal'; data.calendars=[{id:'cal',validation_status:'validated',days:[{date:'2026-02-04',holiday:true}]}];
    data.vacations=[{id:'v',employee_id:'b',status:'draft',start_date:'2026-02-01',end_date:'2026-02-10'}];
    const result=suggestBatchVacations(params(data));
    expect(result[0].start_date>='2026-02-09').toBe(true);
    expect(result[1].start_date>'2026-02-10').toBe(true);
  });
  it('counts the combined absence once per person and excludes cash-out and zero days', () => {
    const data=fixture(), rows=[row({days:20,abono_choice:'yes'}),row({employee_id:'b',period_key:'pb',days:20,abono_choice:'yes'}),row({employee_id:'c',period_key:'pc',days:0})];
    const impact=batchTeamImpact(data,rows,window);
    expect(impact.before).toBe(3); expect(impact.after).toBe(1);
    expect(impact.days.find(day=>day.date==='2026-02-22').after).toBe(3);
  });
  it('rejects duplicate people and overlapping dates on save', () => {
    const data=fixture();
    expect(()=>batchRowsToRecords(data,[row(),row()],window)).toThrow(/diferentes/);
    data.vacations=[{id:'existing',employee_id:'a',status:'draft',start_date:'2026-02-10',end_date:'2026-02-15'}];
    expect(()=>batchRowsToRecords(data,[row({days:20,abono_choice:'no'})],window)).toThrow(/outras férias/);
  });
});
