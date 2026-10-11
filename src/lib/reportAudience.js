import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

export function normalizeReportPhone(value) {
  const trimmed=String(value || '').trim(), digits=trimmed.replace(/\D/g,'');
  if (!digits) return '';
  if (trimmed.startsWith('+')) return `+${digits}`;
  if (digits.length===10 || digits.length===11) return `+55${digits}`;
  return `+${digits}`;
}
export function recipientTelegramStatus(profile,data) {
  if (!profile) return {ready:false,label:'Contato indisponível'};
  const destination=(data.destinations || []).find(d=>d.profile_id===profile.id);
  if (!profile.report_phone) return {ready:false,label:'Sem telefone'};
  if (!profile.report_delivery_enabled) return {ready:false,label:'Recebimento pausado'};
  if (!destination?.link_verified_at || destination.token_version!==data.tokenVersion) return {ready:false,label:'Vincular Telegram'};
  if (!destination.active || !destination.tested_at || !destination.verified_at) return {ready:false,label:'Teste pendente'};
  return {ready:true,label:'Telegram pronto'};
}
export function matchReportContact(profile,query) {
  const text=value=>String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const term=text(query).trim();
  if (!term) return true;
  const phone=String(profile.report_phone || '').replace(/\D/g,'');
  const digits=term.replace(/\D/g,'');
  return text(`${profile.name} ${profile.report_email || profile.email || ''}`).includes(term) || Boolean(digits && !/[a-z]/i.test(term) && phone.includes(digits));
}
export function selectedReportProfiles(profileIds,groupIds,members) {
  return [...new Set([...profileIds,...members.filter(m=>groupIds.includes(m.group_id) && m.profile_id).map(m=>m.profile_id)])];
}
export async function fetchReportGroupMembers(groupIds) {
  if (!groupIds.length) return [];
  const captured=getWorkspaceContext();
  if (!captured) throw workspaceError();
  const members=[];
  // Read only groups already returned by the sector's authorized state. A failed
  // page must not turn an edit into an accidental replacement with fewer members.
  for (let batch=0;batch<groupIds.length;batch+=25) {
    for (let offset=0;;offset+=1000) {
      const {data,error}=await supabase.from('email_recipient_group_members')
        .select('id,group_id,profile_id,external_email,recipient_name_snapshot')
        .in('group_id',groupIds.slice(batch,batch+25)).order('id').range(offset,offset+999);
      if (captured.generation!==getWorkspaceContext()?.generation) throw workspaceError();
      if (error) throw error;
      members.push(...data);
      if (data.length<1000) break;
    }
  }
  return members;
}
