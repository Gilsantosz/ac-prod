import { renderHook } from '@testing-library/react';
import { beforeEach,describe,expect,it,vi } from 'vitest';
import { usePageAccess } from './usePageAccess';
const state=vi.hoisted(()=>({user:null}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:state.user})}));
beforeEach(()=>{state.user={role:'manager',active:true,permissions:{view_cells:true,manage_cells:false}};});
describe('ações da página em modo de consulta',()=>{
 it('blocks a mutation before any call even for a manager',()=>{
  const {result}=renderHook(()=>usePageAccess('/celulas-metas'));const write=vi.fn();
  expect(result.current.canView).toBe(true);expect(result.current.canEdit).toBe(false);
  expect(()=>result.current.guardMutation(write)('payload')).toThrow('somente consulta');expect(write).not.toHaveBeenCalled();
 });
 it('honors a grant and invalidates callbacks captured before revocation',()=>{
  state.user.permissions.manage_cells=true;
  const {result,rerender}=renderHook(()=>usePageAccess('/celulas-metas'));const write=vi.fn();
  const captured=result.current.guardMutation(write);captured('first');expect(write).toHaveBeenCalledWith('first');
  state.user={...state.user,permissions:{...state.user.permissions,manage_cells:false}};rerender();
  expect(()=>captured('second')).toThrow('edição não está autorizada');expect(write).toHaveBeenCalledOnce();
 });
 it('requires the page itself in addition to its edit flag',()=>{
  state.user.permissions={view_cells:false,manage_cells:true};
  const {result}=renderHook(()=>usePageAccess('/celulas-metas'));expect(result.current.canEdit).toBe(false);
 });
});
