import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

export async function assemblyWorkspace(action, payload, sector, signal) {
  const current = getWorkspaceContext();
  if (!sector?.id || current?.id !== sector.id || current?.generation !== sector.generation || current?.accountId !== sector.accountId) throw workspaceError();
  let request = supabase.rpc('assembly_workspace_v1', { p_action: action, p_payload: payload });
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  const next = getWorkspaceContext();
  if (signal?.aborted || next?.id !== sector.id || next?.generation !== sector.generation || next?.accountId !== sector.accountId) throw workspaceError();
  if (error) throw new Error(error.message || 'Não foi possível consultar a montagem.');
  return data;
}

export async function assemblyGuide(token, code, signal) {
  const { data, error } = await supabase.rpc('assembly_guide_v1', { p_token: token, p_code: code || null }).abortSignal(signal);
  if (error) throw new Error(error.message || 'Guia indisponível. Solicite um acesso atualizado.');
  return data;
}
