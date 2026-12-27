// O afastamento lançado pelo relatório manual ganha a data de retorno direto no cadastro,
// sem abrir nem salvar o relatório do dia. O banco confere permissão, setor e revisão.
const MESSAGES = {
  HR_COMMAND_DENIED: 'Seu perfil não pode alterar ausências neste setor.',
  MANUAL_LEAVE_NOT_FOUND: 'Este afastamento não está mais disponível. Atualize a página.',
  MANUAL_REPORT_STALE: 'Este afastamento foi alterado por outra pessoa. Atualize a página e tente de novo.',
  MANUAL_LEAVE_RETURN_INVALID: 'O retorno não pode ser antes do início do afastamento.',
};

export function manualLeaveReturnIssue(row, endedOn) {
  if (endedOn && !/^\d{4}-\d{2}-\d{2}$/.test(endedOn)) return 'Informe uma data válida.';
  if (endedOn && row?.started_on && endedOn < row.started_on) return MESSAGES.MANUAL_LEAVE_RETURN_INVALID;
  return '';
}

export async function saveManualLeaveReturn({ row, endedOn, client }) {
  const issue = manualLeaveReturnIssue(row, endedOn);
  if (issue) throw new Error(issue);
  // O cliente só é carregado ao salvar: a página de Ausências não passa a depender dele para abrir.
  const api = client || (await import('@/lib/supabaseClient')).supabase;
  const { data, error } = await api.rpc('manual_report_leave_return_v1', {
    p_id: row.id, p_ended_on: endedOn || null, p_revision: row.revision,
  });
  if (error) {
    throw new Error(MESSAGES[error.message]
      || (error.code === 'PGRST202' ? 'Esta ação ainda não está disponível. Tente de novo em alguns minutos.' : 'Não foi possível salvar o retorno. Tente de novo.'));
  }
  return data;
}
