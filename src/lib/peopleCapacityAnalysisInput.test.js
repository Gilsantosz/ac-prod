import { describe, expect, it } from 'vitest';
import { peopleCapacityAnalysisInput } from './peopleCapacityAnalysisInput';
import { buildPeopleCapacityPageAnalysis } from './peopleCapacityPageAnalysis';

describe('capacity worker payload', () => {
  it('omits unrelated scenarios and legal/import documents without cloning row arrays', () => {
    const schedules=[{id:'schedule'}], employees=[{id:'person'}];
    const source={sector_id:'LSM',schedules,employees,scenarios:[{results:{rows:Array(1000).fill({description:'irrelevant saved output'})}}],employments:[{document:'private'}],capacity:{rows:[]}};
    const input=peopleCapacityAnalysisInput(source);
    expect(input.schedules).toBe(schedules);expect(input.employees).toBe(employees);
    expect(input).not.toHaveProperty('scenarios');expect(input).not.toHaveProperty('employments');expect(input).not.toHaveProperty('capacity');
    expect(JSON.stringify(input).length).toBeLessThan(JSON.stringify(source).length/100);
  });
  it('preserves all computed results and does not mutate the original workspace', () => {
    const source={sector_id:'LSM',timezone:'America/Sao_Paulo',updated_at:'2026-10-29T00:00:00Z',permissions:{view_capacity:true},cells:[{id:'c',name:'Corte'}],employees:[{id:'p',name:'Pessoa',active:true,source_details:{cell_name:'Corte',shift:'1º Turno'}}],schedules:[],allocations:[],vacations:[],absences:[],capacity_models:[],employee_skills:[],goalContext:{goals:[],calendar:[]},goalError:null,scenarios:[{id:'irrelevant',results:{rows:[]}}]};
    const before=structuredClone(source);const filters={from:'2026-10-01',to:'2026-10-02',cells:[],shifts:[]};
    expect(buildPeopleCapacityPageAnalysis({data:peopleCapacityAnalysisInput(source),filters,advanced:true})).toEqual(buildPeopleCapacityPageAnalysis({data:source,filters,advanced:true}));
    expect(source).toEqual(before);
  });
  it('does not manufacture a payload while the authorized workspace is unavailable', () => {
    expect(peopleCapacityAnalysisInput(undefined)).toBeUndefined();
  });
});
