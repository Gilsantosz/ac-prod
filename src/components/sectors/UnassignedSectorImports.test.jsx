import React from 'react';
import { render,screen,fireEvent,waitFor,cleanup } from '@testing-library/react';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import { vi,it,expect,afterEach,beforeEach } from 'vitest';
const mock=vi.hoisted(()=>({rpc:vi.fn(),context:{id:'lsm',name:'LSM'}}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc:mock.rpc}}));
vi.mock('./SectorWorkspace',()=>({useSectorWorkspace:()=>({context:mock.context})}));
import UnassignedSectorImports from './UnassignedSectorImports';
const row={id:'batch-1',code:'15803',file_name:'original.csv',total_parts:12,revision:'r1'};
const start=()=>render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><UnassignedSectorImports/></QueryClientProvider>);
beforeEach(()=>{mock.context={id:'lsm',name:'LSM'};mock.rpc.mockReset();mock.rpc.mockImplementation(async name=>({data:name==='list_unassigned_sector_imports_v1'?[row]:{success:true},error:null}));});
afterEach(cleanup);
it('requires explicit classification and typed confirmation; never assigns during load',async()=>{
 start();fireEvent.click(await screen.findByRole('button',{name:'Classificar em LSM'}));
 expect(mock.rpc.mock.calls.every(([name])=>name==='list_unassigned_sector_imports_v1')).toBe(true);
 expect(screen.getByRole('button',{name:'Confirmar classificação'})).toBeDisabled();
 fireEvent.change(screen.getByLabelText('Digite o código 15803'),{target:{value:'15803'}});
 fireEvent.click(screen.getByRole('button',{name:'Confirmar classificação'}));
 await waitFor(()=>expect(mock.rpc).toHaveBeenCalledWith('assign_legacy_import_sector_v1',{p_batch_id:row.id,p_sector_id:'lsm',p_revision:'r1',p_confirmation:'15803'}));
});
it('blocks assignment until an active sector is selected',async()=>{
 mock.context=null;start();expect(await screen.findByRole('button',{name:'Classificar em um setor'})).toBeDisabled();
 expect(mock.rpc.mock.calls.every(([name])=>name==='list_unassigned_sector_imports_v1')).toBe(true);
});
