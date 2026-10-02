import { describe, it, expect } from 'vitest';
import { profileAuthorizationRevision as revision } from './profileAuthorizationRevision';
describe('validated profile authorization revision', () => {
  const profile = { role: 'manager', active: true, cell: 'Corte', managed_cells: ['Borda','Corte'] };
  it('ignores order and presentation-only changes', () => {
    expect(revision(profile,{a:true,b:false})).toBe(revision({...profile,name:'Nome novo',managed_cells:['Corte','Borda']},{b:false,a:true}));
  });
  it.each([{role:'viewer'},{active:false},{cell:'Borda'},{managed_cells:[]},{permission_version:2}])('detects changed server authorization %j', delta => {
    expect(revision({...profile,...delta},{a:true})).not.toBe(revision(profile,{a:true}));
  });
  it('detects revoked permissions without a database counter',()=> {
    expect(revision(profile,{a:false})).not.toBe(revision(profile,{a:true}));
  });
});
