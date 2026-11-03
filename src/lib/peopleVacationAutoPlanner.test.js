import { describe, it, expect } from 'vitest';
import { generateVacationPlan, vacationProductionPrerequisites } from './peopleVacationAutoPlanner';

const person = (id, cell = 'Corte', shift = '1º Turno') => ({ id, name: id, active: true, source_details: { cell_name: cell, shift } });
const data = () => ({ sector_id: 'LSM', config: { revision: 1 }, employees: [person('Ana'), person('Bruno')], vacations: [] });
const options = { from: '2026-11-01', to: '2026-11-06', days: 3, today: '2026-10-28' };

describe('automatic visual vacation planning', () => {
  it('tests the entire window and staggers the same cell/shift to keep coverage', () => {
    const source = data(), original = structuredClone(source);
    const result = generateVacationPlan({ data: source, ...options });
    expect(result.suggestions.map(s => [s.start_date, s.end_date])).toEqual([['2026-11-01', '2026-11-03'], ['2026-11-04', '2026-11-06']]);
    expect(result.before).toBe(2); expect(result.after).toBe(1);
    expect(result.groups[0]).toMatchObject({ cell: 'Corte', shift: '1º Turno', before: 2, after: 1 });
    expect(source).toEqual(original);
  });
  it('accounts for saved plans and confirmed leave without counting one person twice', () => {
    const source = data(); source.employees.push(person('Carla'));
    source.vacations = [
      { id: 'one', employee_id: 'Bruno', start_date: '2026-11-01', end_date: '2026-11-03', status: 'approved' },
      { id: 'two', employee_id: 'Bruno', start_date: '2026-11-01', end_date: '2026-11-03', status: 'draft' },
    ];
    const result = generateVacationPlan({ data: source, ...options, employee: 'Ana' });
    expect(result.before).toBe(2); expect(result.after).toBe(2);
    expect(result.suggestions[0].start_date).toBe('2026-11-04');
  });
  it('keeps other cells/shifts outside the selected roster and preserves existing plans', () => {
    const source = data(); source.employees.push(person('Carla', 'Bordo'), person('Daniel', 'Corte', '2º Turno'));
    source.vacations.push({ id: 'old', employee_id: 'Bruno', start_date: '2026-11-01', end_date: '2026-11-03', status: 'draft' });
    const result = generateVacationPlan({ data: source, ...options, cells: ['Corte'], shifts: ['1'] });
    expect(result.registered_people).toBe(2);
    expect(result.suggestions.map(s => s.employee_id)).toEqual(['Ana']);
    expect(result.skipped).toEqual([expect.objectContaining({ employee_id: 'Bruno' })]);
  });
  it('prefers acquisition/concession dates and marks unavoidable exceptions as emergency', () => {
    const source = data(); source.employments = [{ id: 'job', employee_id: 'Ana' }];
    source.vacation_periods = [{ id: 'period', employment_id: 'job', acquisition_end: '2025-12-31', concession_end: '2026-11-03' }];
    const regular = generateVacationPlan({ data: source, ...options, employee: 'Ana' });
    expect(regular.suggestions[0]).toMatchObject({ start_date: '2026-11-01', approval_kind: 'regular', period_id: 'period' });
    const emergency = generateVacationPlan({ data: source, ...options, from: '2026-11-04', to: '2026-11-09', employee: 'Ana' });
    expect(emergency.suggestions[0].approval_kind).toBe('emergency');
  });
  it('uses absences and ignores cancelled vacations while showing missing context honestly', () => {
    const source = data(); source.employees = [person('Ana', '', ''), person('Bruno', '', '')];
    source.vacations = [{ employee_id: 'Ana', start_date: options.from, end_date: options.to, status: 'cancelled' }];
    source.absences = [{ employee_id: 'Ana', starts_at: '2026-11-01T03:00:00Z', ends_at: '2026-11-04T03:00:00Z', type: 'afastamento', status: 'confirmed' }];
    const result = generateVacationPlan({ data: source, ...options, employee: 'Ana' });
    expect(result.suggestions[0].start_date).toBe('2026-11-04');
    expect(result.groups[0].context_pending).toBe(true);
    expect(result.suggestions[0].reference_pending).toBe(true);
  });
  it('shows when a narrow window cannot retain staffing instead of claiming safe capacity', () => {
    const result = generateVacationPlan({ data: data(), ...options, to: '2026-11-03' });
    expect(result.after).toBe(0); expect(result.groups[0].after).toBe(0);
  });
  it.each([{ days: 0 }, { days: 62 }, { days: 1.5 }, { to: '2026-11-02' }, { to: '2028-01-01' }])('rejects an invalid planning window or duration %o', patch => {
    expect(() => generateVacationPlan({ data: data(), ...options, ...patch })).toThrow();
  });
  it('bounds a full-year registered team calculation and remains deterministic', () => {
    const source = data(); source.employees = Array.from({ length: 44 }, (_, i) => person(`Pessoa ${String(i).padStart(2, '0')}`, `Célula ${i % 4}`));
    const started = performance.now();
    const result = generateVacationPlan({ data: source, from: '2027-01-01', to: '2027-12-31', days: 30, today: '2026-10-28' });
    expect(result.suggestions).toHaveLength(44);
    expect(performance.now() - started).toBeLessThan(5000);
    expect(generateVacationPlan({ data: data(), ...options })).toEqual(generateVacationPlan({ data: data(), ...options }));
  });
});

