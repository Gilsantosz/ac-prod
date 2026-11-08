import { supabase } from '@/lib/supabaseClient';

const EMPTY_OPTIONS = { cells: [], operators: [], profiles: [] };
const cleanIds = (ids = []) => [...new Set(ids.filter(Boolean).map(String))];

function sectorError(error) {
  const message = String(error?.message || '');
  const messages = [
    ['SECTOR_ADMIN_REQUIRED', 'Somente administradores podem gerenciar setores.'],
    ['SECTOR_NAME_REQUIRED', 'Informe o nome do setor.'],
    ['SECTOR_SETUP_REQUIRED', 'Cadastre ao menos um setor ativo com célula e conta autorizada antes de ativar o controle.'],
    ['SECTOR_CELL_ALREADY_ASSIGNED', 'Uma célula selecionada já pertence a outro setor. Atualize os vínculos antes de salvar.'],
    ['SECTOR_EDIT_CONFLICT', 'Este setor foi alterado por outra pessoa. Atualize a página e revise os vínculos.'],
    ['SECTOR_NOT_FOUND', 'Este setor não foi encontrado. Atualize a página.'],
    ['SECTOR_INVALID_LINK', 'Um dos vínculos selecionados não está mais disponível. Atualize o cadastro.'],
  ];
  const friendly = messages.find(([code]) => message.includes(code))?.[1];
  if (friendly) return Object.assign(new Error(friendly), { code: error.code, cause: error });
  if (['PGRST202', '42883', '42P01'].includes(error?.code)) {
    return Object.assign(new Error('O controle de setores ainda não foi instalado neste ambiente. O acesso ao painel permanece bloqueado até a instalação.'), { code: 'SECTORS_NOT_INSTALLED', cause: error });
  }
  // Unknown/network/authorization errors never turn into a successful empty or global scope.
  return error;
}

function normalizeSector(sector) {
  return { ...sector, cells: sector.cells || [], operators: sector.operators || [], profile_ids: sector.profile_ids || [] };
}

function normalizeAccessStatus(data) {
  if (!data || typeof data.enforced !== 'boolean' || typeof data.can_manage !== 'boolean') {
    throw new Error('Não foi possível validar se o controle por setor está ativo.');
  }
  return data;
}

export async function getSectorAccessStatus() {
  const { data, error } = await supabase.rpc('get_sector_access_status_v1');
  if (error) throw sectorError(error);
  return normalizeAccessStatus(data);
}

export async function activateSectorAccess() {
  const { data, error } = await supabase.rpc('activate_sector_access_v1');
  if (error) throw sectorError(error);
  const status = normalizeAccessStatus(data);
  if (!status.enforced) throw new Error('O servidor não confirmou a ativação do controle por setor.');
  return status;
}

export async function getSectors() {
  const { data, error } = await supabase.rpc('list_sectors_v1');
  if (error) throw sectorError(error);
  if (!Array.isArray(data)) throw new Error('Resposta inválida ao validar o acesso aos setores.');
  return data.map(normalizeSector);
}

/** Preferência do usuário: setor aberto ao entrar. Não concede acesso. */
export async function setMyDefaultSector(sectorId) {
  const { data, error } = await supabase.rpc('set_my_default_sector_v1', { p_sector_id: sectorId || null });
  if (error) throw sectorError(error);
  return data?.default_sector_id || null;
}

export async function getSectorOptions() {
  const { data, error } = await supabase.rpc('get_sector_options_v1');
  if (error) throw sectorError(error);
  if (!data || !Array.isArray(data.cells) || !Array.isArray(data.operators) || !Array.isArray(data.profiles)) {
    throw new Error('Não foi possível carregar os vínculos disponíveis.');
  }
  return { ...EMPTY_OPTIONS, ...data };
}

/** Saves the sector and all links atomically; no partially granted access. */
export async function saveSector({ id, name, description = '', active = true,
  cellIds = [], operatorIds = [], profileIds = [], expectedUpdatedAt, updated_at }) {
  const normalizedName = String(name || '').trim().replace(/\s+/g, ' ');
  if (!normalizedName || normalizedName.length > 100) throw new Error('Informe um nome de setor com até 100 caracteres.');
  if (String(description).length > 2000) throw new Error('A descrição deve ter até 2.000 caracteres.');
  const version = expectedUpdatedAt || updated_at;
  if (id && !version) throw new Error('Atualize o cadastro antes de editar os vínculos deste setor.');
  const { data, error } = await supabase.rpc('save_sector_v1', { p_payload: {
    id: id || null, name: normalizedName, description: String(description).trim(), active: active !== false,
    cell_ids: cleanIds(cellIds), operator_ids: cleanIds(operatorIds), profile_ids: cleanIds(profileIds),
    expected_updated_at: version || null,
  } });
  if (error) throw sectorError(error);
  if (!data?.id) throw new Error('O servidor não confirmou o cadastro do setor.');
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('sector-grants-changed'));
  return normalizeSector(data);
}
