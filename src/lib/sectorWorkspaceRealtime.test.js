import {afterEach,describe,expect,it,vi} from 'vitest';
const mock=vi.hoisted(()=>({listeners:[]}));
vi.mock('@/lib/runtimeEnvironment',()=>({runtimeEnvironment:{supabaseUrl:'https://synthetic.supabase.co',supabaseAnonKey:'public-test-only',isTest:true}}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({channel:()=>{const channel={on:(_type,_filter,callback)=>{mock.listeners.push(callback);return channel;}};return channel;}})}));
import {supabase} from './supabaseClient';
import {sectorRuntime} from './sectorWorkspaceRuntime.mjs';
const lsm={id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',active:true,cells:[{id:'cell-lsm',name:'Corte LSM'}]};
const cs={id:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',active:true,cells:[{id:'cell-cs',name:'Corte CS'}]};
afterEach(()=>{sectorRuntime.reset();mock.listeners.length=0;});
describe('eventos realtime de workspace',()=>{
 it('ignora callback atrasado após troca e logout',()=>{sectorRuntime.enable();sectorRuntime.activate(lsm);const callback=vi.fn();supabase.channel('synthetic').on('postgres_changes',{},callback);const receive=mock.listeners[0];receive({new:{cell_name:'Corte LSM'}});expect(callback).toHaveBeenCalledTimes(1);sectorRuntime.activate(cs);receive({new:{cell_name:'Corte LSM'}});sectorRuntime.reset();receive({new:{cell_name:'Corte LSM'}});expect(callback).toHaveBeenCalledTimes(1);});
 it('filtra outro setor, célula e DELETE sem usar o objeto new vazio',()=>{sectorRuntime.enable();sectorRuntime.activate(lsm);const callback=vi.fn();supabase.channel('synthetic').on('postgres_changes',{},callback);const receive=mock.listeners[0];receive({new:{sector_id:cs.id,cell_name:'Corte LSM'}});receive({new:{current_cell:'Corte CS'}});receive({new:{},old:{cell_name:'Corte CS'}});expect(callback).not.toHaveBeenCalled();receive({new:{},old:{cell_name:'Corte LSM'}});expect(callback).toHaveBeenCalledTimes(1);});
});
