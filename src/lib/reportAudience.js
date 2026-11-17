import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { normalizeReportPhone as normalizeStoredReportPhone } from '../../supabase/functions/_shared/reportPhone.mjs';

// Same rules as the backend; invalid input keeps a best-effort value so lists
// can still be matched and reported as invalid by the caller.
export function normalizeReportPhone(value) {
  try { return normalizeStoredReportPhone(value); } catch { /* fall back below */ }
  const trimmed=String(value || '').trim(), digits=trimmed.replace(/\D/g,'');
  if (!digits) return '';
  return `+${digits}`;
}
export function matchReportPhoneList(recipients,value) {
  const ids=new Set(), seen=new Set(), missing=[], invalid=[], ambiguous=[];
  for (const raw of String(value || '').split(/[\n;,]+/).map(v=>v.trim()).filter(Boolean)) {
    const phone=normalizeReportPhone(raw);
    if (!/^[+\d\s().-]+$/.test(raw) || !/^\+[1-9]\d{7,14}$/.test(phone)) {invalid.push(raw);continue;}
    if (seen.has(phone)) continue;
    seen.add(phone);
    const matches=recipients.filter(p=>p.report_phone && normalizeReportPhone(p.report_phone)===phone);
    if (!matches.length) missing.push(phone);
    else if (matches.length>1) ambiguous.push(phone);
    else ids.add(matches[0].id);
  }
  return {ids:[...ids],missing,invalid,ambiguous};
}
export function recipientTelegramStatus(profile,data) {
  if (!profile) return {ready:false,label:'Contato indisponível'};
  const destination=(data.destinations || []).find(d=>profile.kind==='contact'?d.contact_id===profile.id:d.profile_id===profile.id);
  if (!profile.report_phone) return {ready:false,label:'Sem telefone'};
  if (!profile.report_delivery_enabled) return {ready:false,label:'Recebimento pausado'};
  if (!destination?.link_verified_at || destination.token_version!==data.tokenVersion) return {ready:false,label:'Aguardando confirmação'};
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
export const reportRecipients=data=>[...(data?.recipients || []),...(data?.contacts || []).map(c=>({...c,kind:'contact'}))];
export function selectedReportProfiles(profileIds,groupIds,members,contactIds=[]) {
  return [...new Set([...profileIds,...contactIds,...members.filter(m=>groupIds.includes(m.group_id) && (m.profile_id || m.contact_id)).map(m=>m.profile_id || m.contact_id)])];
}
export function reportAudienceReadiness(schedule,data,members,membersKnown) {
  const ids=selectedReportProfiles(schedule.recipient_profile_ids || [],schedule.recipient_group_ids || [],members,schedule.recipient_contact_ids || []);
  const recipients=reportRecipients(data);
  const pending=ids.map(id=>recipients.find(p=>p.id===id) || {id,name:'Contato indisponível'}).filter(p=>!recipientTelegramStatus(p,data).ready);
  const known=!(schedule.recipient_group_ids?.length) || membersKnown;
  return {known,pending,ready:known && ids.length>0 && pending.length===0};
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
        .select('id,group_id,profile_id,contact_id,external_email,recipient_name_snapshot')
        .in('group_id',groupIds.slice(batch,batch+25)).order('id').range(offset,offset+999);
      if (captured.generation!==getWorkspaceContext()?.generation) throw workspaceError();
      if (error) throw error;
      members.push(...data);
      if (data.length<1000) break;
    }
  }
  return members;
}
