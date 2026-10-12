import { describe, it, expect } from 'vitest';
import { employeeOperatorPrefill, availableEmployeeCandidates } from './peopleOperatorLink';
describe('explicit HR to operator link', () => {
  const person = { id:'p1', name:'Pessoa São Teste', corporate_id:'012345', cell_id:'c1', source_shift:'Turno 2', job_title:'Operador', active:true, revision:3 };
  it('preserves corporate ID and fills authorized UUID without a PIN or password', () => {
    const result=employeeOperatorPrefill(person,[{id:'c1',name:'Corte'}]);
    expect(result).toMatchObject({employee_id:'p1',employee_revision:3,corporate_id:'012345',login_name:'pessoa.sao.teste',cell_ids:['c1'],shift:'2º Turno'});
    expect(result).not.toHaveProperty('registration'); expect(result).not.toHaveProperty('credential_hash');
  });
  it('does not infer a cell by name or another sector', () => expect(employeeOperatorPrefill(person,[{id:'other',name:'Corte'}]).cell_ids).toEqual([]));
  it('searches corporate IDs and excludes inactive or already linked identities', () => {
    const list=[person,{...person,id:'p2',active:false},{...person,id:'p3',operator_id:'op'}];
    expect(availableEmployeeCandidates(list,null,'0123').map(p=>p.id)).toEqual(['p1']);
    expect(availableEmployeeCandidates(list,'op').map(p=>p.id)).toEqual(['p1','p3']);
  });
});
