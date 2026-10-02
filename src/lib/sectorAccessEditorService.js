import { supabase } from '@/lib/supabaseClient';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const messages = {
  SECTOR_ADMIN_REQUIRED: 'Somente administradores podem alterar autorizações por setor.',
  ACTIVE_PROFILE_REQUIRED: 'Entre novamente com uma conta ativa.',
  SECTOR_ACCESS_DENIED: 'Seu acesso a este setor não está autorizado.',
  SECTOR_EDIT_CONFLICT: 'As autorizações foram alteradas em outra tela. Atualize e revise antes de salvar.',
  SECTOR_INVALID_LINK: 'Um dos setores selecionados não está disponível.',
  PROFILE_NOT_FOUND: 'Esta conta não está mais disponível.',
};
function id(value) {
  if (!UUID.test(String(value || ''))) throw new Error('Identificador inválido. Atualize o cadastro.');
  return value;
}
function translate(error) {
  const key = Object.keys(messages).find((name) => String(error?.message || '').includes(name));
  if (key) return Object.assign(new Error(messages[key]), { code: key });
  return new Error('Não foi possível confirmar as autorizações. Nenhuma liberação foi presumida.');
}
function normalize(data, profileId) {
  if (data?.profile_id !== profileId || !Array.isArray(data.sector_ids)
      || !data.sector_ids.every((value) => UUID.test(value)) || typeof data.revision !== 'string') {
    throw new Error('Resposta inválida ao consultar as autorizações.');
  }
  return data;
}
export async function getProfileSectorAccess(profileId) {
  id(profileId);
  const { data, error } = await supabase.rpc('get_profile_sector_access_v1', { p_profile_id: profileId });
  if (error) throw translate(error);
  return normalize(data, profileId);
}
export async function saveProfileSectorAccess(profileId, sectorIds, revision) {
  id(profileId);
  if (!Array.isArray(sectorIds) || !revision) throw new Error('Atualize as autorizações antes de salvar.');
  const ids = [...new Set(sectorIds.map(id))].sort();
  const { data, error } = await supabase.rpc('set_profile_sector_access_v1', {
    p_profile_id: profileId, p_sector_ids: ids, p_expected_revision: revision,
  });
  if (error) throw translate(error);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('sector-grants-changed'));
  return normalize(data, profileId);
}
export async function grantNewProfileSectors(profileId, sectorIds) {
  const current = await getProfileSectorAccess(profileId);
  if (current.sector_ids.length) {
    throw new Error('Esta conta já recebeu autorizações. Revise o cadastro para não sobrescrevê-las.');
  }
  return saveProfileSectorAccess(profileId, sectorIds, current.revision);
}
export async function getActiveSectorContext(sectorId) {
  id(sectorId);
  const { data, error } = await supabase.rpc('get_active_sector_context_v1', { p_sector_id: sectorId });
  if (error) throw translate(error);
  if (data?.id !== sectorId || data.active !== true || !Array.isArray(data.cells)
      || !Array.isArray(data.operator_ids)) throw new Error('Contexto do setor não confirmado.');
  return data;
}
