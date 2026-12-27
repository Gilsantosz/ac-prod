import { describe,it,expect,vi,beforeEach } from 'vitest';
import { normalizeReportPhone,matchReportPhoneList,matchReportContact,recipientTelegramStatus,selectedReportProfiles,fetchReportGroupMembers,reportAudienceReadiness } from './reportAudience';
import { normalizeReportPhone as normalizeStoredReportPhone } from '../../supabase/functions/_shared/reportPhone.mjs';
const mock=vi.hoisted(()=>({from:vi.fn(),context:{generation:1,id:'LSM'}}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{from:mock.from}}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>mock.context,workspaceError:()=>new Error('WORKSPACE_CHANGED')}));
describe('report contacts and distribution',()=>{
  beforeEach(()=>{mock.from.mockReset();mock.context={generation:1,id:'LSM'};});
  it('accepts Brazilian DDD input while preserving explicitly international numbers',()=>{
    expect(normalizeReportPhone('(11) 99999-9999')).toBe('+5511999999999');
    expect(normalizeReportPhone('+1 (415) 555-0123')).toBe('+14155550123');
    expect(normalizeReportPhone('5511999999999')).toBe('+5511999999999');
    expect(normalizeReportPhone('')).toBe('');
    expect(normalizeReportPhone('011 99999-9999')).toBe('+5511999999999');
    expect(normalizeReportPhone('0055 11 99999 9999')).toBe('+5511999999999');
    expect(normalizeReportPhone('+55 (11) 96104-1260')).toBe('+5511961041260');
    expect(() => normalizeStoredReportPhone('+55 11 9999')).toThrow('REPORT_PHONE_INVALID');
    expect(() => normalizeStoredReportPhone('+55 01 99999 9999')).toThrow('REPORT_PHONE_INVALID');
    expect(normalizeStoredReportPhone('+1 (415) 555-0123')).toBe('+14155550123');
  });
  it('finds contacts by accented names, formatted phone and email',()=>{
    const contact={name:'Márcia Santos',report_phone:'+5511999999999',email:'marcia@example.invalid'};
    expect(matchReportContact(contact,'marcia')).toBe(true);
    expect(matchReportContact(contact,'(11) 99999')).toBe(true);
    expect(matchReportContact(contact,'example.invalid')).toBe(true);
    expect(matchReportContact(contact,'999abc')).toBe(false);
  });
  it('matches pasted phone lists once and reports missing and invalid numbers',()=>{
    const list=[{id:'a',report_phone:'+5511999999999'},{id:'b',report_phone:'+5511888888888'}];
    expect(matchReportPhoneList(list,'(11) 99999-9999\n+55 11 99999-9999; 11888888888, 11777777777; inválido')).toEqual({ids:['a','b'],missing:['+5511777777777'],invalid:['inválido'],ambiguous:[]});
  });
  it('requires explicit person selection when a phone is shared by more than one account',()=>{
    const list=[{id:'a',report_phone:'+5511999999999'},{id:'b',report_phone:'+5511999999999'}];
    expect(matchReportPhoneList(list,'11999999999')).toEqual({ids:[],missing:[],invalid:[],ambiguous:['+5511999999999']});
  });
  it('counts an overlapping direct recipient and group member once',()=>{
    expect(selectedReportProfiles(['a'],['chosen'],[{group_id:'chosen',profile_id:'a'},{group_id:'chosen',profile_id:'b'},{group_id:'other-sector',profile_id:'c'},{group_id:'chosen',profile_id:null}])).toEqual(['a','b']);
  });
  it('blocks a partial group read and names an unconfirmed external contact before preparing a send',()=>{
    const schedule={recipient_profile_ids:['a'],recipient_group_ids:['group']};
    const members=[{group_id:'group',profile_id:'a'},{group_id:'group',contact_id:'external'}];
    const data={tokenVersion:1,recipients:[{id:'a',name:'Pronto',report_phone:'+5511999999999',report_delivery_enabled:true}],contacts:[{id:'external',name:'A confirmar',report_phone:'+5511888888888',report_delivery_enabled:true}],destinations:[{profile_id:'a',token_version:1,link_verified_at:'date',verified_at:'date',tested_at:'date',active:true}]};
    expect(reportAudienceReadiness(schedule,data,members,false)).toMatchObject({known:false,ready:false});
    expect(reportAudienceReadiness(schedule,data,members,true)).toMatchObject({known:true,ready:false,pending:[{id:'external',name:'A confirmar'}]});
    expect(reportAudienceReadiness({...schedule,recipient_group_ids:[]},data,[],true)).toMatchObject({ready:true,pending:[]});
  });
  it('requires current proof, a successful test and enabled receiving for Telegram readiness',()=>{
    const profile={id:'a',report_phone:'+5511999999999',report_delivery_enabled:true};
    const destination={profile_id:'a',token_version:2,link_verified_at:'date',verified_at:'date',tested_at:'date',active:true};
    const data={tokenVersion:2,destinations:[destination]};
    expect(recipientTelegramStatus(profile,data).ready).toBe(true);
    expect(recipientTelegramStatus(profile,{...data,tokenVersion:3}).ready).toBe(false);
    expect(recipientTelegramStatus({...profile,report_delivery_enabled:false},data).ready).toBe(false);
    expect(recipientTelegramStatus(profile,{...data,destinations:[{...destination,tested_at:null}]}).ready).toBe(false);
    expect(recipientTelegramStatus(undefined,data).ready).toBe(false);
  });
  it('rejects an incomplete membership read instead of returning a smaller group',async()=>{
    const q={select(){return q;},in:vi.fn(()=>q),order(){return q;},range:vi.fn().mockResolvedValueOnce({data:Array.from({length:1000},(_,id)=>({id})),error:null}).mockResolvedValueOnce({data:null,error:new Error('page failed')})};
    mock.from.mockReturnValue(q);
    await expect(fetchReportGroupMembers(['allowed-group'])).rejects.toThrow('page failed');
    expect(q.in).toHaveBeenCalledWith('group_id',['allowed-group']);
    expect(q.range).toHaveBeenLastCalledWith(1000,1999);
  });
  it('ignores a membership response after the sector changes',async()=>{
    const q={select(){return q;},in(){return q;},order(){return q;},async range(){mock.context={generation:2,id:'CS'};return {data:[{profile_id:'LSM-user'}],error:null};}};
    mock.from.mockReturnValue(q);
    await expect(fetchReportGroupMembers(['LSM-group'])).rejects.toThrow('WORKSPACE_CHANGED');
  });
});
