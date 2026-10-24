import { describe,it,expect } from 'vitest';
import { filterManualReportPeople,reportCellKey,sameManualReportPerson,manualReportCellOptions,manualReportCellOptionValue } from './manualReportPeople';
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

it('recognizes the same individual across employee/operator aliases without duplicating an absence',()=>{
 expect(sameManualReportPerson({employee_id:'e',operator_id:'o',name:'Nome antigo'},{operator_id:'o',name:'Nome atual'})).toBe(true);
 expect(sameManualReportPerson({name:'Ána Silva'},{name:'Ana Silva'})).toBe(true);
 expect(sameManualReportPerson({employee_id:'a',name:'Ana'},{employee_id:'b',name:'Bia'})).toBe(false);
});

it('deduplicates registered cell aliases and keeps saved report values selectable',()=>{
 const options=manualReportCellOptions([{name:'Corte'},{name:'Bordo'},{name:'Usinagem CNC'},{name:'Furação '}],['Seccionadora','Coladeira','Usinagem','Furação','ADM','Almoxarifado','Movimentação','ATR']);
 expect(options).toEqual(['Corte','Bordo','Usinagem CNC','Furação','ADM','Almoxarifado','Movimentação','ATR']);
 expect(manualReportCellOptionValue('Coladeira',options)).toBe('Bordo');
 expect(manualReportCellOptionValue('Seccionadora',options)).toBe('Corte');
 expect(manualReportCellOptionValue('Usinagem',options)).toBe('Usinagem CNC');
 expect(manualReportCellOptionValue('Área histórica',options)).toBe('Área histórica');
});