describe('bounded production comparison on the existing coverage candidates',()=>{
  it('chooses the lower comparable production loss without changing registered data',()=>{
    const source=data(),original=structuredClone(source),seen=[];
    const result=generateVacationPlan({data:source,...options,employee:'Ana',evaluateCandidate:candidate=>{seen.push(candidate);return {complete:true,score_basis:'model_loss',score:candidate.start_date==='2026-11-02'?.05:.4,rows:[],pending:[]};}});
    expect(result.suggestions[0]).toMatchObject({start_date:'2026-11-02',production_ranked:true,production_candidates:4,production_impact:{score:.05}});
    expect(seen).toHaveLength(4);expect(source).toEqual(original);
  });
  it('keeps the coverage fallback if any evaluated window lacks comparable production',()=>{
    const result=generateVacationPlan({data:data(),...options,employee:'Ana',evaluateCandidate:candidate=>({complete:candidate.start_date!=='2026-11-02',score_basis:'model_loss',score:.05,rows:[],pending:candidate.start_date==='2026-11-02'?['Jornada a conferir.']:[]})});
    expect(result.suggestions[0]).toMatchObject({start_date:'2026-11-01',production_ranked:false,production_pending:['Jornada a conferir.']});
  });
  it('does not compare goal exposure with model loss even when every candidate is individually complete',()=>{
    const source=data(),original=structuredClone(source);
    const result=generateVacationPlan({data:source,...options,employee:'Ana',evaluateCandidate:candidate=>({complete:true,score_basis:candidate.start_date==='2026-11-02'?'goal_deficit':'model_loss',score:candidate.start_date==='2026-11-02'?0:.4,rows:[],pending:[]})});
    expect(result.suggestions[0]).toMatchObject({start_date:'2026-11-01',production_ranked:false,production_candidates:4});
    expect(result.suggestions[0].production_pending).toContain('As janelas avaliadas usam bases produtivas diferentes; a sugestão mantém a cobertura da equipe.');
    expect(source).toEqual(original);
  });
  it('ranks comparable goal exposure when all windows use the same known basis',()=>{
    const result=generateVacationPlan({data:data(),...options,employee:'Ana',evaluateCandidate:candidate=>({complete:true,score_basis:'goal_deficit',score:candidate.start_date==='2026-11-03'?0:.2,rows:[],pending:[]})});
    expect(result.suggestions[0]).toMatchObject({start_date:'2026-11-03',production_ranked:true,production_impact:{score_basis:'goal_deficit'}});
  });
  it('evaluates at most eight candidate windows and supplies previous suggestions as hypotheses',()=>{
    const seen=[];
    const result=generateVacationPlan({data:data(),...options,to:'2026-12-01',productionCandidateLimit:100,evaluateCandidate:candidate=>{seen.push(candidate);return {complete:true,score_basis:'model_loss',score:0,rows:[],pending:[]};}});
    expect(result.suggestions).toHaveLength(2);
    expect(seen.filter(row=>row.employee_id==='Ana')).toHaveLength(8);
    expect(seen.filter(row=>row.employee_id==='Bruno')).toHaveLength(8);
    expect(seen.filter(row=>row.employee_id==='Bruno').every(row=>row.additionalVacations.length===1&&row.additionalVacations[0].employee_id==='Ana')).toBe(true);
  });
});

 it('keeps production pending with real missing models and journeys, even when historic measurements exist',()=>{
  const source={state:'ready',complete:true,sector_id:'LSM',from:'2026-10-01',to:'2026-10-30',rows:[{date:'2026-10-29',observed:true,realized_quantity:180}],resourceRows:[]};
  const pending=vacationProductionPrerequisites({data:data(),...options,today:'2026-11-01'},{productionSource:source,historicalFrom:source.from,historicalTo:source.to});
  expect(pending).toEqual(['Cadastre jornadas individuais na janela proposta.','Confirme um modelo de capacidade validado para o recurso.']);
 });
