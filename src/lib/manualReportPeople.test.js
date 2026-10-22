import { describe,it,expect } from 'vitest';
import { filterManualReportPeople,reportCellKey } from './manualReportPeople';
const people=[
 {employee_id:'a',operator_id:'op-a',name:'Álvaro Silva',registration:'005001',cell_name:'Bordo',cells:['Bordo'],shift:'1º Turno'},
 {employee_id:'b',operator_id:'op-b',name:'Bia Souza',registration:'500002',cell_name:'Embalagem',cells:['Embalagem'],shift:'2º Turno'},
 {employee_id:'c',operator_id:'op-c',name:'Carlos Reis',cell_name:'ADM',cells:['ADM'],shift:'1º Turno'},
];
describe('report roster filters',()=>{
 it('matches the selected cell and shift together',()=>expect(filterManualReportPeople(people,{cell:'Embalagem',shift:'2º Turno'}).map(p=>p.employee_id)).toEqual(['b']));
 it('normalizes the HTML cell labels and turn numbers',()=>expect(filterManualReportPeople(people,{cell:'Coladeira',shift:'1'}).map(p=>p.employee_id)).toEqual(['a']));
 it('keeps corporate registration zeros and supports accent-insensitive names',()=>{
  expect(filterManualReportPeople(people,{search:'005001'})[0].employee_id).toBe('a');
  expect(filterManualReportPeople(people,{search:'alvaro'})[0].employee_id).toBe('a');
 });
 it('keeps administrative areas searchable without creating work centers',()=>expect(filterManualReportPeople(people,{cell:'ADM',shift:'1'}).map(p=>p.employee_id)).toEqual(['c']));
 it('does not show another shift or unassigned people in a selected cell',()=>{
  expect(filterManualReportPeople([...people,{name:'Sem cadastro',shift:'1º Turno'}],{cell:'Embalagem',shift:'1'})).toEqual([]);
  expect(reportCellKey('Expedição !')).toBe(reportCellKey('Expedição'));
 });
});
