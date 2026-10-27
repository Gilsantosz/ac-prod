import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
const rpc=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc}}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>({id:'s',name:'LSM',accountId:'admin',generation:1})}));
import Fields from './PeopleTeamScopeFields';
describe('team assignment in the user registration fields',()=>{
 it('keeps other-sector rules and cells while grouping workers by shift and changing the current team',async()=>{
  rpc.mockResolvedValue({data:{sector_id:'s',cells:[{id:'c',name:'Corte'}],employees:[{id:'a',name:'Ana',shift:'1º Turno',cell_name:'Corte'},{id:'b',name:'Bia',shift:'2º Turno',cell_name:'Corte'}]}});
  const change=vi.fn();
  function Form(){const [value,setValue]=useState({cells:['Corte'],people_teams:{other:{mode:'sector'}}});return <Fields value={value} onChange={next=>{setValue(next);change(next);}}/>;}
  render(<QueryClientProvider client={new QueryClient()}><Form/></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText('Regra da equipe'),{target:{value:'shifts'}});
  fireEvent.click(screen.getByRole('checkbox',{name:'2º Turno',exact:true}));
  await screen.findByRole('checkbox',{name:/Ana/});
  fireEvent.click(screen.getByRole('checkbox',{name:'Corte',exact:true}));
  fireEvent.click(screen.getByRole('checkbox',{name:/Ana/}));
  await waitFor(()=>expect(change).toHaveBeenCalled());
  expect(change.mock.lastCall[0]).toEqual({cells:['Corte'],people_teams:{other:{mode:'sector'},s:{mode:'shifts',shifts:['2º Turno'],cell_ids:['c'],employee_ids:['a']}}});
  expect(screen.getByText('1º Turno',{selector:'p'})).toBeVisible();
  expect(screen.getByText('2º Turno',{selector:'p'})).toBeVisible();
 });
});
