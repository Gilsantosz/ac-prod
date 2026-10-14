import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveReportPeriod } from '../../supabase/functions/_shared/reportTime.mjs';
import { canonicalReportPeriod, frozenDistributionPeriod, assertReportPeriodMatches } from '../../supabase/functions/_shared/reportPeriodFreeze.mjs';

const schedule = {timezone:'America/Sao_Paulo',period_mode:'closed_shift',shift_filter:['3º Turno'],cell_filter:['Corte'],filter_snapshot:{shift_window:{start:'22:00',end:'06:00'}}};
const period = resolveReportPeriod(schedule,'2027-01-01T10:00:00Z');
test('canonical overnight interval keeps productive date, offset equivalence and ordered independent filters',()=>{
 const candidate={...period,start:'2026-12-31T22:00:00-03:00',end:'2027-01-01T06:00:00-03:00',cells:['Corte','Corte']};
 const saved=JSON.stringify(candidate);const normalized=canonicalReportPeriod(candidate);
 assert.equal(normalized.date,'2026-12-31');assert.equal(normalized.start,'2027-01-01T01:00:00.000Z');assert.equal(normalized.end,'2027-01-01T09:00:00.000Z');
 assert.deepEqual(normalized.cells,['Corte']);assert.equal(JSON.stringify(candidate),saved);
 assertReportPeriodMatches({period},normalized);
});
test('snapshot matching rejects changed endpoint, shifts, cells and productive date',()=>{
 for(const patch of [{end:'2027-01-01T09:00:00.001Z'},{shifts:['2º Turno']},{cells:['Outra']},{date:'2027-01-01'}]) {
  assert.throws(()=>assertReportPeriodMatches({period},{...period,...patch}),/REPORT_PERIOD_IMMUTABLE|REPORT_PERIOD_INVALID/);
 }
});
test('frozen distribution survives later schedule windows and days without changing stored history',()=>{
 const parent={period_start:period.start,period_end:period.end,distribution_snapshot:{period,targets:[{run_id:'child'}]}};
 const saved=JSON.stringify(parent);const later={...schedule,filter_snapshot:{shift_window:{start:'21:00',end:'05:00'}},shift_filter:['1º Turno']};
 assert.deepEqual(frozenDistributionPeriod(parent,later),canonicalReportPeriod(period));assert.equal(JSON.stringify(parent),saved);
 assert.equal(frozenDistributionPeriod({period_start:'2027-01-01T00:00:00Z'},schedule),null);
});
test('legacy frozen periods are preserved but a default24h parent cannot validate a narrow child snapshot',()=>{
 const legacy={period_start:'2026-12-31T03:00:00Z',period_end:'2027-01-01T03:00:00Z',distribution_snapshot:{targets:[]}};
 const frozen=frozenDistributionPeriod(legacy,schedule);
 assert.equal(frozen.start,'2026-12-31T03:00:00.000Z');assert.equal(frozen.end,'2027-01-01T03:00:00.000Z');
 assert.throws(()=>assertReportPeriodMatches({period},frozen),/REPORT_PERIOD_IMMUTABLE/);
});
test('canonical period rejects zero/reversed/nonfinite intervals and unsupported timezone',()=>{
 for(const patch of [{end:period.start},{end:'invalid'},{start:period.end},{timezone:'UTC'},{shifts:[]},{shifts:['unknown']},{cells:['']}]) {
  assert.throws(()=>canonicalReportPeriod({...period,...patch}),/REPORT_PERIOD_INVALID|REPORT_TIMEZONE_INVALID/);
 }
});
