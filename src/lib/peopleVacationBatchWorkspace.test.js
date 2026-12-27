import { describe, expect, it, vi } from 'vitest';
vi.mock('./peopleWorkspaceService',()=>({fetchPeopleWorkspace:vi.fn()}));
import { mergeBatchWorkspaces } from './peopleVacationBatchWorkspace';
const part=()=>({sector_id:'s',workspace_scope:{id:'s',generation:1},config:{revision:2},permissions:{manage_hr_records:true},employees:[{id:'p'}],vacations:[],calendars:[{id:'c',days:[{date:'2026-12-31'}]}],goalContext:{goals:[],calendar:[]}});
describe('multi-year planning snapshots',()=>{
 it('deduplicates records and joins calendar days across year boundaries',()=>{
  const first=part(),second=part();second.calendars[0].days=[{date:'2027-01-01'}];
  second.vacations=[{id:'v'}];
  const result=mergeBatchWorkspaces([first,second],'2026-01-01','2027-12-31');
  expect(result.employees).toHaveLength(1);expect(result.calendars[0].days).toHaveLength(2);expect(result.vacations).toHaveLength(1);
  expect(first.calendars[0].days).toHaveLength(1);
 });
 it('rejects mixed revisions or sectors instead of presenting incomplete coverage',()=>{
  const second=part();second.config.revision=3;
  expect(()=>mergeBatchWorkspaces([part(),second],'2026-01-01','2027-12-31')).toThrow(/mudaram/);
  second.config.revision=2;second.sector_id='other';
  expect(()=>mergeBatchWorkspaces([part(),second],'2026-01-01','2027-12-31')).toThrow(/mudaram/);
 });
});
