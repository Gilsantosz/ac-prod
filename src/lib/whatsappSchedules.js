import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { telegramErrorLabels } from '@/lib/telegramReports';

const errors = {
  ...telegramErrorLabels,
  REPORT_SCHEDULE_VERSION_CONFLICT: 'Este agendamento foi alterado em outra sessão. Atualize a lista e abra a versão atual antes de salvar.',
  REPORT_SCHEDULE_NOT_FOUND: 'Este agendamento não está mais disponível neste setor. Atualize a lista.',
  REPORT_CONFIGURATION_INVALID: 'Confira o nome, destinatário, frequência, período e filtros do agendamento.',
  REPORT_TYPE_INVALID: 'Escolha um dos tipos de relatório disponíveis.',
  REPORT_TIME_INVALID: 'Informe um horário válido de Brasília.',
  REPORT_DATE_INVALID: 'Informe uma data válida para o envio.',
  REPORT_SCHEDULE_PAST: 'A data e o horário escolhidos já passaram. Escolha um horário futuro de Brasília.',
  REPORT_RECIPIENT_DENIED: 'O destinatário não está disponível para envios neste setor. Confira o cadastro e o recebimento.',
  REPORT_RECIPIENT_DUPLICATE: 'Este grupo contém contatos com o mesmo telefone. Ajuste os integrantes antes de agendar.',
  WORKSPACE_ACCESS_DENIED: 'Seu acesso a este setor mudou. Selecione novamente o setor.',
  REPORT_SCHEDULE_LIMIT: 'O limite de agendamentos deste setor foi atingido. Exclua um agendamento que não será mais usado.',
  REPORT_NO_PRODUCTION: 'Nenhuma produção válida no período escolhido. A mensagem não foi enviada.',
  REPORT_NO_ALERTS: 'Nenhum alerta produtivo encontrado neste período. A mensagem não foi enviada.',
  REPORT_NO_LOT_PROGRESS: 'Nenhum lote com peças contabilizáveis disponível neste setor. A mensagem não foi enviada.',
  REPORT_LOT_FULL_SCOPE_REQUIRED: 'O COMETA exige todas as células do setor e um destinatário autorizado a recebê-las. Confira o agendamento e as permissões.',
  REPORT_LOT_REPORT_TOO_LARGE: 'A base de lotes excedeu o limite deste relatório. Nenhum total parcial foi enviado.',
  REPORT_LOT_SOURCE_INCOMPLETE: 'Não foi possível conferir toda a base de peças e pedidos. A mensagem não foi enviada.',
  REPORT_MESSAGE_TOO_LONG: 'A listagem completa de lotes, pedidos e cargas excedeu o tamanho permitido. Nenhum pedido foi omitido e a mensagem não foi enviada.',
  REPORT_SCHEDULE_EXPIRED: 'O prazo desta execução terminou antes da entrega. Confira o horário e a conexão.',
  REPORT_GATEWAY_STATUS_UNKNOWN: 'O resultado do envio não foi confirmado. Confira o recebimento no WhatsApp antes de repetir.',
  REPORT_SCHEDULE_CANCELLED: 'A execução foi cancelada após a pausa ou exclusão do agendamento.',
  REPORT_SCHEDULE_CHANGED: 'O agendamento mudou antes da entrega. Esta execução foi interrompida.',
  AUTH_REQUIRED: 'Sua sessão expirou. Entre novamente para gerenciar os agendamentos.',
  WHATSAPP_NOT_CONNECTED: 'Conecte o WhatsApp para permitir os envios agendados.',
  WHATSAPP_NUMBER_NOT_FOUND: 'O celular deste contato não tem conta no WhatsApp. Confira o número cadastrado.',
};

export const whatsappScheduleStatusLabels = {
  preparing: 'Preparando relatório', queued: 'Na fila', sending: 'Enviando', sent: 'Enviado pelo serviço',
  unknown: 'Confira o recebimento no WhatsApp', blocked: 'Envio bloqueado', expired: 'Prazo de envio expirado',
  skipped: 'Envio não realizado', cancelled: 'Cancelado', partial: 'Parte dos contatos recebeu', failed: 'Falha no envio',
};
export const whatsappScheduleError = code => errors[code] || 'Não foi possível concluir esta operação. Atualize e tente novamente.';

export async function whatsappScheduleAction(action, body = {}) {
  const captured = getWorkspaceContext();
  if (!captured) throw workspaceError();
  const { data, error } = await supabase.functions.invoke('whatsapp-report-schedules', {
    body: { ...body, action }, headers: { 'x-client-info': `acprod-workspace/1/${captured.id}` },
  });
  if (captured.generation !== getWorkspaceContext()?.generation) throw workspaceError();
  let code = data?.error;
  if (error) {
    try { code = (await error.context?.json())?.error || code; } catch { /* Keep the safe fallback. */ }
  }
  if (captured.generation !== getWorkspaceContext()?.generation) throw workspaceError();
  if (error || data?.success !== true) throw Object.assign(new Error(whatsappScheduleError(code)), { code });
  return data;
}
