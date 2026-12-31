import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { validateDailyReport } from '@/lib/manualDailyReport';
const MESSAGES = {
  MANUAL_REPORT_ACCESS_DENIED: 'Seu perfil não tem acesso a este relatório.',
  MANUAL_REPORT_WRITE_DENIED: 'Seu perfil não permite lançar produção manual.',
  MANUAL_REPORT_STALE: 'Outra pessoa atualizou este relatório ou um afastamento. Recarregue os dados antes de editar novamente.',
  MANUAL_REPORT_REGISTERED_ABSENCE_STALE: 'Uma ausência cadastrada foi atualizada. Atualize as ausências deste relatório e confira os dados antes de salvar.',
  MANUAL_REPORT_DUPLICATE_REGISTERED_ABSENCE: 'Há possível duplicidade entre um lançamento manual e uma ausência cadastrada neste turno. Confira o vínculo da pessoa antes de salvar.',
  MANUAL_REPORT_OUTSIDE_SECTOR: 'Uma célula ou pessoa não pertence ao setor selecionado.',
  MANUAL_REPORT_INVALID: 'Confira os campos do relatório e a justificativa individual das ausências.',
  MANUAL_REPORT_MESSAGE_INVALID: 'Cada mensagem deve pertencer a um turno e ter até 10.000 caracteres.',
  MANUAL_REPORT_FUTURE: 'Não é permitido registrar produção em data futura.',
};
/** Máquinas e postos digitados nos relatórios manuais do setor que ainda não estão no cadastro. */
export async function fetchTypedReportMachines() {
  const { data, error } = await supabase.rpc('list_manual_report_typed_machines_v1');
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}
export function reportRequestId() { return crypto.randomUUID(); }
export async function manualReportCommand({ date, report, expectedRevision = 0, requestId, signal }) {
  const captured = getWorkspaceContext();
  if (!captured?.id) throw workspaceError();
  if (report) validateDailyReport(report);
  let query = supabase.rpc('manual_daily_report_v1', { p_date: date, p_body: report || null, p_expected_revision: expectedRevision, p_request_id: requestId || null });
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  const current = getWorkspaceContext();
  if (captured.id !== current?.id || captured.generation !== current?.generation || captured.accountId !== current?.accountId) throw workspaceError();
  if (error) {
    const known = Object.entries(MESSAGES).find(([key]) => error.message?.includes(key));
    throw Object.assign(new Error(known?.[1] || error.message || 'Não foi possível salvar o relatório.'), { code: known?.[0] || error.code });
  }
  if (data?.sector_id !== captured.id || data?.date !== date) throw workspaceError();
  return data;
}
